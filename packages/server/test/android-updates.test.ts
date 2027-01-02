import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { once } from 'node:events';
import { type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  androidNightlyUpdateRouter,
  androidUpdateRouter,
} from '../src/routes/updates.js';

vi.hoisted(() => {
  process.env.SECRET_KEY ??= '0'.repeat(64);
  process.env.BASE_URL = 'http://localhost:3000';
});

vi.mock('../src/routes/jellyfin/context.js', () => ({
  userForToken: async (token: string) =>
    token === 'fixture' ? { Id: 'fixture' } : null,
}));

// One stored ZIP entry with just the binary XML chunks the real APK reader uses.
// Fixed-width names allow different builds to have identical sizes and mtimes.
function apk(version: string, code: number) {
  const strings = ['manifest', 'versionCode', 'versionName', version];
  const pool = Buffer.alloc(128);
  pool.writeUInt16LE(1);
  pool.writeUInt16LE(28, 2);
  pool.writeUInt32LE(pool.length, 4);
  pool.writeUInt32LE(strings.length, 8);
  pool.writeUInt32LE(0x100, 16);
  pool.writeUInt32LE(44, 20);
  let offset = 44;
  strings.forEach((s, i) => {
    pool.writeUInt32LE(offset - 44, 28 + 4 * i);
    pool[offset++] = s.length;
    pool[offset++] = s.length;
    offset += pool.write(s, offset) + 1;
  });
  const tag = Buffer.alloc(76);
  tag.writeUInt16LE(0x102);
  tag.writeUInt16LE(16, 2);
  tag.writeUInt32LE(tag.length, 4);
  tag.writeUInt16LE(20, 24);
  tag.writeUInt16LE(20, 26);
  tag.writeUInt16LE(2, 28);
  tag.writeUInt32LE(1, 40);
  tag[51] = 0x10;
  tag.writeUInt32LE(code, 52);
  tag.writeUInt32LE(2, 60);
  tag.writeUInt32LE(3, 64);
  tag[71] = 3;
  tag.writeUInt32LE(3, 72);
  const xml = Buffer.concat([Buffer.alloc(8), pool, tag]);
  xml.writeUInt16LE(3);
  xml.writeUInt16LE(8, 2);
  xml.writeUInt32LE(xml.length, 4);
  const name = Buffer.from('AndroidManifest.xml');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc32(xml), 14);
  local.writeUInt32LE(xml.length, 18);
  local.writeUInt32LE(xml.length, 22);
  local.writeUInt16LE(name.length, 26);
  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50);
  local.copy(directory, 6, 4);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + xml.length, 16);
  return Buffer.concat([local, name, xml, directory, name, end]);
}

const stable = 'thiatro-android-arm64-v8a.apk';
const nightly = 'thiatro-android-nightly-arm64-v8a.apk';
const stableBytes = apk('1.0', 10);
const nightlyBytes = apk('1.1-nightly', 11);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('Android OTA channel isolation', () => {
  let server: Server;
  let base: string;
  let dir: string;
  const get = (url: string, method = 'GET') =>
    fetch(base + url, { method, headers: { 'X-Emby-Token': 'fixture' } });

  function write(name: string, bytes: Buffer) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, bytes);
    fs.utimesSync(file, 1700000000, 1700000000);
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-feed-'));
    vi.stubEnv('THIATRO_DOWNLOADS_DIR', dir);
    write(stable, stableBytes);
    const app = express();
    app.use('/android', androidUpdateRouter);
    app.use('/android-nightly', androidNightlyUpdateRouter);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    base = 'http://127.0.0.1:' + address.port;
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('leaves Stable available when Nightly is absent, even after a cached build', async () => {
    expect((await get('/android-nightly/update.json')).status).toBe(404);
    write(nightly, nightlyBytes);
    expect((await get('/android-nightly/update.json')).status).toBe(200);
    fs.unlinkSync(path.join(dir, nightly));
    expect((await get('/android-nightly/update.json')).status).toBe(404);
    expect((await get('/android-nightly/' + nightly)).status).toBe(404);
    expect((await get('/android/update.json')).status).toBe(200);
    expect(
      Buffer.from(await (await get('/android/' + stable)).arrayBuffer())
    ).toEqual(stableBytes);
  });

  it('separates concurrent reads and warm caches with equal sizes and timestamps', async () => {
    write(nightly, nightlyBytes);
    const check = async (
      channel: string,
      name: string,
      version: string,
      versionCode: number,
      bytes: Buffer
    ) => {
      const response = await get(channel + '/update.json');
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        version,
        versionCode,
        apks: { 'arm64-v8a': { name, sha256: sha(bytes) } },
      });
      expect(
        Buffer.from(await (await get(channel + '/' + name)).arrayBuffer())
      ).toEqual(bytes);
    };
    const release = () => check('/android', stable, '1.0', 10, stableBytes);
    const beta = () =>
      check('/android-nightly', nightly, '1.1-nightly', 11, nightlyBytes);
    await Promise.all([release(), beta(), beta(), release()]);
    await Promise.all([beta(), release()]);
    const next = apk('1.2-nightly', 12);
    write('replacement', next);
    fs.renameSync(path.join(dir, 'replacement'), path.join(dir, nightly));
    await Promise.all([
      release(),
      check('/android-nightly', nightly, '1.2-nightly', 12, next),
    ]);
  });

  it('keeps authentication, method checks and exact download allowlists', async () => {
    write(nightly, nightlyBytes);
    for (const [channel, own, other] of [
      ['/android', stable, nightly],
      ['/android-nightly', nightly, stable],
    ]) {
      for (const file of ['update.json', own]) {
        const url = channel + '/' + file;
        expect((await fetch(base + url)).status).toBe(401);
        expect((await get(url, 'POST')).status).toBe(405);
        const head = await get(url, 'HEAD');
        expect(head.status).toBe(200);
        expect(await head.text()).toBe('');
      }
      expect((await get(channel + '/' + other)).status).toBe(404);
      expect((await get(channel + '/..%2F' + other)).status).toBe(404);
      expect((await get(channel + '/%2e%2e%2f' + other)).status).toBe(404);
      expect((await get(channel + '/..%5C' + other)).status).toBe(404);
    }
  });

  it('still answers Stable when the APK is replaced during the check', async () => {
    const first = get('/android/update.json');
    const next = apk('1.0.1', 13);
    write('replacement', next);
    fs.renameSync(path.join(dir, 'replacement'), path.join(dir, stable));
    const response = await first;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.apks['arm64-v8a'].name).toBe(stable);
    expect(['1.0', '1.0.1']).toContain(body.version);
    const again = await get('/android/update.json');
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({
      version: '1.0.1',
      versionCode: 13,
      apks: { 'arm64-v8a': { name: stable, sha256: sha(next) } },
    });
  });
});
