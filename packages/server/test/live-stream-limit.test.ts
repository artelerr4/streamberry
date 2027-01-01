import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { AddressInfo } from 'node:net';

vi.hoisted(() => {
  process.env.NODE_ENV ??= 'test';
  process.env.SECRET_KEY ??= '0'.repeat(64);
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.LOG_LEVEL ??= 'error';
  process.env.DATABASE_URI ??= `sqlite:///tmp/streamberry-live-limit-${process.pid}.sqlite`;
  process.env.STREMIO_STREAM_WINDOW ??= '15';
  process.env.STREMIO_STREAM_MAX_REQUESTS ??= '10';
});

const {
  UserRepository,
  closeDb,
  encodeItemId,
  initDb,
  initialiseConfig,
  config: appConfig,
  setLocalCacheDirForTests,
} = await import('@aiostreams/core');
const { jellyfinContext } = await import('../src/routes/jellyfin/context.js');
const { default: usersRouter } =
  await import('../src/routes/jellyfin/users.js');
const { default: libraryRouter } =
  await import('../src/routes/jellyfin/library.js');
const { default: playbackRouter } =
  await import('../src/routes/jellyfin/playback.js');
const { jellyfinApiRateLimiter } =
  await import('../src/middlewares/ratelimit.js');
const { livePressSkipsStreamLimiter } =
  await import('../src/routes/jellyfin/live-limit.js');
const express = (await import('express')).default;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamberry-live-limit-'));

describe('live channel stream limiter', () => {
  let server: http.Server | undefined;
  let baseUrl: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    setLocalCacheDirForTests(tmp);
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
    const created = await UserRepository.createUser(
      {
        presets: [],
        services: [],
        formatter: { id: 'torrentio' },
        sortCriteria: { global: [] },
      } as never,
      'live-limit-pass'
    );
    const app = express();
    app.use(express.json());
    const jellyfin = express.Router();
    jellyfin.use(jellyfinApiRateLimiter);
    jellyfin.use(jellyfinContext);
    jellyfin.use(usersRouter);
    jellyfin.use(libraryRouter);
    jellyfin.use(playbackRouter);
    app.use('/jellyfin', jellyfin);
    server = http.createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    const login = await fetch(`${baseUrl}/jellyfin/Users/AuthenticateByName`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        Username: created.uuid,
        Pw: 'live-limit-pass',
      }),
    });
    expect(login.status).toBe(200);
    const body = (await login.json()) as {
      AccessToken: string;
      User: { Id: string };
    };
    token = body.AccessToken;
    userId = body.User.Id;
  }, 60_000);

  afterAll(async () => {
    setLocalCacheDirForTests(undefined);
    await closeDb();
    if (server)
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(`/tmp/streamberry-live-limit-${process.pid}.sqlite`, {
      force: true,
    });
  });

  const auth = () => ({
    'content-type': 'application/json',
    'X-Emby-Token': token,
  });

  it('lets a live TV channel press skip the stream limiter', () => {
    expect(
      livePressSkipsStreamLimiter({ k: 'movie', t: 'tv', i: 'dazn.ringside' })
    ).toBe(true);
  });

  it('lets a channel-typed press skip the stream limiter', () => {
    expect(
      livePressSkipsStreamLimiter({
        k: 'movie',
        t: 'channel',
        i: 'dazn.ringside',
      })
    ).toBe(true);
  });

  it('still limits a movie title resolve', () => {
    expect(
      livePressSkipsStreamLimiter({ k: 'movie', t: 'movie', i: 'tt123' })
    ).toBe(false);
  });

  it('lets 20 rapid live presses through item resolve and PlaybackInfo', async () => {
    const channelId = encodeItemId({
      k: 'movie',
      t: 'tv',
      i: 'dazn.ringside',
    });
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      const item = await fetch(
        `${baseUrl}/jellyfin/Users/${userId}/Items/${channelId}`,
        { headers: auth() }
      );
      const info = await fetch(
        `${baseUrl}/jellyfin/Items/${channelId}/PlaybackInfo`,
        {
          method: 'POST',
          headers: auth(),
          body: JSON.stringify({ UserId: userId }),
        }
      );
      statuses.push(item.status, info.status);
    }
    expect(statuses.filter((status) => status === 429)).toEqual([]);
  }, 60_000);

  it('still answers 429 after the stream limiter is spent on movie presses', async () => {
    const movieId = encodeItemId({
      k: 'movie',
      t: 'movie',
      i: 'tt0111161',
    });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const info = await fetch(
        `${baseUrl}/jellyfin/Items/${movieId}/PlaybackInfo`,
        {
          method: 'POST',
          headers: auth(),
          body: JSON.stringify({ UserId: userId }),
        }
      );
      statuses.push(info.status);
    }
    expect(statuses).toContain(429);
  }, 60_000);
});
