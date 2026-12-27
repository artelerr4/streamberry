import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { AddressInfo } from 'node:net';

vi.hoisted(() => {
  process.env.NODE_ENV ??= 'test';
  process.env.SECRET_KEY ??= '0'.repeat(64);
  // Vite injects BASE_URL=/, which fails core's URL validator.
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.LOG_LEVEL ??= 'error';
  process.env.DATABASE_URI ??= `sqlite:///tmp/streamberry-jf-images-${process.pid}.sqlite`;
});

const {
  encodeImageTag,
  initialiseConfig,
  initDb,
  closeDb,
  config: appConfig,
  setLocalCacheDirForTests,
  setLocalCacheFetchers,
  setUpstreamTimeoutForTests,
} = await import('@aiostreams/core');
const { default: imagesRouter } =
  await import('../src/routes/jellyfin/images.js');
const express = (await import('express')).default;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamberry-jf-images-'));
const ORIGINAL =
  'https://image.tmdb.org/t/p/original/sized-fallback-poster.jpg';
const SIZED = 'https://image.tmdb.org/t/p/w300/sized-fallback-poster.jpg';

describe('Jellyfin sized image fallback', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    setLocalCacheDirForTests(tmp);
    setUpstreamTimeoutForTests(2000);
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();

    const app = express();
    app.use(imagesRouter);
    server = http.createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    setLocalCacheFetchers(null);
    setLocalCacheDirForTests(undefined);
    setUpstreamTimeoutForTests(undefined);
    await closeDb();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('does not fetch or return original bytes when a sized request misses', async () => {
    const fetched: string[] = [];
    setLocalCacheFetchers({
      images: {
        id: 'sized-miss',
        fetch: async (url) => {
          fetched.push(url);
          if (url === SIZED) return null;
          return {
            body: Buffer.from('FULL-SIZE-ORIGINAL-BYTES'),
            contentType: 'image/jpeg',
          };
        },
      },
    });

    const tag = encodeImageTag(ORIGINAL);
    const response = await fetch(
      `${baseUrl}/Items/abc/Images/Primary?tag=${encodeURIComponent(tag)}&maxWidth=300`,
      { redirect: 'manual' }
    );

    expect(fetched).toEqual([SIZED]);
    expect(fetched).not.toContain(ORIGINAL);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(SIZED);
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.toString()).not.toContain('FULL-SIZE-ORIGINAL-BYTES');
  });

  it('still serves a cached sized image for a sized request', async () => {
    const fetched: string[] = [];
    setLocalCacheFetchers({
      images: {
        id: 'sized-hit',
        fetch: async (url) => {
          fetched.push(url);
          return {
            body: Buffer.from(url === SIZED ? 'SIZED-BYTES' : 'ORIGINAL-BYTES'),
            contentType: 'image/jpeg',
          };
        },
      },
    });

    const tag = encodeImageTag(ORIGINAL);
    const response = await fetch(
      `${baseUrl}/Items/abc/Images/Primary?tag=${encodeURIComponent(tag)}&maxWidth=300`
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('SIZED-BYTES');
    expect(fetched).toEqual([SIZED]);
  });
});
