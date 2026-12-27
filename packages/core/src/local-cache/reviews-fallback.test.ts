import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getGlobalDispatcher, MockAgent, setGlobalDispatcher } from 'undici';
import '../index.js';
import { initDb, closeDb } from '../db/index.js';
import {
  initialiseConfig,
  config as appConfig,
  settingsStore,
} from '../config/index.js';
import { getTraktComments } from '../metadata/trakt.js';
import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import {
  fetchTmdbReviews,
  getCachedReviews,
  reviewsCacheKey,
  setLocalCacheDirForTests,
  setLocalCacheFetchers,
  setUpstreamTimeoutForTests,
} from './index.js';
import type { CachedCommentsPage } from './fetchers.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamberry-reviews-'));
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const imdb = (n: number) => `tt${stamp}${n}`;
const tmdb = (n: number) => `${stamp}${n}`;

const tmdbReviewPage = (text: string): CachedCommentsPage => ({
  items: [
    {
      id: 7,
      author: 'TMDB Reviewer',
      username: 'tmdb',
      text,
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
});

describe('reviews fallback and TMDB miss caching', { concurrency: 1 }, () => {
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

  beforeEach(() => {
    setLocalCacheFetchers(null);
  });

  it('falls back to TMDB when Trakt throws as unavailable', async () => {
    let tmdbCalls = 0;
    setLocalCacheFetchers({
      reviews: {
        id: 'test-reviews',
        fetchTrakt: async () => {
          throw new Error('unused');
        },
        fetchTmdb: async () => {
          tmdbCalls++;
          return tmdbReviewPage('TMDB after unavailable Trakt');
        },
      },
    });

    const page = await getCachedReviews(
      { mediaType: 'movie', imdbId: imdb(1), tmdbId: tmdb(1) },
      async () => {
        throw new Error('Trakt comments unavailable: missing client id');
      }
    );
    assert.equal(page.items[0]?.text, 'TMDB after unavailable Trakt');
    assert.equal(tmdbCalls, 1);
  });

  it('does not fall back to TMDB after a successful empty Trakt page', async () => {
    let tmdbCalls = 0;
    setLocalCacheFetchers({
      reviews: {
        id: 'test-reviews',
        fetchTrakt: async () => {
          throw new Error('unused');
        },
        fetchTmdb: async () => {
          tmdbCalls++;
          return tmdbReviewPage('should not be used');
        },
      },
    });

    const page = await getCachedReviews(
      { mediaType: 'movie', imdbId: imdb(2), tmdbId: tmdb(2) },
      async () => ({ items: [], page: 1, pageCount: 0, totalCount: 0 })
    );
    assert.deepEqual(page.items, []);
    assert.equal(tmdbCalls, 0);

    const cached = await getCachedReviews(
      { mediaType: 'movie', imdbId: imdb(2), tmdbId: tmdb(2) },
      async () => {
        throw new Error('Trakt should not be re-fetched while fresh');
      }
    );
    assert.deepEqual(cached.items, []);
    assert.equal(tmdbCalls, 0);
  });

  it('uses TMDB when Trakt is unconfigured, unmapped, or returns 404', async (t) => {
    const previousClientId = appConfig.metadata.trakt.clientId;
    await settingsStore.set('metadata.trakt.clientId', null);

    let tmdbCalls = 0;
    setLocalCacheFetchers({
      reviews: {
        id: 'test-reviews',
        fetchTrakt: async () => {
          throw new Error('unused');
        },
        fetchTmdb: async (query) => {
          tmdbCalls++;
          return tmdbReviewPage(`TMDB for ${query.imdbId ?? query.tmdbId}`);
        },
      },
    });

    const unconfigured = await getTraktComments({
      mediaType: 'movie',
      imdbId: imdb(3),
      tmdbId: tmdb(3),
    });
    assert.equal(unconfigured.items[0]?.text, `TMDB for ${imdb(3)}`);

    await settingsStore.set('metadata.trakt.clientId', 'trakt-test-client');
    const missingTmdb = tmdb(9);
    const agent = new MockAgent();
    agent.disableNetConnect();
    const previous = getGlobalDispatcher();
    setGlobalDispatcher(agent);
    t.after(() => {
      setGlobalDispatcher(previous);
    });
    agent
      .get('https://api.trakt.tv')
      .intercept({
        path: `/search/tmdb/${missingTmdb}?type=movie`,
      })
      .reply(404, { error: 'not found' });
    const missingId = await getTraktComments({
      mediaType: 'movie',
      tmdbId: missingTmdb,
    });
    assert.equal(missingId.items[0]?.text, `TMDB for ${missingTmdb}`);

    agent
      .get('https://api.trakt.tv')
      .intercept({
        path: `/movies/${imdb(4)}/comments/likes?page=1&limit=50`,
      })
      .reply(404, { error: 'not found' });

    const notFound = await getTraktComments({
      mediaType: 'movie',
      imdbId: imdb(4),
      tmdbId: tmdb(4),
    });
    assert.equal(notFound.items[0]?.text, `TMDB for ${imdb(4)}`);
    assert.equal(tmdbCalls, 3);

    t.after(async () => {
      await settingsStore.set('metadata.trakt.clientId', previousClientId);
    });
  });

  it('keeps a successful empty Trakt comments response without calling TMDB', async (t) => {
    await settingsStore.set('metadata.trakt.clientId', 'trakt-test-client');
    let tmdbCalls = 0;
    setLocalCacheFetchers({
      reviews: {
        id: 'test-reviews',
        fetchTrakt: async () => {
          throw new Error('unused');
        },
        fetchTmdb: async () => {
          tmdbCalls++;
          return tmdbReviewPage('should not be used');
        },
      },
    });

    const agent = new MockAgent();
    agent.disableNetConnect();
    const previous = getGlobalDispatcher();
    setGlobalDispatcher(agent);
    t.after(() => setGlobalDispatcher(previous));
    agent
      .get('https://api.trakt.tv')
      .intercept({
        path: `/movies/${imdb(5)}/comments/likes?page=1&limit=50`,
      })
      .reply(200, [], {
        headers: {
          'content-type': 'application/json',
          'x-pagination-page-count': '0',
          'x-pagination-item-count': '0',
        },
      });

    const page = await getTraktComments({
      mediaType: 'movie',
      imdbId: imdb(5),
      tmdbId: tmdb(5),
    });
    assert.deepEqual(page.items, []);
    assert.equal(tmdbCalls, 0);
  });

  it('returns and caches an empty TMDB page when find succeeds with no match', async (t) => {
    await settingsStore.set('metadata.tmdb.apiKey', 'tmdb-test-key');
    await settingsStore.set('metadata.tmdb.accessToken', null);

    const agent = new MockAgent();
    agent.disableNetConnect();
    const previous = getGlobalDispatcher();
    setGlobalDispatcher(agent);
    t.after(() => setGlobalDispatcher(previous));

    let findHits = 0;
    agent
      .get('https://api.themoviedb.org')
      .intercept({
        path: `/3/find/${imdb(6)}?external_source=imdb_id&api_key=tmdb-test-key`,
      })
      .reply(() => {
        findHits++;
        return {
          statusCode: 200,
          data: JSON.stringify({ movie_results: [], tv_results: [] }),
          responseOptions: {
            headers: { 'content-type': 'application/json' },
          },
        };
      })
      .persist();

    const first = await fetchTmdbReviews({
      mediaType: 'movie',
      imdbId: imdb(6),
    });
    assert.deepEqual(first.items, []);
    assert.equal(findHits, 1);

    const cached = await getCachedReviews(
      { mediaType: 'movie', imdbId: imdb(6) },
      async () => {
        throw new Error('Trakt comments unavailable: missing client id');
      }
    );
    assert.deepEqual(cached.items, []);
    assert.equal(findHits, 2);

    const again = await getCachedReviews(
      { mediaType: 'movie', imdbId: imdb(6) },
      async () => {
        throw new Error('Trakt comments unavailable: missing client id');
      }
    );
    assert.deepEqual(again.items, []);
    assert.equal(findHits, 2);

    const row = await LocalCacheRepository.getReviews(
      reviewsCacheKey({ mediaType: 'movie', imdbId: imdb(6) }, 'tmdb')
    );
    assert.ok(row);
  });

  it('does not cache TMDB find transport or HTTP errors as an empty miss', async (t) => {
    await settingsStore.set('metadata.tmdb.apiKey', 'tmdb-test-key');
    await settingsStore.set('metadata.tmdb.accessToken', null);

    const agent = new MockAgent();
    agent.disableNetConnect();
    const previous = getGlobalDispatcher();
    setGlobalDispatcher(agent);
    t.after(() => setGlobalDispatcher(previous));

    let findHits = 0;
    agent
      .get('https://api.themoviedb.org')
      .intercept({
        path: `/3/find/${imdb(7)}?external_source=imdb_id&api_key=tmdb-test-key`,
      })
      .reply(() => {
        findHits++;
        return {
          statusCode: 500,
          data: 'upstream error',
        };
      })
      .persist();

    await assert.rejects(
      () =>
        fetchTmdbReviews({
          mediaType: 'movie',
          imdbId: imdb(7),
        }),
      /TMDB find failed: 500/
    );
    assert.equal(findHits, 1);

    const first = await getCachedReviews(
      { mediaType: 'movie', imdbId: imdb(7) },
      async () => {
        throw new Error('Trakt comments unavailable: missing client id');
      }
    );
    assert.deepEqual(first.items, []);
    assert.equal(findHits, 2);

    const second = await getCachedReviews(
      { mediaType: 'movie', imdbId: imdb(7) },
      async () => {
        throw new Error('Trakt comments unavailable: missing client id');
      }
    );
    assert.deepEqual(second.items, []);
    assert.equal(findHits, 3);

    const row = await LocalCacheRepository.getReviews(
      reviewsCacheKey({ mediaType: 'movie', imdbId: imdb(7) }, 'tmdb')
    );
    assert.equal(row, null);
  });
});
