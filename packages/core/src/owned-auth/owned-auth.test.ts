import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../index.js';
import { closeDb, getDb, initDb } from '../db/index.js';
import { initialiseConfig } from '../config/index.js';
import { sql } from '../db/sql.js';
import { WatchStateRepository } from '../db/repositories/watch-state.js';
import { generateUUID } from '../utils/crypto.js';
import {
  approveActivation,
  createOwnerAccount,
  createProfile,
  deviceSessionAlive,
  extractDeviceToken,
  listDevices,
  loginOwnedAccount,
  pollActivation,
  resolveDeviceSession,
  resolveLegacySession,
  revokeDevice,
  startActivation,
  switchProfile,
} from './service.js';
import { OwnedAuthError } from './errors.js';
import { hashSecret } from './crypto.js';
import { OwnedAuthRepository } from '../db/repositories/owned-auth.js';

const uuid = '11111111-1111-4111-8111-111111111111';

async function seedUser(): Promise<void> {
  await getDb().exec(
    sql`INSERT INTO users (uuid, password_hash, config, config_salt)
        VALUES (${uuid}, ${'hash'}, ${'{}'}, ${'salt'})`
  );
}

describe('owned auth, profiles, activation and devices', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owned-auth-'));
  const dbPath = path.join(dir, 'db.sqlite');

  before(async () => {
    await initDb(`sqlite://${dbPath}`);
    await initialiseConfig();
    await seedUser();
  });

  after(async () => {
    await closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps legacy persona history on the primary profile and isolates a second profile', async () => {
    const { account, profile: primary } = await createOwnerAccount({
      username: 'david',
      password: 'family-secret',
      configUuid: uuid,
      configPassword: 'config-secret',
      profileName: 'David',
    });
    assert.equal(primary.personaKey, '');
    assert.deepEqual(primary.audioLanguages, ['eng', 'spa']);
    assert.deepEqual(primary.subtitleLanguages, ['eng', 'spa']);

    await WatchStateRepository.upsert(
      { uuid, profile: '' },
      {
        itemKey: 'movie:legacy',
        kind: 'movie',
        mediaType: 'movie',
        baseId: 'tt0000001',
      },
      { positionMs: 12_000, durationMs: 100_000, favorite: true }
    );

    const veronica = await createProfile(account.id, {
      name: 'Veronica',
      audioLanguages: ['eng', 'spa'],
      subtitleLanguages: ['eng', 'spa'],
    });
    assert.equal(veronica.personaKey, 'veronica');
    assert.deepEqual(veronica.audioLanguages, ['eng', 'spa']);
    assert.equal(veronica.audioLanguages.includes('por'), false);

    const legacy = await WatchStateRepository.get(
      { uuid, profile: primary.personaKey },
      'movie:legacy'
    );
    assert.ok(legacy);
    assert.equal(legacy?.positionMs, 12_000);
    assert.equal(legacy?.favorite, true);

    const otherResume = await WatchStateRepository.listResume(
      { uuid, profile: veronica.personaKey },
      10
    );
    assert.equal(otherResume.length, 0);

    await WatchStateRepository.upsert(
      { uuid, profile: veronica.personaKey },
      {
        itemKey: 'movie:veronica',
        kind: 'movie',
        mediaType: 'movie',
        baseId: 'tt0000002',
      },
      { positionMs: 4_000, durationMs: 90_000 }
    );
    const davidResume = await WatchStateRepository.listResume(
      { uuid, profile: '' },
      10
    );
    assert.equal(
      davidResume.some((row) => row.itemKey === 'movie:veronica'),
      false
    );
    const veronicaHistory = await WatchStateRepository.get(
      { uuid, profile: veronica.personaKey },
      'movie:veronica'
    );
    assert.equal(veronicaHistory?.positionMs, 4_000);
  });

  it('logs in, switches profile, and falls back to legacy shared auth', async () => {
    const login = await loginOwnedAccount({
      username: 'david',
      password: 'family-secret',
      deviceName: 'Living room',
      clientType: 'tv',
    });
    const session = await resolveDeviceSession(login.token);
    assert.ok(session);
    assert.equal(session?.profile.personaKey, '');

    const profiles = await OwnedAuthRepository.profilesForAccount(
      login.account.id
    );
    const veronica = profiles.find((p) => p.personaKey === 'veronica');
    assert.ok(veronica);
    const switched = await switchProfile({
      session: session!,
      profileId: veronica!.id,
    });
    assert.equal(switched.personaKey, 'veronica');
    const after = await resolveDeviceSession(login.token);
    assert.equal(after?.profile.personaKey, 'veronica');

    const byName = await resolveLegacySession({ username: 'david' });
    assert.ok(byName);
    assert.equal(byName?.account.username, 'david');
    const legacy = await resolveLegacySession({
      configUuid: uuid,
    });
    assert.ok(legacy);
    assert.equal(legacy?.source, 'legacy');
    assert.equal(legacy?.profile.personaKey, '');
    assert.equal(
      extractDeviceToken({ authorization: `Bearer ${login.token}` }),
      login.token
    );
  });

  it('activates a TV with a 6-digit code and rejects invalid, expired and reused codes', async () => {
    const login = await loginOwnedAccount({
      username: 'david',
      password: 'family-secret',
      deviceName: 'Phone',
      clientType: 'web',
    });
    const session = await resolveDeviceSession(login.token);
    assert.ok(session);

    const started = await startActivation({
      deviceName: 'Bedroom TV',
      clientType: 'android-tv',
    });
    assert.match(started.code, /^\d{6}$/);

    await assert.rejects(
      () =>
        approveActivation({
          session: session!,
          code: '000000',
        }),
      (err: unknown) => err instanceof OwnedAuthError && err.status === 404
    );

    const pending = await pollActivation(started.pollSecret);
    assert.equal(pending.status, 'pending');

    await approveActivation({
      session: session!,
      code: started.code,
      profileId: session!.profile.id,
      deviceName: 'Bedroom TV',
    });

    await assert.rejects(
      () =>
        approveActivation({
          session: session!,
          code: started.code,
        }),
      (err: unknown) => err instanceof OwnedAuthError && err.status === 409
    );

    const approved = await pollActivation(started.pollSecret);
    assert.equal(approved.status, 'approved');
    assert.ok(approved.token);
    const tv = await resolveDeviceSession(approved.token!);
    assert.equal(tv?.device?.deviceName, 'Bedroom TV');

    const reused = await pollActivation(started.pollSecret);
    assert.equal(reused.status, 'consumed');

    const expired = await startActivation({
      deviceName: 'Old TV',
      clientType: 'tv',
    });
    await getDb().exec(
      sql`UPDATE device_activation_codes
             SET expires_at = ${Date.now() - 1000}
           WHERE code = ${expired.code}`
    );
    const expiredPoll = await pollActivation(expired.pollSecret);
    assert.equal(expiredPoll.status, 'expired');
    await assert.rejects(
      () =>
        approveActivation({
          session: session!,
          code: expired.code,
        }),
      (err: unknown) => err instanceof OwnedAuthError && err.status === 410
    );
  });

  it('revokes one device without signing the others out', async () => {
    const first = await loginOwnedAccount({
      username: 'david',
      password: 'family-secret',
      deviceName: 'Shield',
      clientType: 'android-tv',
    });
    const second = await loginOwnedAccount({
      username: 'david',
      password: 'family-secret',
      deviceName: 'Mac',
      clientType: 'macos',
    });
    const devices = await listDevices(first.account.id);
    const shield = devices.find((d) => d.deviceName === 'Shield');
    assert.ok(shield);
    await revokeDevice(first.account.id, shield!.id);

    assert.equal(await resolveDeviceSession(first.token), null);
    assert.equal(await deviceSessionAlive(shield!.id), false);
    const still = await resolveDeviceSession(second.token);
    assert.ok(still);
    assert.equal(still?.device?.deviceName, 'Mac');
    assert.equal(await deviceSessionAlive(still!.device!.id), true);

    const hashed = await OwnedAuthRepository.deviceByTokenHash(
      hashSecret(first.token)
    );
    assert.ok(hashed?.revokedAt);
    void generateUUID;
  });
});
