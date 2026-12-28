import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../index.js';
import { closeDb, getDb, initDb } from '../db/index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
import { sql } from '../db/sql.js';
import { WatchStateRepository } from '../db/repositories/watch-state.js';
import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import type { TMDBTitle } from '../metadata/tmdb.js';
import type { UserData } from '../db/schemas.js';
import { setLocalCacheDirForTests } from '../local-cache/index.js';
import {
  collapseHistory,
  dropWatchedRows,
  historyFingerprint,
  isWatchedTitle,
  profileRecsCacheKey,
  rankCandidates,
  seedRowTitles,
  serveBecauseYouWatched,
  tmdbRecsCacheKey,
  watchedSetOf,
  weighSeeds,
  type BecauseYouWatchedItem,
  type WatchedTitle,
  type WeightedSeed,
} from './because-you-watched.js';
import type { WatchStateRow } from '../db/repositories/watch-state.js';

const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function movieTitle(tmdbId: number, title: string, popularity = 10): TMDBTitle {
  return {
    tmdbId,
    mediaType: 'movie',
    title,
    popularity,
    voteCount: 100,
    genreIds: [],
  };
}

function tvTitle(tmdbId: number, title: string, popularity = 10): TMDBTitle {
  return {
    tmdbId,
    mediaType: 'tv',
    title,
    popularity,
    voteCount: 100,
    genreIds: [],
  };
}

function watched(
  partial: Partial<WatchedTitle> &
    Pick<WatchedTitle, 'kind' | 'baseId' | 'title'>
): WatchedTitle {
  return {
    key: `${partial.kind}|${partial.baseId}`,
    mediaType: partial.kind === 'movie' ? 'movie' : 'series',
    played: true,
    sortAt: 1,
    ...partial,
  };
}

function seed(
  title: WatchedTitle & { tmdbId: number },
  recency: number,
  played = true
): WeightedSeed {
  return {
    ...title,
    played,
    recency,
    weight: recency * (played ? 1.25 : 1),
  };
}

async function seedUser(): Promise<void> {
  await getDb().exec(
    sql`INSERT INTO users (uuid, password_hash, config, config_salt)
        VALUES (${uuid}, ${'hash'}, ${'{}'}, ${'salt'})`
  );
}

async function watchMovie(
  profile: string,
  baseId: string,
  name: string,
  opts: { played?: boolean; lastPlayedAt?: number } = {}
): Promise<void> {
  await WatchStateRepository.upsert(
    { uuid, profile },
    {
      itemKey: `m|${baseId}`,
      kind: 'movie',
      mediaType: 'movie',
      baseId,
    },
    {
      played: opts.played ?? true,
      positionMs: opts.played === false ? 12_000 : 0,
      durationMs: 100_000,
      lastPlayedAt: opts.lastPlayedAt ?? Date.now(),
      snapshot: { name },
    }
  );
}

const userData = { uuid } as UserData;

