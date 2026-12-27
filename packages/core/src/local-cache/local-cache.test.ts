import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import '../index.js';
import { initDb, closeDb } from '../db/index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
import {
  blobPathFor,
  diskUsageBytes,
  getCachedImage,
  getCachedReviews,
  getCachedSubtitleBody,
  pruneLocalCache,
  metadataCacheKey,
  readCachedMeta,
  serveCachedMeta,
  setLocalCacheDirForTests,
  setLocalCacheFetchers,
  setLocalCacheMaxGbForTests,
  setUpstreamTimeoutForTests,
  sha256Hex,
  staleWhileRevalidate,
  writeBlobAtomic,
  writeCachedMeta,
} from './index.js';
import type { ParsedMeta } from '../db/schemas.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamberry-local-cache-'));

const sampleMeta = (id: string): ParsedMeta =>
  ({
    id,
    type: 'movie',
    name: 'Cached Film',
    poster: 'https://image.example/poster.jpg',
    background: 'https://image.example/backdrop.jpg',
    logo: 'https://image.example/logo.png',
  }) as ParsedMeta;

describe('persistent local cache', { concurrency: 1 }, () => {
  before(async () => {
    setLocalCacheDirForTests(tmp);
    setUpstreamTimeoutForTests(80);
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
  });

  after(async () => {
    setLocalCacheFetchers(null);
    setLocalCacheDirForTests(undefined);
    setLocalCacheMaxGbForTests(undefined);
    setUpstreamTimeoutForTests(undefined);
    await closeDb();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  beforeEach(() => {
    setLocalCacheFetchers(null);
  });

  it('serves a warm metadata cache hit without calling upstream', async () => {
    await writeCachedMeta('movie', 'tt0111161', sampleMeta('tt0111161'));
    let calls = 0;
    const result = await serveCachedMeta(
      'movie',
      'tt0111161',
      async () => {
        calls++;
        return { success: true, data: sampleMeta('other'), errors: [] };
      },
      async (meta) => ({ success: true, data: meta, errors: [] })
    );
    assert.equal(calls, 0);
    assert.equal(result.data?.name, 'Cached Film');
    const stored = await readCachedMeta('movie', 'tt0111161');
    assert.equal(stored?.value.id, 'tt0111161');
  });

  it('returns cached metadata when upstream fails or times out', async () => {
    await writeCachedMeta(
      'movie',
      'tt0068646',
      sampleMeta('tt0068646'),
      'addon'
    );
    const { LocalCacheRepository } =
      await import('../db/repositories/local-cache.js');
    const row = await LocalCacheRepository.getMetadata(
      metadataCacheKey('movie', 'tt0068646')
    );
    assert.ok(row);
    await LocalCacheRepository.putMetadata({
      ...row!,
      fetchedAt: Date.now() - 48 * 60 * 60 * 1000,
    });

    const started = Date.now();
    const result = await serveCachedMeta(
      'movie',
      'tt0068646',
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        throw new Error('upstream down');
      },
      async (meta) => ({ success: true, data: meta, errors: [] })
    );
    assert.ok(Date.now() - started < 1000);
    assert.equal(result.data?.name, 'Cached Film');
  });

  it('stores and serves cached artwork bytes', async () => {
    const body = Buffer.from('fake-jpeg-bytes');
    setLocalCacheFetchers({
      images: {
        id: 'test-image',
        fetch: async () => ({ body, contentType: 'image/jpeg' }),
      },
    });
    const first = await getCachedImage(
      'https://image.example/poster.jpg',
      'poster',
      'tt0111161'
    );
    assert.ok(first);
    assert.equal(first!.body.toString(), 'fake-jpeg-bytes');

    setLocalCacheFetchers({
      images: {
        id: 'test-image-down',
        fetch: async () => {
          throw new Error('cdn down');
        },
      },
    });
    const second = await getCachedImage(
      'https://image.example/poster.jpg',
      'poster',
      'tt0111161'
    );
    assert.ok(second);
    assert.equal(second!.body.toString(), 'fake-jpeg-bytes');
  });

  it('stores and serves cached subtitle files', async () => {
    setLocalCacheFetchers({
      subtitles: {
        id: 'test-sub',
        fetch: async () => ({
          body: '1\n00:00:01,000 --> 00:00:02,000\nHello\n',
          contentType: 'application/x-subrip',
        }),
      },
    });
    const first = await getCachedSubtitleBody('https://subs.example/a.srt');
    assert.match(first!.body, /Hello/);

    setLocalCacheFetchers({
      subtitles: {
        id: 'test-sub-down',
        fetch: async () => {
          throw new Error('opensubtitles down');
        },
      },
    });
    const second = await getCachedSubtitleBody('https://subs.example/a.srt');
    assert.match(second!.body, /Hello/);
  });

  it('falls back to TMDB reviews when Trakt is down and returns empty for uncached titles', async () => {
    setLocalCacheFetchers({
      reviews: {
        id: 'test-reviews',
        fetchTrakt: async () => {
          throw new Error('trakt down');
        },
        fetchTmdb: async () => ({
          items: [
            {
              id: 42,
              author: 'TMDB Reviewer',
              username: 'tmdb',
              text: 'A TMDB review',
              spoiler: false,
              review: true,
              rating: 8,
              likes: 0,
              replies: 0,
              createdAt: '2020-01-01T00:00:00.000Z',
            },
          ],
          page: 1,
          pageCount: 1,
          totalCount: 1,
        }),
      },
    });

    const page = await getCachedReviews(
      { mediaType: 'movie', imdbId: 'tt0111161', tmdbId: '278' },
      async () => {
        throw new Error('trakt down');
      }
    );
    assert.equal(page.items[0]?.text, 'A TMDB review');

    setLocalCacheFetchers({
      reviews: {
        id: 'test-reviews-empty',
        fetchTrakt: async () => {
          throw new Error('trakt down');
        },
        fetchTmdb: async () => {
          throw new Error('tmdb down');
        },
      },
    });
    const empty = await getCachedReviews(
      { mediaType: 'movie', imdbId: 'tt0000001', tmdbId: '1' },
      async () => {
        throw new Error('trakt down');
      }
    );
    assert.deepEqual(empty.items, []);
  });

  it('returns a successful empty Trakt page without asking TMDB', async () => {
    let tmdbCalls = 0;
    setLocalCacheFetchers({
      reviews: {
        id: 'test-reviews-empty-trakt',
        fetchTrakt: async () => {
          throw new Error('unused');
        },
        fetchTmdb: async () => {
          tmdbCalls++;
          return {
            items: [
              {
                id: 1,
                author: 'TMDB Reviewer',
                username: 'tmdb',
                text: 'should not appear',
                spoiler: false,
                review: true,
                rating: 7,
                likes: 0,
                replies: 0,
                createdAt: null,
              },
            ],
            page: 1,
            pageCount: 1,
            totalCount: 1,
          };
        },
      },
    });
    const page = await getCachedReviews(
      {
        mediaType: 'movie',
        imdbId: `tt011${String(Date.now()).slice(-7)}`,
        tmdbId: String(Date.now()),
      },
      async () => ({ items: [], page: 1, pageCount: 0, totalCount: 0 })
    );
    assert.deepEqual(page.items, []);
    assert.equal(tmdbCalls, 0);
  });

  it('writes blobs atomically with content-addressed fanout paths', async () => {
    const data = Buffer.from('atomic-blob');
    const written = await writeBlobAtomic(data, tmp);
    assert.equal(written.contentHash, sha256Hex(data));
    assert.equal(written.diskPath, blobPathFor(written.contentHash, tmp));
    assert.equal(fs.readFileSync(written.diskPath).toString(), 'atomic-blob');
    const leftovers = fs
      .readdirSync(path.join(tmp, 'tmp'))
      .filter((name) => name.endsWith('.tmp'));
    assert.equal(leftovers.length, 0);
  });

  it('prunes least-recently-used blobs while protecting pinned items', async () => {
    setLocalCacheMaxGbForTests(0.00000005); // ~50 bytes
    const keep = Buffer.alloc(40, 1);
    const drop = Buffer.alloc(40, 2);
    setLocalCacheFetchers({
      images: {
        id: 'prune-images',
        fetch: async (url) => ({
          body: url.includes('keep') ? keep : drop,
          contentType: 'image/jpeg',
        }),
      },
    });
    await getCachedImage('https://image.example/keep.jpg', 'poster', 'keep-id');
    await getCachedImage('https://image.example/drop.jpg', 'poster', 'drop-id');
    const { LocalCacheRepository } =
      await import('../db/repositories/local-cache.js');
    await LocalCacheRepository.pinMedia('keep-id');
    const before = await diskUsageBytes(tmp);
    assert.ok(before > 50);
    const result = await pruneLocalCache();
    assert.ok(result.removed >= 1);
    const kept = await getCachedImage(
      'https://image.example/keep.jpg',
      'poster',
      'keep-id'
    );
    assert.ok(kept);
    assert.equal(kept!.body.length, 40);
  });

  it('stale-while-revalidate returns stale data immediately', async () => {
    let writes = 0;
    const value = await staleWhileRevalidate({
      key: 'swr-test',
      freshMs: 10,
      timeoutMs: 50,
      read: async () => ({ value: 'stale', fetchedAt: Date.now() - 1000 }),
      write: async () => {
        writes++;
      },
      fetch: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return 'fresh';
      },
      empty: 'empty',
    });
    assert.equal(value, 'stale');
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(writes, 1);
  });
});
