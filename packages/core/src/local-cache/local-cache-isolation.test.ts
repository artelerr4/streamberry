import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { AddressInfo } from 'net';
import '../index.js';
import { initDb, closeDb } from '../db/index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
import { AIOStreams } from '../main/index.js';
import { StremioTransformer } from '../transformers/index.js';
import { validateConfig } from '../utils/config.js';
import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import {
  metadataCacheKey,
  setLocalCacheDirForTests,
  setLocalCacheFetchers,
  setUpstreamTimeoutForTests,
} from './index.js';
import type { UserData } from '../db/schemas.js';
import { userScopeKey } from '../utils/user-scope.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamberry-cache-iso-'));

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const POSTER_KEY_A = 'rpdb-key-user-a';
const POSTER_KEY_B = 'rpdb-key-user-b';
const SUB_TOKEN_A = 'subtitle-token-user-a';
const SUB_TOKEN_B = 'subtitle-token-user-b';

function json(res: http.ServerResponse, body: unknown) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function listen(
  handler: http.RequestListener
): Promise<{ server: http.Server; url: string }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

async function userData(
  uuid: string,
  manifestUrl: string,
  extra: Record<string, unknown> = {}
): Promise<UserData> {
  return validateConfig(
    {
      uuid,
      encryptedPassword: `pw-${uuid.slice(0, 8)}`,
      formatter: { id: 'torrentio' },
      sortCriteria: { global: [] },
      presets: [
        {
          type: 'custom',
          instanceId: 'iso',
          enabled: true,
          options: {
            name: 'Isolation Addon',
            manifestUrl,
          },
        },
      ],
      ...extra,
    },
    { skipErrorsFromAddonsOrProxies: true }
  );
}

