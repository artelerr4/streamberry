import { getDb } from '../db.js';
import { sql } from '../sql.js';
import { parseLanguageList } from '../../owned-auth/crypto.js';
import type {
  AppAccount,
  AppAccountRole,
  AppProfile,
  DeviceActivation,
  DeviceToken,
} from '../../owned-auth/types.js';

interface AccountRow {
  id: string;
  username: string;
  password_hash: string;
  role: string;
  config_uuid: string;
  encrypted_password: string;
  created_at: number | string;
  updated_at: number | string;
  [k: string]: unknown;
}

interface ProfileRow {
  id: string;
  account_id: string;
  name: string;
  persona_key: string;
  audio_languages: string;
  subtitle_languages: string;
  subtitle_mode: string;
  avatar: string | null;
  color: string | null;
  pin_hash: string | null;
  auto_skip_picker: number | string;
  created_at: number | string;
  updated_at: number | string;
  [k: string]: unknown;
}

interface DeviceRow {
  id: string;
  account_id: string;
  token_hash: string;
  device_name: string;
  client_type: string;
  active_profile_id: string | null;
  unlocked_lock_tag: string | null;
  last_seen_at: number | string;
  revoked_at: number | string | null;
  created_at: number | string;
  [k: string]: unknown;
}

interface ActivationRow {
  id: string;
  code: string;
  poll_secret_hash: string;
  device_name: string;
  client_type: string;
  expires_at: number | string;
  consumed_at: number | string | null;
  approved_account_id: string | null;
  approved_profile_id: string | null;
  issued_token: string | null;
  created_at: number | string;
  [k: string]: unknown;
}

const num = (v: number | string | null | undefined): number | null =>
  v == null ? null : Number(v);

