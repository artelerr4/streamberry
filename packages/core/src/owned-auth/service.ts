import { config as appConfig } from '../config/index.js';
import { OwnedAuthRepository } from '../db/repositories/owned-auth.js';
import {
  decryptString,
  encryptString,
  generateUUID,
  getSimpleTextHash,
  getTextHash,
  verifyHash,
} from '../utils/crypto.js';
import { createLogger } from '../logging/logger.js';
import { quickConnectAuthorize, quickConnectByCode } from '../jellyfin/auth.js';
import {
  ACTIVATION_TTL_MS,
  DEFAULT_LANGUAGES,
  LEGACY_PERSONA_KEY,
  hashPassword,
  hashSecret,
  isDeviceToken,
  mintActivationCode,
  mintDeviceToken,
  mintPollSecret,
  parseLanguageList,
  personaKeyFromName,
  secretsEqual,
  verifyPassword,
} from './crypto.js';
import { OwnedAuthError, ownedAuthErrors } from './errors.js';
import type {
  ActivationPollStatus,
  AppAccount,
  AppProfile,
  DeviceToken,
  OwnedSession,
} from './types.js';

const logger = createLogger('owned-auth');

const approveAttempts = new Map<string, { hits: number; resetAt: number }>();

function takeApproveAttempt(key: string): boolean {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const current = approveAttempts.get(key);
  if (!current || current.resetAt <= now) {
    approveAttempts.set(key, { hits: 1, resetAt: now + windowMs });
    return true;
  }
  current.hits += 1;
  return current.hits <= 8;
}

function requireName(name: string, label: string, max = 32): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > max) {
    throw ownedAuthErrors.badRequest(`${label} must be 1 to ${max} characters`);
  }
  return trimmed;
}

function encryptConfigPassword(password: string): string {
  const enc = encryptString(password);
  if (!enc.success || !enc.data) {
    throw ownedAuthErrors.badRequest(
      'Could not store the configuration password'
    );
  }
  return enc.data;
}

export function decryptConfigPassword(encrypted: string): string | null {
  const res = decryptString(encrypted);
  return res.success && res.data ? res.data : null;
}

async function uniquePersonaKey(
  accountId: string,
  name: string,
  requested?: string
): Promise<string> {
  if (requested === LEGACY_PERSONA_KEY) return LEGACY_PERSONA_KEY;
  const base = personaKeyFromName(requested || name);
  let candidate = base;
  for (let i = 2; i < 50; i++) {
    const taken = await OwnedAuthRepository.profileByPersona(
      accountId,
      candidate
    );
    if (!taken) return candidate;
    candidate = `${base.slice(0, 28)}-${i}`;
  }
  throw ownedAuthErrors.conflict('Could not allocate a profile key');
}

async function issueDevice(opts: {
  account: AppAccount;
  profile: AppProfile;
  deviceName: string;
  clientType: string;
}): Promise<{ token: string; device: DeviceToken }> {
  const token = mintDeviceToken();
  const now = Date.now();
  const id = generateUUID();
  await OwnedAuthRepository.insertDevice({
    id,
    accountId: opts.account.id,
    tokenHash: hashSecret(token),
    deviceName: requireName(
      opts.deviceName || 'Unknown device',
      'Device name',
      64
    ),
    clientType: requireName(opts.clientType || 'web', 'Client type', 32),
    activeProfileId: opts.profile.id,
    unlockedLockTag: await profileLockTag(opts.profile.id),
    now,
  });
  const device = await OwnedAuthRepository.deviceById(id);
  if (!device)
    throw ownedAuthErrors.badRequest('Could not create the device session');
  return { token, device };
}

