import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../index.js';
import { initDb, closeDb } from '../db/index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
import type { AIOStreams } from '../main/index.js';
import type { MetaPreview, UserData } from '../db/schemas.js';
import type { Catalog } from './dto.js';
import { searchCatalogs, setSearchDeadlineForTests } from './library.js';
import {
  listChannels,
  searchCachedChannels,
  searchChannels,
} from './livetv.js';

const SEARCHABLE = [{ name: 'search' }];

function preview(type: string, id: string, name: string): MetaPreview {
  return { type, id, name } as MetaPreview;
}

function catalog(
  type: string,
  id: string,
  extra: Catalog['extra'] = SEARCHABLE
): Catalog {
  return { type, id, name: id, extra } as Catalog;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Call {
  type: string;
  id: string;
  extras?: string;
}

function mockEngine(opts: {
  uuid: string;
  catalogs: Catalog[];
  getCatalog: (
    type: string,
    id: string,
    extras?: string
  ) => Promise<{ data: MetaPreview[] }>;
}): { engine: AIOStreams; calls: Call[] } {
  const calls: Call[] = [];
  const engine = {
    getCatalogs: () => opts.catalogs,
    getUserData: () =>
      ({ uuid: opts.uuid, encryptedPassword: 'x' }) as UserData,
    getCatalog: async (type: string, id: string, extras?: string) => {
      calls.push({ type, id, extras });
      return opts.getCatalog(type, id, extras);
    },
  } as unknown as AIOStreams;
  return { engine, calls };
}

describe('jellyfin search', { concurrency: 1 }, () => {
  before(async () => {
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
  });

  after(async () => {
    setSearchDeadlineForTests(null);
    await closeDb();
  });

  afterEach(() => {
    setSearchDeadlineForTests(null);
  });

  it('excludes live catalogs from movie and series search', async () => {
    const movie = catalog('movie', 'aiometadata.movie');
    const series = catalog('series', 'aiometadata.series');
    const live = catalog('tv', 'nexotv.pluto');
    const { engine, calls } = mockEngine({
      uuid: 'search-live-exclude',
      catalogs: [movie, series, live],
      getCatalog: async (type, id) => {
        if (type === 'tv') {
          await delay(400);
          return { data: [preview('tv', 'pluto.silo', 'Silo TV')] };
        }
        if (id.includes('series'))
          return { data: [preview('series', 'silo-series', 'Silo')] };
        return { data: [preview('movie', 'silo-movie', 'Silo')] };
      },
    });

    const movies = await searchCatalogs(engine, 'silo', 20, ['movie']);
    const shows = await searchCatalogs(engine, 'silo', 20, ['series']);
    const general = await searchCatalogs(engine, 'silo', 20);

    assert.deepEqual(
      movies.map((i) => i.id),
      ['silo-movie']
    );
    assert.deepEqual(
      shows.map((i) => i.id),
      ['silo-series']
    );
    assert.equal(
      general.some((i) => i.id === 'silo-movie' || i.id === 'silo-series'),
      true
    );
    assert.equal(
      calls.some((c) => c.type === 'tv'),
      false
    );
  });

  it('returns partial results when a catalog misses the search deadline', async () => {
    setSearchDeadlineForTests(150);
    const fast = catalog('movie', 'fast.movies');
    const slow = catalog('movie', 'slow.movies');
    const { engine } = mockEngine({
      uuid: 'search-deadline',
      catalogs: [fast, slow],
      getCatalog: async (_type, id) => {
        if (id === 'slow.movies') {
          await delay(600);
          return { data: [preview('movie', 'slow-silo', 'Silo Slow')] };
        }
        return { data: [preview('movie', 'fast-silo', 'Silo Fast')] };
      },
    });

    const started = Date.now();
    const first = await searchCatalogs(engine, 'silo', 20, ['movie']);
    const elapsed = Date.now() - started;

    assert.ok(elapsed < 450, `search waited ${elapsed}ms`);
    assert.deepEqual(
      first.map((i) => i.id),
      ['fast-silo']
    );

    await delay(700);
    const second = await searchCatalogs(engine, 'silo', 20, ['movie']);
    assert.equal(
      second.some((i) => i.id === 'slow-silo'),
      true
    );
  });

  it('hits the cache for a recased term and dedupes in-flight searches', async () => {
    let fetches = 0;
    const movies = catalog('movie', 'cache.movies');
    const { engine } = mockEngine({
      uuid: 'search-cache',
      catalogs: [movies],
      getCatalog: async () => {
        fetches++;
        await delay(80);
        return { data: [preview('movie', 'silo-movie', 'Silo')] };
      },
    });

    const [lower, upper] = await Promise.all([
      searchCatalogs(engine, 'silo', 20, ['movie']),
      searchCatalogs(engine, 'Silo', 20, ['movie']),
    ]);
    assert.equal(fetches, 1);
    assert.deepEqual(
      lower.map((i) => i.id),
      ['silo-movie']
    );
    assert.deepEqual(
      upper.map((i) => i.id),
      ['silo-movie']
    );

    const cached = await searchCatalogs(engine, '  SILO  ', 20, ['movie']);
    assert.equal(fetches, 1);
    assert.deepEqual(
      cached.map((i) => i.id),
      ['silo-movie']
    );

    await searchCatalogs(engine, 'silo', 40, ['movie']);
    assert.equal(fetches, 2);
  });

  it('isolates cached search results per configuration', async () => {
    const movies = catalog('movie', 'shared.movies');
    const a = mockEngine({
      uuid: 'search-user-a',
      catalogs: [movies],
      getCatalog: async () => ({
        data: [preview('movie', 'a-silo', 'Silo A')],
      }),
    });
    const b = mockEngine({
      uuid: 'search-user-b',
      catalogs: [movies],
      getCatalog: async () => ({
        data: [preview('movie', 'b-silo', 'Silo B')],
      }),
    });

    const fromA = await searchCatalogs(a.engine, 'silo', 20, ['movie']);
    const fromB = await searchCatalogs(b.engine, 'silo', 20, ['movie']);
    assert.deepEqual(
      fromA.map((i) => i.id),
      ['a-silo']
    );
    assert.deepEqual(
      fromB.map((i) => i.id),
      ['b-silo']
    );
  });

  it('keeps channels from the playlists that answered when one playlist fails', async () => {
    const good = catalog('tv', 'good.live');
    const bad = catalog('tv', 'bad.live');
    const { engine } = mockEngine({
      uuid: 'playlist-skip',
      catalogs: [bad, good],
      getCatalog: async (_type, id) => {
        if (id === 'bad.live') throw new Error('playlist down');
        return { data: [preview('tv', 'good.one', 'Good Channel')] };
      },
    });
    const listed = await listChannels(engine, 'playlist-skip-scope', {
      startIndex: 0,
      limit: 20,
    });
    assert.deepEqual(
      listed.channels.map((channel) => channel.meta.id),
      ['good.one']
    );

    const again = mockEngine({
      uuid: 'playlist-skip',
      catalogs: [bad, good],
      getCatalog: async (_type, id) => {
        if (id === 'bad.live')
          return { data: [preview('tv', 'bad.one', 'Bad Channel')] };
        return { data: [preview('tv', 'good.one', 'Good Channel')] };
      },
    });
    const retried = await listChannels(again.engine, 'playlist-skip-scope', {
      startIndex: 0,
      limit: 20,
    });
    assert.deepEqual(
      retried.channels.map((channel) => channel.meta.id),
      ['bad.one', 'good.one']
    );
  });

  it('still finds channels from a cached lineup', async () => {
    const live = catalog('tv', 'nexotv.roku');
    const scope = 'search-channels-scope';
    let fetches = 0;
    const { engine } = mockEngine({
      uuid: 'search-channels',
      catalogs: [live],
      getCatalog: async (_type, _id, extras) => {
        fetches++;
        if (extras?.includes('search=')) {
          await delay(400);
          return { data: [] };
        }
        return {
          data: [
            preview('tv', 'roku.silo', 'Silo Channel'),
            preview('tv', 'roku.news', 'News Channel'),
          ],
        };
      },
    });

    await listChannels(engine, scope, { startIndex: 0, limit: 20 });
    const listed = fetches;

    const cachedOnly = await searchCachedChannels(engine, scope, 'Silo', 10);
    assert.deepEqual(
      cachedOnly.map((c) => c.meta.id),
      ['roku.silo']
    );
    assert.equal(fetches, listed);

    const started = Date.now();
    const found = await searchChannels(engine, scope, 'silo', 10);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 200, `channel search waited ${elapsed}ms`);
    assert.deepEqual(
      found.map((c) => c.meta.id),
      ['roku.silo']
    );
  });
});