describe('because you watched ranking', () => {
  it('ranks titles recommended by more seeds, then recency, then TMDB popularity', () => {
    const dune = seed(
      watched({
        kind: 'movie',
        baseId: 'tmdb:438631',
        title: 'Dune',
        tmdbId: 438631,
      }),
      1
    );
    const silo = seed(
      watched({
        kind: 'series',
        baseId: 'tmdb:125988',
        title: 'Silo',
        tmdbId: 125988,
      }),
      0.5
    );
    const lists = new Map<string, TMDBTitle[]>([
      [
        dune.key,
        [
          movieTitle(1, 'Shared', 5),
          movieTitle(2, 'Dune only', 50),
          movieTitle(438631, 'Dune', 99),
        ],
      ],
      [silo.key, [tvTitle(3, 'Shared show', 8), movieTitle(1, 'Shared', 5)]],
    ]);
    const ranked = rankCandidates(
      [dune, silo],
      lists,
      watchedSetOf([dune, silo])
    );
    assert.equal(ranked[0]?.title, 'Shared');
    assert.ok(ranked.some((t) => t.title === 'Dune only'));
    assert.ok(ranked.some((t) => t.title === 'Shared show'));
    assert.equal(
      ranked.some((t) => t.tmdbId === 438631),
      false
    );
  });

  it('drops titles the profile already watched and keeps movies mixed with shows', () => {
    const dune = seed(
      watched({
        kind: 'movie',
        baseId: 'tmdb:438631',
        title: 'Dune',
        tmdbId: 438631,
      }),
      1
    );
    const watchedTitles = [
      dune,
      watched({
        kind: 'series',
        baseId: 'tmdb:125988',
        title: 'Silo',
        tmdbId: 125988,
      }),
    ];
    const set = watchedSetOf(watchedTitles);
    assert.equal(isWatchedTitle(tvTitle(125988, 'Silo'), set), true);
    const row = seedRowTitles(
      [
        tvTitle(125988, 'Silo'),
        tvTitle(9, 'Foundation'),
        movieTitle(10, 'Arrival'),
      ],
      set
    );
    assert.deepEqual(
      row.map((t) => t.title),
      ['Foundation', 'Arrival']
    );
  });

  it('collapses episodes of one show into a single seed', () => {
    const rows = [
      {
        kind: 'episode',
        mediaType: 'series',
        baseId: 'tmdb:125988',
        videoId: 'tmdb:125988:1:2',
        played: true,
        sortAt: 20,
        snapshot: { seriesName: 'Silo', name: 'Order' },
      },
      {
        kind: 'episode',
        mediaType: 'series',
        baseId: 'tmdb:125988',
        videoId: 'tmdb:125988:1:1',
        played: true,
        sortAt: 10,
        snapshot: { seriesName: 'Silo', name: 'Freedom Day' },
      },
    ] as WatchStateRow[];
    const collapsed = collapseHistory(rows);
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0]?.title, 'Silo');
    assert.equal(collapsed[0]?.kind, 'series');
  });
});