export async function createOwnerAccount(input: {
  username: string;
  password: string;
  configUuid: string;
  configPassword: string;
  profileName?: string;
}): Promise<{ account: AppAccount; profile: AppProfile }> {
  const username = requireName(input.username, 'Username', 64);
  if (input.password.length < 6) {
    throw ownedAuthErrors.badRequest('Password must be at least 6 characters');
  }
  if (await OwnedAuthRepository.accountByUsername(username)) {
    throw ownedAuthErrors.conflict('That username is already taken');
  }
  if ((await OwnedAuthRepository.countAccounts()) > 0) {
    throw ownedAuthErrors.forbidden('An owner account already exists');
  }
  const now = Date.now();
  const accountId = generateUUID();
  try {
    await OwnedAuthRepository.insertAccount({
      id: accountId,
      username,
      passwordHash: await hashPassword(input.password),
      role: 'owner',
      configUuid: input.configUuid,
      encryptedPassword: encryptConfigPassword(input.configPassword),
      now,
    });
  } catch (err) {
    if (err instanceof Error && /unique|constraint/i.test(err.message)) {
      throw ownedAuthErrors.conflict('An owner account already exists');
    }
    throw err;
  }
  const profileId = generateUUID();
  await OwnedAuthRepository.insertProfile({
    id: profileId,
    accountId,
    name: requireName(input.profileName || 'David', 'Profile name'),
    personaKey: LEGACY_PERSONA_KEY,
    audioLanguages: [...DEFAULT_LANGUAGES],
    subtitleLanguages: [...DEFAULT_LANGUAGES],
    subtitleMode: 'Default',
    avatar: null,
    color: null,
    pinHash: null,
    autoSkipPicker: false,
    now,
  });
  const account = await OwnedAuthRepository.accountById(accountId);
  const profile = await OwnedAuthRepository.profileById(profileId);
  if (!account || !profile) {
    throw ownedAuthErrors.badRequest('Could not create the owner account');
  }
  return { account, profile };
}

export async function loginOwnedAccount(input: {
  username: string;
  password: string;
  deviceName?: string;
  clientType?: string;
  pin?: string;
}): Promise<{
  token: string;
  account: AppAccount;
  profile: AppProfile;
  device: DeviceToken;
}> {
  const found = await OwnedAuthRepository.accountByUsername(
    input.username.trim()
  );
  if (!found || !(await verifyPassword(input.password, found.passwordHash))) {
    throw ownedAuthErrors.invalidCredentials();
  }
  const profiles = await OwnedAuthRepository.profilesForAccount(found.id);
  const profile =
    profiles.find((p) => p.personaKey === LEGACY_PERSONA_KEY) ?? profiles[0];
  if (!profile) throw ownedAuthErrors.notFound('This account has no profiles');
  if (profile.hasPin) {
    await assertProfilePin(profile.id, input.pin);
  }
  const { passwordHash: _, ...account } = found;
  const issued = await issueDevice({
    account,
    profile,
    deviceName: input.deviceName || 'Unknown device',
    clientType: input.clientType || 'web',
  });
  return { token: issued.token, account, profile, device: issued.device };
}

export async function resolveDeviceSession(
  token: string
): Promise<OwnedSession | null> {
  if (!isDeviceToken(token)) return null;
  const device = await OwnedAuthRepository.deviceByTokenHash(hashSecret(token));
  if (!device || device.revokedAt) return null;
  const account = await OwnedAuthRepository.accountById(device.accountId);
  if (!account) return null;
  const profiles = await OwnedAuthRepository.profilesForAccount(account.id);
  const profile =
    (device.activeProfileId
      ? profiles.find((p) => p.id === device.activeProfileId)
      : null) ??
    profiles.find((p) => p.personaKey === LEGACY_PERSONA_KEY) ??
    profiles[0];
  if (!profile) return null;
  const profileLock = await OwnedAuthRepository.profilePinHash(profile.id);
  const currentTag = profileLock
    ? getSimpleTextHash(profileLock).slice(0, 12)
    : '';
  if (device.unlockedLockTag !== currentTag) return null;
  await OwnedAuthRepository.touchDevice(device.id, Date.now());
  return {
    account,
    profile,
    profileLock,
    device,
    source: 'device',
    token,
  };
}

async function profileLockTag(profileId: string): Promise<string> {
  const hash = await OwnedAuthRepository.profilePinHash(profileId);
  return hash ? getSimpleTextHash(hash).slice(0, 12) : '';
}

/** True while the device is unrevoked and still unlocked for its active profile. */
export async function deviceSessionAlive(deviceId: string): Promise<boolean> {
  const device = await OwnedAuthRepository.deviceById(deviceId);
  if (!device || device.revokedAt) return false;
  const account = await OwnedAuthRepository.accountById(device.accountId);
  if (!account) return false;
  const profiles = await OwnedAuthRepository.profilesForAccount(account.id);
  const profile =
    (device.activeProfileId
      ? profiles.find((p) => p.id === device.activeProfileId)
      : null) ??
    profiles.find((p) => p.personaKey === LEGACY_PERSONA_KEY) ??
    profiles[0];
  if (!profile) return false;
  return device.unlockedLockTag === (await profileLockTag(profile.id));
}