function toAccount(row: AccountRow): AppAccount {
  return {
    id: row.id,
    username: row.username,
    role: row.role as AppAccountRole,
    configUuid: row.config_uuid,
    encryptedPassword: row.encrypted_password,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function toProfile(row: ProfileRow): AppProfile {
  return {
    id: row.id,
    accountId: row.account_id,
    name: row.name,
    personaKey: row.persona_key,
    audioLanguages: parseLanguageList(row.audio_languages),
    subtitleLanguages: parseLanguageList(row.subtitle_languages),
    subtitleMode: row.subtitle_mode,
    avatar: row.avatar,
    color: row.color,
    hasPin: !!row.pin_hash,
    autoSkipPicker: Number(row.auto_skip_picker) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function toDevice(row: DeviceRow): DeviceToken {
  return {
    id: row.id,
    accountId: row.account_id,
    deviceName: row.device_name,
    clientType: row.client_type,
    activeProfileId: row.active_profile_id,
    unlockedLockTag: row.unlocked_lock_tag ?? '',
    lastSeenAt: Number(row.last_seen_at),
    revokedAt: num(row.revoked_at),
    createdAt: Number(row.created_at),
  };
}

function toActivation(row: ActivationRow): DeviceActivation {
  return {
    id: row.id,
    code: row.code,
    deviceName: row.device_name,
    clientType: row.client_type,
    expiresAt: Number(row.expires_at),
    consumedAt: num(row.consumed_at),
    approvedAccountId: row.approved_account_id,
    approvedProfileId: row.approved_profile_id,
    createdAt: Number(row.created_at),
  };
}

export class OwnedAuthRepository {
  static async countAccounts(): Promise<number> {
    return getDb().count(sql`SELECT COUNT(*) FROM app_accounts`);
  }

  static async insertAccount(row: {
    id: string;
    username: string;
    passwordHash: string;
    role: AppAccountRole;
    configUuid: string;
    encryptedPassword: string;
    now: number;
  }): Promise<void> {
    await getDb().exec(
      sql`INSERT INTO app_accounts
            (id, username, password_hash, role, config_uuid, encrypted_password, created_at, updated_at)
          VALUES (${row.id}, ${row.username}, ${row.passwordHash}, ${row.role},
                  ${row.configUuid}, ${row.encryptedPassword}, ${row.now}, ${row.now})`
    );
  }

  static async accountByUsername(
    username: string
  ): Promise<(AppAccount & { passwordHash: string }) | null> {
    const row = await getDb().maybeOne<AccountRow>(
      sql`SELECT * FROM app_accounts WHERE username = ${username}`
    );
    return row ? { ...toAccount(row), passwordHash: row.password_hash } : null;
  }

  static async accountById(id: string): Promise<AppAccount | null> {
    const row = await getDb().maybeOne<AccountRow>(
      sql`SELECT * FROM app_accounts WHERE id = ${id}`
    );
    return row ? toAccount(row) : null;
  }

  static async accountsForConfig(uuid: string): Promise<AppAccount[]> {
    const rows = await getDb().query<AccountRow>(
      sql`SELECT * FROM app_accounts WHERE config_uuid = ${uuid} ORDER BY created_at`
    );
    return rows.map(toAccount);
  }

  static async insertProfile(row: {
    id: string;
    accountId: string;
    name: string;
    personaKey: string;
    audioLanguages: string[];
    subtitleLanguages: string[];
    subtitleMode: string;
    avatar: string | null;
    color: string | null;
    pinHash: string | null;
    autoSkipPicker: boolean;
    now: number;
  }): Promise<void> {
    await getDb().exec(
      sql`INSERT INTO app_profiles
            (id, account_id, name, persona_key, audio_languages, subtitle_languages,
             subtitle_mode, avatar, color, pin_hash, auto_skip_picker, created_at, updated_at)
          VALUES (${row.id}, ${row.accountId}, ${row.name}, ${row.personaKey},
                  ${JSON.stringify(row.audioLanguages)}, ${JSON.stringify(row.subtitleLanguages)},
                  ${row.subtitleMode}, ${row.avatar}, ${row.color}, ${row.pinHash},
                  ${row.autoSkipPicker ? 1 : 0}, ${row.now}, ${row.now})`
    );
  }

  static async profilesForAccount(accountId: string): Promise<AppProfile[]> {
    const rows = await getDb().query<ProfileRow>(
      sql`SELECT * FROM app_profiles WHERE account_id = ${accountId}
           ORDER BY CASE WHEN persona_key = '' THEN 0 ELSE 1 END, created_at`
    );
    return rows.map(toProfile);
  }

  static async profileById(id: string): Promise<AppProfile | null> {
    const row = await getDb().maybeOne<ProfileRow>(
      sql`SELECT * FROM app_profiles WHERE id = ${id}`
    );
    return row ? toProfile(row) : null;
  }

  static async profilePinHash(id: string): Promise<string | null> {
    const row = await getDb().maybeOne<{ pin_hash: string | null }>(
      sql`SELECT pin_hash FROM app_profiles WHERE id = ${id}`
    );
    return row?.pin_hash ?? null;
  }

  static async profileByPersona(
    accountId: string,
    personaKey: string
  ): Promise<AppProfile | null> {
    const row = await getDb().maybeOne<ProfileRow>(
      sql`SELECT * FROM app_profiles
           WHERE account_id = ${accountId} AND persona_key = ${personaKey}`
    );
    return row ? toProfile(row) : null;
  }

  static async updateProfile(
    id: string,
    patch: {
      name?: string;
      audioLanguages?: string[];
      subtitleLanguages?: string[];
      subtitleMode?: string;
      avatar?: string | null;
      color?: string | null;
      pinHash?: string | null;
      autoSkipPicker?: boolean;
      now: number;
    }
  ): Promise<void> {
    const current = await getDb().one<ProfileRow>(
      sql`SELECT * FROM app_profiles WHERE id = ${id}`
    );
    await getDb().exec(
      sql`UPDATE app_profiles SET
            name = ${patch.name ?? current.name},
            audio_languages = ${JSON.stringify(patch.audioLanguages ?? parseLanguageList(current.audio_languages))},
            subtitle_languages = ${JSON.stringify(patch.subtitleLanguages ?? parseLanguageList(current.subtitle_languages))},
            subtitle_mode = ${patch.subtitleMode ?? current.subtitle_mode},
            avatar = ${patch.avatar === undefined ? current.avatar : patch.avatar},
            color = ${patch.color === undefined ? current.color : patch.color},
            pin_hash = ${patch.pinHash === undefined ? current.pin_hash : patch.pinHash},
            auto_skip_picker = ${
              patch.autoSkipPicker === undefined
                ? Number(current.auto_skip_picker)
                : patch.autoSkipPicker
                  ? 1
                  : 0
            },
            updated_at = ${patch.now}
          WHERE id = ${id}`
    );
  }

  static async deleteProfile(id: string): Promise<void> {
    await getDb().exec(sql`DELETE FROM app_profiles WHERE id = ${id}`);
  }

  static async insertDevice(row: {
    id: string;
    accountId: string;
    tokenHash: string;
    deviceName: string;
    clientType: string;
    activeProfileId: string | null;
    unlockedLockTag: string;
    now: number;
  }): Promise<void> {
    await getDb().exec(
      sql`INSERT INTO device_tokens
            (id, account_id, token_hash, device_name, client_type, active_profile_id,
             unlocked_lock_tag, last_seen_at, revoked_at, created_at)
          VALUES (${row.id}, ${row.accountId}, ${row.tokenHash}, ${row.deviceName},
                  ${row.clientType}, ${row.activeProfileId}, ${row.unlockedLockTag},
                  ${row.now}, NULL, ${row.now})`
    );
  }

  static async deviceByTokenHash(
    tokenHash: string
  ): Promise<(DeviceToken & { tokenHash: string }) | null> {
    const row = await getDb().maybeOne<DeviceRow>(
      sql`SELECT * FROM device_tokens WHERE token_hash = ${tokenHash}`
    );
    return row ? { ...toDevice(row), tokenHash: row.token_hash } : null;
  }

  static async deviceById(id: string): Promise<DeviceToken | null> {
    const row = await getDb().maybeOne<DeviceRow>(
      sql`SELECT * FROM device_tokens WHERE id = ${id}`
    );
    return row ? toDevice(row) : null;
  }

  static async devicesForAccount(accountId: string): Promise<DeviceToken[]> {
    const rows = await getDb().query<DeviceRow>(
      sql`SELECT * FROM device_tokens
           WHERE account_id = ${accountId} AND revoked_at IS NULL
           ORDER BY last_seen_at DESC`
    );
    return rows.map(toDevice);
  }

  static async touchDevice(id: string, now: number): Promise<void> {
    await getDb().exec(
      sql`UPDATE device_tokens SET last_seen_at = ${now} WHERE id = ${id}`
    );
  }

  static async setDeviceProfile(
    id: string,
    profileId: string,
    now: number,
    unlockedLockTag = ''
  ): Promise<void> {
    await getDb().exec(
      sql`UPDATE device_tokens
             SET active_profile_id = ${profileId},
                 unlocked_lock_tag = ${unlockedLockTag},
                 last_seen_at = ${now}
           WHERE id = ${id} AND revoked_at IS NULL`
    );
  }

  static async renameDevice(id: string, name: string): Promise<void> {
    await getDb().exec(
      sql`UPDATE device_tokens SET device_name = ${name} WHERE id = ${id}`
    );
  }

  static async revokeDevice(id: string, now: number): Promise<void> {
    await getDb().exec(
      sql`UPDATE device_tokens SET revoked_at = ${now}
           WHERE id = ${id} AND revoked_at IS NULL`
    );
  }

  static async insertActivation(row: {
    id: string;
    code: string;
    pollSecretHash: string;
    deviceName: string;
    clientType: string;
    expiresAt: number;
    now: number;
  }): Promise<void> {
    await getDb().exec(
      sql`INSERT INTO device_activation_codes
            (id, code, poll_secret_hash, device_name, client_type, expires_at,
             consumed_at, approved_account_id, approved_profile_id, issued_token, created_at)
          VALUES (${row.id}, ${row.code}, ${row.pollSecretHash}, ${row.deviceName},
                  ${row.clientType}, ${row.expiresAt}, NULL, NULL, NULL, NULL, ${row.now})`
    );
  }

  static async activationByCode(code: string): Promise<
    | (DeviceActivation & {
        pollSecretHash: string;
        issuedToken: string | null;
      })
    | null
  > {
    const row = await getDb().maybeOne<ActivationRow>(
      sql`SELECT * FROM device_activation_codes WHERE code = ${code}`
    );
    return row
      ? {
          ...toActivation(row),
          pollSecretHash: row.poll_secret_hash,
          issuedToken: row.issued_token,
        }
      : null;
  }

  static async activationByPollHash(pollSecretHash: string): Promise<
    | (DeviceActivation & {
        pollSecretHash: string;
        issuedToken: string | null;
      })
    | null
  > {
    const row = await getDb().maybeOne<ActivationRow>(
      sql`SELECT * FROM device_activation_codes WHERE poll_secret_hash = ${pollSecretHash}`
    );
    return row
      ? {
          ...toActivation(row),
          pollSecretHash: row.poll_secret_hash,
          issuedToken: row.issued_token,
        }
      : null;
  }

  static async approveActivation(row: {
    id: string;
    accountId: string;
    profileId: string;
  }): Promise<boolean> {
    const result = await getDb().exec(
      sql`UPDATE device_activation_codes
             SET approved_account_id = ${row.accountId},
                 approved_profile_id = ${row.profileId},
                 issued_token = NULL
           WHERE id = ${row.id}
             AND consumed_at IS NULL
             AND approved_account_id IS NULL`
    );
    return result.rowCount > 0;
  }

  static async claimActivation(id: string, now: number): Promise<boolean> {
    const result = await getDb().exec(
      sql`UPDATE device_activation_codes
             SET consumed_at = ${now}, issued_token = NULL
           WHERE id = ${id}
             AND consumed_at IS NULL
             AND approved_account_id IS NOT NULL`
    );
    return result.rowCount > 0;
  }

  static async deleteExpiredActivations(now: number): Promise<void> {
    await getDb().exec(
      sql`DELETE FROM device_activation_codes
           WHERE expires_at <= ${now}
             AND approved_account_id IS NULL`
    );
  }

  static async deleteActivationByCode(code: string): Promise<void> {
    await getDb().exec(
      sql`DELETE FROM device_activation_codes WHERE code = ${code}`
    );
  }

  static async deleteActivation(id: string): Promise<void> {
    await getDb().exec(
      sql`DELETE FROM device_activation_codes WHERE id = ${id}`
    );
  }
}