describe('local cache isolation', { concurrency: 1 }, () => {
  before(async () => {
    setLocalCacheDirForTests(tmp);
    setUpstreamTimeoutForTests(2000);
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
  });

  after(async () => {
    setLocalCacheFetchers(null);
    setLocalCacheDirForTests(undefined);
    setUpstreamTimeoutForTests(undefined);
    await closeDb();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('never serves one configuration poster API key to another from the metadata cache', async () => {
    const movieId = `tt999${String(Date.now()).slice(-7)}`;
    const { server, url } = await listen((req, res) => {
      if (req.url === '/manifest.json') {
        json(res, {
          id: 'iso.meta',
          version: '1.0.0',
          name: 'Isolation Meta',
          resources: ['meta'],
          types: ['movie'],
          idPrefixes: ['tt'],
          catalogs: [],
        });
        return;
      }
      if (req.url?.startsWith('/meta/movie/')) {
        json(res, {
          meta: {
            id: movieId,
            type: 'movie',
            name: 'Isolation Film',
            poster: 'https://image.example/raw-poster.jpg',
          },
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const manifestUrl = `${url}/manifest.json`;
      const aioA = await new AIOStreams(
        await userData(USER_A, manifestUrl, {
          posterService: 'rpdb',
          rpdbApiKey: POSTER_KEY_A,
          usePosterServiceForMeta: true,
          usePosterRedirectApi: true,
        })
      ).initialise();
      const aioB = await new AIOStreams(
        await userData(USER_B, manifestUrl, {
          posterService: 'rpdb',
          rpdbApiKey: POSTER_KEY_B,
          usePosterServiceForMeta: true,
          usePosterRedirectApi: true,
        })
      ).initialise();

      const first = await aioA.getMeta('movie', movieId);
      assert.equal(first.success, true);
      assert.match(String(first.data?.poster), new RegExp(POSTER_KEY_A));
      assert.doesNotMatch(String(first.data?.poster), new RegExp(POSTER_KEY_B));

      const cachedA = await LocalCacheRepository.getMetadata(
        metadataCacheKey('movie', movieId, userScopeKey(aioA.getUserData()))
      );
      assert.ok(cachedA);
      assert.doesNotMatch(cachedA!.payload, new RegExp(POSTER_KEY_A));
      assert.doesNotMatch(cachedA!.payload, /apiKey=/);

      const second = await aioB.getMeta('movie', movieId);
      assert.equal(second.success, true);
      assert.match(String(second.data?.poster), new RegExp(POSTER_KEY_B));
      assert.doesNotMatch(
        String(second.data?.poster),
        new RegExp(POSTER_KEY_A)
      );

      const cachedHit = await aioA.getMeta('movie', movieId);
      assert.match(String(cachedHit.data?.poster), new RegExp(POSTER_KEY_A));
      assert.doesNotMatch(
        String(cachedHit.data?.poster),
        new RegExp(POSTER_KEY_B)
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it('never serves one configuration subtitle tokens to another from the subtitle cache', async () => {
    const movieId = `tt998${String(Date.now()).slice(-7)}`;
    const makeAddon = (token: string) =>
      listen((req, res) => {
        if (req.url === '/manifest.json') {
          json(res, {
            id: `iso.subs.${token}`,
            version: '1.0.0',
            name: 'Isolation Subs',
            resources: ['subtitles'],
            types: ['movie'],
            idPrefixes: ['tt'],
            catalogs: [],
          });
          return;
        }
        if (req.url?.startsWith('/subtitles/movie/')) {
          json(res, {
            subtitles: [
              {
                id: `sub-${token}`,
                lang: 'eng',
                url: `https://subs.example/file.srt?token=${token}`,
              },
            ],
          });
          return;
        }
        res.writeHead(404);
        res.end();
      });

    const addonA = await makeAddon(SUB_TOKEN_A);
    const addonB = await makeAddon(SUB_TOKEN_B);
    try {
      const aioA = await new AIOStreams(
        await userData(USER_A, `${addonA.url}/manifest.json`)
      ).initialise();
      const aioB = await new AIOStreams(
        await userData(USER_B, `${addonB.url}/manifest.json`)
      ).initialise();

      const first = await aioA.getSubtitles('movie', movieId);
      assert.equal(first.data.length, 1);
      assert.match(first.data[0]!.url, new RegExp(SUB_TOKEN_A));

      const second = await aioB.getSubtitles('movie', movieId);
      assert.equal(second.data.length, 1);
      assert.match(second.data[0]!.url, new RegExp(SUB_TOKEN_B));
      assert.doesNotMatch(second.data[0]!.url, new RegExp(SUB_TOKEN_A));

      const cachedHit = await aioA.getSubtitles('movie', movieId);
      assert.match(cachedHit.data[0]!.url, new RegExp(SUB_TOKEN_A));
      assert.doesNotMatch(cachedHit.data[0]!.url, new RegExp(SUB_TOKEN_B));
    } finally {
      await Promise.all(
        [addonA.server, addonB.server].map(
          (server) =>
            new Promise<void>((resolve, reject) =>
              server.close((err) => (err ? reject(err) : resolve()))
            )
        )
      );
    }
  });

  it('runs stream-context setup for cached live/channel metadata and returns formatted streams', async () => {
    const channelId = `iso.live.${Date.now()}`;
    let metaCalls = 0;
    const { server, url } = await listen((req, res) => {
      if (req.url === '/manifest.json') {
        json(res, {
          id: 'iso.channel',
          version: '1.0.0',
          name: 'Isolation Channel',
          resources: ['meta'],
          types: ['channel', 'tv'],
          idPrefixes: ['iso'],
          catalogs: [],
        });
        return;
      }
      if (req.url?.startsWith('/meta/channel/')) {
        metaCalls++;
        json(res, {
          meta: {
            id: channelId,
            type: 'channel',
            name: 'Isolation Live',
            poster: 'https://image.example/channel.jpg',
            videos: [
              {
                id: channelId,
                title: 'Live feed',
                streams: [
                  {
                    name: 'Live',
                    title: 'Isolation HLS',
                    url: 'https://streams.example/live.m3u8',
                  },
                ],
              },
            ],
          },
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const user = await userData(USER_A, `${url}/manifest.json`);
      const aio = await new AIOStreams(user).initialise();
      const transformer = new StremioTransformer(user);

      const first = await aio.getMeta('channel', channelId);
      assert.equal(first.success, true);
      assert.ok(aio.getStreamContext());
      const firstTransformed = await transformer.transformMeta(
        first,
        aio.getStreamContext()?.toFormatterContext(),
        { provideStreamData: true }
      );
      const firstStream = firstTransformed?.meta.videos?.[0]?.streams?.[0] as
        { name?: string; description?: string; url?: string } | undefined;
      assert.ok(firstStream?.name);
      assert.ok(firstStream?.description);
      assert.equal(metaCalls, 1);

      const cachedRow = await LocalCacheRepository.getMetadata(
        metadataCacheKey('channel', channelId, userScopeKey(user))
      );
      assert.ok(
        cachedRow,
        'channel metadata should be stored in the local cache'
      );

      const aioHit = await new AIOStreams(user).initialise();
      const cached = await aioHit.getMeta('channel', channelId);
      assert.equal(metaCalls, 1);
      assert.equal(cached.success, true);
      assert.ok(
        aioHit.getStreamContext(),
        'cache hit must still create stream context'
      );
      const cachedTransformed = await transformer.transformMeta(
        cached,
        aioHit.getStreamContext()?.toFormatterContext(),
        { provideStreamData: true }
      );
      const cachedStream = cachedTransformed?.meta.videos?.[0]?.streams?.[0] as
        { name?: string; description?: string; url?: string } | undefined;
      assert.ok(cachedStream?.name);
      assert.ok(cachedStream?.description);
      assert.equal(cachedStream?.url, 'https://streams.example/live.m3u8');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