export async function resolveLegacySession(input: {
  username?: string;
  configUuid?: string;
  personaKey?: string;
}): Promise<OwnedSession | null> {
  if (appConfig.api.legacySharedAuthEnabled === false) return null;
  let account: AppAccount | null = null;
  if (input.username) {
    const found = await OwnedAuthRepository.accountByUsername(input.username);
    if (found) {
      const { passwordHash: _, ...rest } = found;
      account = rest;
    }
  }
  if (!account && input.configUuid) {
    const accounts = await OwnedAuthRepository.accountsForConfig(
      input.configUuid
    );
    account = accounts.find((a) => a.role === 'owner') ?? accounts[0] ?? null;
  }
  if (!account) {
    // No owned account yet: still map shared auth onto the legacy persona so
    // existing playback keeps the history already stored under ''.
    if (!input.configUuid) return null;
    return {
      account: {
        id: 'legacy',
        username: input.username || 'legacy',
        role: 'owner',
        configUuid: input.configUuid,
        encryptedPassword: '',
        createdAt: 0,
        updatedAt: 0,
      },
      profile: {
        id: 'legacy-primary',
        accountId: 'legacy',
        name: 'David',
        personaKey: input.personaKey ?? LEGACY_PERSONA_KEY,
        audioLanguages: [...DEFAULT_LANGUAGES],
        subtitleLanguages: [...DEFAULT_LANGUAGES],
        subtitleMode: 'Default',
        avatar: null,
        color: null,
        hasPin: false,
        autoSkipPicker: false,
        createdAt: 0,
        updatedAt: 0,
      },
      profileLock: null,
      device: null,
      source: 'legacy',
      token: null,
    };
  }
  const profiles = await OwnedAuthRepository.profilesForAccount(account.id);
  const wanted = input.personaKey ?? LEGACY_PERSONA_KEY;
  const profile =
    profiles.find((p) => p.personaKey === wanted) ??
    profiles.find((p) => p.personaKey === LEGACY_PERSONA_KEY) ??
    profiles[0];
  if (!profile) return null;
  return {
    account,
    profile,
    profileLock: await OwnedAuthRepository.profilePinHash(profile.id),
    device: null,
    source: 'legacy',
    token: null,
  };
}

export async function logoutDevice(token: string | null): Promise<void> {
  if (!token || !isDeviceToken(token)) return;
  const device = await OwnedAuthRepository.deviceByTokenHash(hashSecret(token));
  if (device && !device.revokedAt) {
    await OwnedAuthRepository.revokeDevice(device.id, Date.now());
  }
}

export async function listProfiles(accountId: string): Promise<AppProfile[]> {
  return OwnedAuthRepository.profilesForAccount(accountId);
}

export async function createProfile(
  accountId: string,
  input: {
    name: string;
    personaKey?: string;
    audioLanguages?: string[];
    subtitleLanguages?: string[];
    subtitleMode?: string;
    avatar?: string | null;
    color?: string | null;
    pin?: string | null;
    autoSkipPicker?: boolean;
  }
): Promise<AppProfile> {
  const name = requireName(input.name, 'Profile name');
  const existing = await OwnedAuthRepository.profilesForAccount(accountId);
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw ownedAuthErrors.conflict(`A profile is already called "${name}"`);
  }
  const personaKey = await uniquePersonaKey(accountId, name, input.personaKey);
  if (
    personaKey === LEGACY_PERSONA_KEY &&
    existing.some((p) => p.personaKey === LEGACY_PERSONA_KEY)
  ) {
    throw ownedAuthErrors.conflict(
      'The primary profile already keeps the legacy history'
    );
  }
  const now = Date.now();
  const id = generateUUID();
  await OwnedAuthRepository.insertProfile({
    id,
    accountId,
    name,
    personaKey,
    audioLanguages: parseLanguageList(
      input.audioLanguages ?? [...DEFAULT_LANGUAGES]
    ),
    subtitleLanguages: parseLanguageList(
      input.subtitleLanguages ?? [...DEFAULT_LANGUAGES]
    ),
    subtitleMode: input.subtitleMode || 'Default',
    avatar: input.avatar ?? null,
    color: input.color ?? null,
    pinHash: input.pin ? await getTextHash(input.pin) : null,
    autoSkipPicker: !!input.autoSkipPicker,
    now,
  });
  const profile = await OwnedAuthRepository.profileById(id);
  if (!profile)
    throw ownedAuthErrors.badRequest('Could not create the profile');
  return profile;
}