describe('because you watched cache and isolation', { concurrency: 1 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'because-you-watched-'));
  const dbPath = path.join(dir, 'db.sqlite');

  before(async () => {
    setLocalCacheDirForTests(dir);
    await initDb(`sqlite://${dbPath}`);
    await initialiseConfig();
    await seedUser();
  });

  after(async () => {
    setLocalCacheDirForTests(undefined);
    await closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('builds recommendations from one profile history and never from another', async () => {
    await watchMovie('', 'tmdb:438631', 'Dune', { lastPlayedAt: 200 });
    await watchMovie('kids', 'tmdb:11', 'Star Wars', { lastPlayedAt: 300 });

    const lists: Record<string, TMDBTitle[]> = {
      'movie:438631': [
        movieTitle(101, 'Arrival'),
        movieTitle(102, 'Blade Runner 2049'),
      ],
      'movie:11': [movieTitle(201, 'The Empire Strikes Back')],
    };
    const deps = {
      fetchList: async (
        mediaType: 'movie' | 'tv',
        tmdbId: number
      ): Promise<TMDBTitle[]> => lists[`${mediaType}:${tmdbId}`] ?? [],
      resolveTmdb: async (title: WatchedTitle) =>
        Number(title.baseId.replace('tmdb:', '')) || undefined,
      openTitle: async (title: TMDBTitle): Promise<BecauseYouWatchedItem> =>
        ({
          id: `tmdb:${title.tmdbId}`,
          type: title.mediaType === 'movie' ? 'movie' : 'series',
          name: title.title,
          tmdbId: title.tmdbId,
          mediaType: title.mediaType,
        }) as BecauseYouWatchedItem,
    };

    const owner = await serveBecauseYouWatched(
      { uuid, profile: '' },
      userData,
      null,
      deps
    );
    const kids = await serveBecauseYouWatched(
      { uuid, profile: 'kids' },
      userData,
      null,
      deps
    );

    const ownerNames = owner.rows.flatMap((r) => r.items.map((i) => i.name));
    const kidsNames = kids.rows.flatMap((r) => r.items.map((i) => i.name));
    assert.ok(ownerNames.includes('Arrival'));
    assert.equal(ownerNames.includes('The Empire Strikes Back'), false);
    assert.ok(kidsNames.includes('The Empire Strikes Back'));
    assert.equal(kidsNames.includes('Arrival'), false);
    assert.equal(
      owner.rows.some((r) => r.seedTitle === 'Star Wars'),
      false
    );
    assert.equal(
      kids.rows.some((r) => r.seedTitle === 'Dune'),
      false
    );

    const ownerKey = profileRecsCacheKey(uuid, '');
    const kidsKey = profileRecsCacheKey(uuid, 'kids');
    assert.notEqual(ownerKey, kidsKey);
    const ownerCache = await LocalCacheRepository.getMetadata(ownerKey);
    const kidsCache = await LocalCacheRepository.getMetadata(kidsKey);
    assert.ok(ownerCache);
    assert.ok(kidsCache);
    assert.equal(ownerCache?.payload.includes('Star Wars'), false);
    assert.equal(kidsCache?.payload.includes('Dune'), false);
  });

  it('serves a cached profile list without refetching TMDB', async () => {
    await watchMovie('cache', 'tmdb:550', 'Fight Club', { lastPlayedAt: 400 });
    let fetches = 0;
    const deps = {
      fetchList: async (): Promise<TMDBTitle[]> => {
        fetches++;
        return [movieTitle(551, 'Se7en'), movieTitle(552, 'The Game')];
      },
      resolveTmdb: async (title: WatchedTitle) =>
        Number(title.baseId.replace('tmdb:', '')) || undefined,
      openTitle: async (title: TMDBTitle): Promise<BecauseYouWatchedItem> =>
        ({
          id: `tmdb:${title.tmdbId}`,
          type: 'movie',
          name: title.title,
          tmdbId: title.tmdbId,
          mediaType: title.mediaType,
        }) as BecauseYouWatchedItem,
    };
    const first = await serveBecauseYouWatched(
      { uuid, profile: 'cache' },
      userData,
      null,
      deps
    );
    assert.ok(first.rows[0]?.items.length);
    const afterFirst = fetches;
    assert.ok(afterFirst > 0);
    const second = await serveBecauseYouWatched(
      { uuid, profile: 'cache' },
      userData,
      null,
      deps
    );
    assert.equal(fetches, afterFirst);
    assert.deepEqual(
      second.rows[0]?.items.map((i) => i.name),
      first.rows[0]?.items.map((i) => i.name)
    );
    const recs = await LocalCacheRepository.getMetadata(
      tmdbRecsCacheKey('movie', 550, 'recommendations')
    );
    assert.ok(recs);
  });

  it('hides the collection when a profile has no history', async () => {
    const empty = await serveBecauseYouWatched(
      { uuid, profile: 'empty' },
      userData,
      null,
      {
        fetchList: async () => {
          throw new Error('TMDB should not be called');
        },
      }
    );
    assert.deepEqual(empty.rows, []);
  });

  it('drops a newly watched title from a stale cached row', () => {
    const rows = dropWatchedRows(
      [
        {
          id: 'for-you',
          kind: 'for-you',
          items: [
            {
              id: 'tmdb:101',
              type: 'movie',
              name: 'Arrival',
              tmdbId: 101,
              mediaType: 'movie',
            } as BecauseYouWatchedItem,
            {
              id: 'tmdb:102',
              type: 'movie',
              name: 'Blade Runner 2049',
              tmdbId: 102,
              mediaType: 'movie',
            } as BecauseYouWatchedItem,
          ],
        },
      ],
      watchedSetOf([
        watched({
          kind: 'movie',
          baseId: 'tmdb:101',
          title: 'Arrival',
          tmdbId: 101,
        }),
      ])
    );
    assert.deepEqual(
      rows[0]?.items.map((i) => i.name),
      ['Blade Runner 2049']
    );
  });

  it('weights completed titles above in-progress ones of the same recency', () => {
    const history = [
      watched({
        kind: 'movie',
        baseId: 'tmdb:1',
        title: 'Done',
        tmdbId: 1,
        played: true,
        sortAt: 2,
      }),
      watched({
        kind: 'movie',
        baseId: 'tmdb:2',
        title: 'Going',
        tmdbId: 2,
        played: false,
        sortAt: 1,
      }),
    ];
    const seeds = weighSeeds(history);
    assert.ok((seeds[0]?.weight ?? 0) > (seeds[1]?.weight ?? 0));
    assert.equal(historyFingerprint(history).length, 64);
  });
});