const pinAttempts = new Map<string, { hits: number; resetAt: number }>();

function takePinAttempt(key: string): boolean {
  const now = Date.now();
  const current = pinAttempts.get(key);
  if (!current || current.resetAt <= now) {
    pinAttempts.set(key, { hits: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  current.hits += 1;
  return current.hits <= 5;
}

async function assertProfilePin(
  profileId: string,
  pin?: string
): Promise<void> {
  if (!takePinAttempt(profileId)) throw ownedAuthErrors.rateLimited();
  const hash = await OwnedAuthRepository.profilePinHash(profileId);
  if (!pin || !hash || !(await verifyHash(pin, hash))) {
    throw ownedAuthErrors.pinRequired();
  }
  pinAttempts.delete(profileId);
}

export async function updateProfile(
  accountId: string,
  profileId: string,
  input: {
    name?: string;
    audioLanguages?: string[];
    subtitleLanguages?: string[];
    subtitleMode?: string;
    avatar?: string | null;
    color?: string | null;
    pin?: string | null;
    currentPin?: string;
    autoSkipPicker?: boolean;
  },
  actor?: { role: string; profileId: string }
): Promise<AppProfile> {
  const profile = await OwnedAuthRepository.profileById(profileId);
  if (!profile || profile.accountId !== accountId) {
    throw ownedAuthErrors.notFound('Profile not found');
  }
  if (actor && actor.role !== 'owner' && actor.profileId !== profileId) {
    throw ownedAuthErrors.forbidden(
      'Only the owner can change another profile'
    );
  }
  if (profile.hasPin && input.pin !== undefined) {
    await assertProfilePin(profile.id, input.currentPin);
  }
  if (input.name) {
    const name = requireName(input.name, 'Profile name');
    const siblings = await OwnedAuthRepository.profilesForAccount(accountId);
    if (
      siblings.some(
        (p) => p.id !== profileId && p.name.toLowerCase() === name.toLowerCase()
      )
    ) {
      throw ownedAuthErrors.conflict(`A profile is already called "${name}"`);
    }
  }
  await OwnedAuthRepository.updateProfile(profileId, {
    name: input.name ? requireName(input.name, 'Profile name') : undefined,
    audioLanguages: input.audioLanguages
      ? parseLanguageList(input.audioLanguages)
      : undefined,
    subtitleLanguages: input.subtitleLanguages
      ? parseLanguageList(input.subtitleLanguages)
      : undefined,
    subtitleMode: input.subtitleMode,
    avatar: input.avatar,
    color: input.color,
    pinHash:
      input.pin === undefined
        ? undefined
        : input.pin
          ? await getTextHash(input.pin)
          : null,
    autoSkipPicker: input.autoSkipPicker,
    now: Date.now(),
  });
  const updated = await OwnedAuthRepository.profileById(profileId);
  if (!updated) throw ownedAuthErrors.notFound('Profile not found');
  return updated;
}

export async function deleteProfile(
  accountId: string,
  profileId: string,
  actorRole?: string
): Promise<void> {
  if (actorRole && actorRole !== 'owner') {
    throw ownedAuthErrors.forbidden('Only the owner can delete a profile');
  }
  const profile = await OwnedAuthRepository.profileById(profileId);
  if (!profile || profile.accountId !== accountId) {
    throw ownedAuthErrors.notFound('Profile not found');
  }
  if (profile.personaKey === LEGACY_PERSONA_KEY) {
    throw ownedAuthErrors.forbidden(
      'The primary profile keeps the existing watch history and cannot be deleted'
    );
  }
  await OwnedAuthRepository.deleteProfile(profileId);
}

export async function switchProfile(opts: {
  session: OwnedSession;
  profileId: string;
  pin?: string;
}): Promise<AppProfile> {
  const profile = await OwnedAuthRepository.profileById(opts.profileId);
  if (!profile || profile.accountId !== opts.session.account.id) {
    throw ownedAuthErrors.notFound('Profile not found');
  }
  if (profile.hasPin) {
    await assertProfilePin(profile.id, opts.pin);
  }
  if (opts.session.device) {
    await OwnedAuthRepository.setDeviceProfile(
      opts.session.device.id,
      profile.id,
      Date.now(),
      await profileLockTag(profile.id)
    );
  }
  return profile;
}

export async function listDevices(accountId: string): Promise<DeviceToken[]> {
  return OwnedAuthRepository.devicesForAccount(accountId);
}

export async function renameDevice(
  accountId: string,
  deviceId: string,
  name: string
): Promise<DeviceToken> {
  const device = await OwnedAuthRepository.deviceById(deviceId);
  if (!device || device.accountId !== accountId || device.revokedAt) {
    throw ownedAuthErrors.notFound('Device not found');
  }
  await OwnedAuthRepository.renameDevice(
    deviceId,
    requireName(name, 'Device name', 64)
  );
  const updated = await OwnedAuthRepository.deviceById(deviceId);
  if (!updated) throw ownedAuthErrors.notFound('Device not found');
  return updated;
}

export async function revokeDevice(
  accountId: string,
  deviceId: string
): Promise<void> {
  const device = await OwnedAuthRepository.deviceById(deviceId);
  if (!device || device.accountId !== accountId) {
    throw ownedAuthErrors.notFound('Device not found');
  }
  await OwnedAuthRepository.revokeDevice(deviceId, Date.now());
}

export async function startActivation(input: {
  deviceName?: string;
  clientType?: string;
}): Promise<{
  code: string;
  pollSecret: string;
  expiresAt: number;
  expiresInSeconds: number;
}> {
  const now = Date.now();
  await OwnedAuthRepository.deleteExpiredActivations(now);
  let code = mintActivationCode();
  for (let i = 0; i < 8; i++) {
    const existing = await OwnedAuthRepository.activationByCode(code);
    const jellyfin = await quickConnectByCode(code);
    if (!existing && !jellyfin) break;
    code = mintActivationCode();
  }
  const pollSecret = mintPollSecret();
  await OwnedAuthRepository.insertActivation({
    id: generateUUID(),
    code,
    pollSecretHash: hashSecret(pollSecret),
    deviceName: requireName(input.deviceName || 'TV', 'Device name', 64),
    clientType: requireName(input.clientType || 'tv', 'Client type', 32),
    expiresAt: now + ACTIVATION_TTL_MS,
    now,
  });
  return {
    code,
    pollSecret,
    expiresAt: now + ACTIVATION_TTL_MS,
    expiresInSeconds: Math.round(ACTIVATION_TTL_MS / 1000),
  };
}

function activationState(
  row: {
    expiresAt: number;
    consumedAt: number | null;
    approvedAccountId: string | null;
  } | null,
  now: number
): ActivationPollStatus {
  if (!row) return 'invalid';
  if (row.consumedAt) return 'consumed';
  if (row.approvedAccountId) return 'approved';
  if (row.expiresAt <= now) return 'expired';
  return 'pending';
}

export async function pollActivation(pollSecret: string): Promise<{
  status: ActivationPollStatus;
  token?: string;
  deviceName?: string;
  profileId?: string;
}> {
  if (!pollSecret) return { status: 'invalid' };
  const row = await OwnedAuthRepository.activationByPollHash(
    hashSecret(pollSecret)
  );
  const status = activationState(row, Date.now());
  if (!row) return { status };
  if (status === 'expired') {
    return { status, deviceName: row.deviceName };
  }
  if (
    status !== 'approved' ||
    !row.approvedAccountId ||
    !row.approvedProfileId
  ) {
    return { status, deviceName: row.deviceName };
  }
  const claimed = await OwnedAuthRepository.claimActivation(row.id, Date.now());
  if (!claimed) return { status: 'consumed', deviceName: row.deviceName };
  const account = await OwnedAuthRepository.accountById(row.approvedAccountId);
  const profile = await OwnedAuthRepository.profileById(row.approvedProfileId);
  if (!account || !profile) {
    return { status: 'invalid', deviceName: row.deviceName };
  }
  const issued = await issueDevice({
    account,
    profile,
    deviceName: row.deviceName,
    clientType: row.clientType,
  });
  return {
    status: 'approved',
    token: issued.token,
    deviceName: row.deviceName,
    profileId: row.approvedProfileId,
  };
}

export async function approveActivation(input: {
  session: OwnedSession;
  code: string;
  profileId?: string;
  pin?: string;
  deviceName?: string;
  attemptKey?: string;
}): Promise<{ deviceName: string; profile: AppProfile }> {
  if (
    input.session.source !== 'device' ||
    !input.session.account.encryptedPassword
  ) {
    throw ownedAuthErrors.unauthorized();
  }
  const key = input.attemptKey || input.session.account.id;
  if (!takeApproveAttempt(key)) throw ownedAuthErrors.rateLimited();
  const code = input.code.replace(/\D/g, '');
  if (code.length !== 6) {
    throw ownedAuthErrors.badRequest('Enter the 6-digit code shown on the TV');
  }
  let row = await OwnedAuthRepository.activationByCode(code);
  const now = Date.now();
  if (row && !row.approvedAccountId && row.expiresAt <= now) {
    await OwnedAuthRepository.deleteActivationByCode(code);
    throw ownedAuthErrors.expired(
      'That code has expired. Get a new one on the TV.'
    );
  }
  if (!row) {
    const jellyfin = await quickConnectByCode(code);
    if (!jellyfin) throw ownedAuthErrors.notFound('That code is not valid');
    if (jellyfin.uuid) {
      throw ownedAuthErrors.conflict('That code has already been used');
    }
    const profile =
      (input.profileId
        ? await OwnedAuthRepository.profileById(input.profileId)
        : null) ?? input.session.profile;
    if (profile.accountId !== input.session.account.id) {
      throw ownedAuthErrors.notFound('Profile not found');
    }
    if (profile.hasPin) await assertProfilePin(profile.id, input.pin);
    await quickConnectAuthorize(code, {
      uuid: input.session.account.configUuid,
      encryptedPassword: input.session.account.encryptedPassword,
      profile: profile.personaKey || undefined,
    });
    return { deviceName: jellyfin.deviceName, profile };
  }
  const status = activationState(row, now);
  if (status === 'expired') {
    throw ownedAuthErrors.expired(
      'That code has expired. Get a new one on the TV.'
    );
  }
  if (status === 'consumed' || status === 'approved') {
    throw ownedAuthErrors.conflict('That code has already been used');
  }
  const profile =
    (input.profileId
      ? await OwnedAuthRepository.profileById(input.profileId)
      : null) ?? input.session.profile;
  if (!profile || profile.accountId !== input.session.account.id) {
    throw ownedAuthErrors.notFound('Profile not found');
  }
  if (profile.hasPin) await assertProfilePin(profile.id, input.pin);
  const approved = await OwnedAuthRepository.approveActivation({
    id: row.id,
    accountId: input.session.account.id,
    profileId: profile.id,
  });
  if (!approved) {
    throw ownedAuthErrors.conflict('That code has already been used');
  }
  const jellyfin = await quickConnectByCode(code);
  if (jellyfin && !jellyfin.uuid && input.session.account.encryptedPassword) {
    await quickConnectAuthorize(code, {
      uuid: input.session.account.configUuid,
      encryptedPassword: input.session.account.encryptedPassword,
      profile: profile.personaKey || undefined,
    }).catch((err) => {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'quick connect bridge failed'
      );
    });
  }
  return { deviceName: input.deviceName?.trim() || row.deviceName, profile };
}

export async function lookupActivation(code: string): Promise<{
  status: ActivationPollStatus;
  deviceName?: string;
  clientType?: string;
  expiresAt?: number;
}> {
  const normalised = code.replace(/\D/g, '');
  if (normalised.length !== 6) return { status: 'invalid' };
  let row = await OwnedAuthRepository.activationByCode(normalised);
  if (row && !row.approvedAccountId && row.expiresAt <= Date.now()) {
    await OwnedAuthRepository.deleteActivationByCode(normalised);
    row = null;
  }
  if (!row) {
    const jellyfin = await quickConnectByCode(normalised);
    if (!jellyfin) return { status: 'invalid' };
    return {
      status: jellyfin.uuid ? 'consumed' : 'pending',
      deviceName: jellyfin.deviceName,
      clientType: jellyfin.appName,
    };
  }
  return {
    status: activationState(row, Date.now()),
    deviceName: row.deviceName,
    clientType: row.clientType,
    expiresAt: row.expiresAt,
  };
}

export function extractDeviceToken(header: {
  authorization?: string;
  deviceToken?: string;
  mediaBrowserToken?: string;
}): string | null {
  if (header.deviceToken && isDeviceToken(header.deviceToken)) {
    return header.deviceToken;
  }
  const auth = header.authorization ?? '';
  const bearer = /^Bearer\s+(\S+)/i.exec(auth);
  if (bearer && isDeviceToken(bearer[1])) return bearer[1];
  if (header.mediaBrowserToken && isDeviceToken(header.mediaBrowserToken)) {
    return header.mediaBrowserToken;
  }
  return null;
}

export function isOwnedAuthError(err: unknown): err is OwnedAuthError {
  return err instanceof OwnedAuthError;
}

export { secretsEqual };
