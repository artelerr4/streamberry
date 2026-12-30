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
import type { TMDBTitle } from '../metadata/tmdb.js';
import type { UserData } from '../db/schemas.js';
import { setLocalCacheDirForTests } from '../local-cache/index.js';
import {
  cachedBasedOnYouGenreCounts,
  decodeGenreCursor,
  encodeGenreCursor,
  genreCountsOf,
  serveBasedOnYouGenre,
} from './based-on-you-genre.js';
import {
  loadHistory,
  rankCandidates,
  watchedSetOf,
  type BecauseYouWatchedItem,
  type WatchedTitle,
  type WeightedSeed,
} from './because-you-watched.js';

function title(
  tmdbId: number,
  name: string,
  genreIds: number[],
  extra: Partial<TMDBTitle> = {}
): TMDBTitle {
  return {
    tmdbId,
    mediaType: extra.mediaType ?? 'movie',
    title: name,
    genreIds,
    popularity: extra.popularity ?? 10,
    voteCount: extra.voteCount ?? 40,
    date: extra.date ?? '2020-01-01',
  };
}

const userData = {} as UserData;
const scope = { uuid: 'u', profile: 'p' };

const open = async (titles: TMDBTitle[]): Promise<BecauseYouWatchedItem[]> =>
  titles.map((entry) => ({
    id: `tmdb:${entry.tmdbId}`,
    type: entry.mediaType === 'movie' ? 'movie' : 'series',
    name: entry.title,
    tmdbId: entry.tmdbId,
    mediaType: entry.mediaType,
  })) as BecauseYouWatchedItem[];

const watchedHistory = async () => [
  {
    key: 'movie|tmdb:22',
    kind: 'movie' as const,
    mediaType: 'movie',
    baseId: 'tmdb:22',
    title: 'Watched',
    tmdbId: 22,
    played: true,
    sortAt: 1,
  },
];

describe('Based on You genres', () => {
  it('counts each title once under its primary genre and hides sparse genres', () => {
    const pool = [
      title(1, 'Heat', [80, 18]),
      title(2, 'Sicario', [80, 53]),
      title(3, 'Zodiac', [80, 9648, 18]),
      title(4, 'Se7en', [80, 18, 9648]),
      title(5, 'Arrival', [18, 878]),
    ];
    const counts = genreCountsOf(pool, watchedSetOf([]));
    assert.deepEqual(
      counts.map((entry) => entry.Name),
      ['Crime']
    );
    assert.equal(counts[0]?.Count, 4);
  });

  it('ranks the genre pool by seed frequency and recency', () => {
    const seeds: WeightedSeed[] = [
      {
        key: 'a',
        kind: 'movie',
        mediaType: 'movie',
        baseId: 'tmdb:1',
        title: 'A',
        played: true,
        sortAt: 2,
        tmdbId: 1,
        recency: 1,
        weight: 1.25,
      },
      {
        key: 'b',
        kind: 'movie',
        mediaType: 'movie',
        baseId: 'tmdb:2',
        title: 'B',
        played: true,
        sortAt: 1,
        tmdbId: 2,
        recency: 0.5,
        weight: 0.625,
      },
    ];
    const shared = title(10, 'Shared', [80], { popularity: 1 });
    const onlyRecent = title(11, 'Recent', [80], { popularity: 100 });
    const ranked = rankCandidates(
      seeds,
      new Map([
        ['a', [onlyRecent, shared]],
        ['b', [shared]],
      ]),
      watchedSetOf([]),
      10
    );
    assert.equal(ranked[0]?.title, 'Shared');
  });

  it('pages personalized titles, then continues with discover without duplicates', async () => {
    const pool = Array.from({ length: 5 }, (_, i) =>
      title(i + 1, `Crime ${i + 1}`, [80, 18])
    );
    const discover = [
      title(3, 'Crime 3', [80]),
      title(20, 'Discover A', [80, 18]),
      title(21, 'Discover B', [80]),
      title(22, 'Watched', [80]),
      title(23, 'Too few votes', [80], { voteCount: 2 }),
      title(24, 'Unreleased', [80], { date: '2099-01-01' }),
      title(25, 'Mostly drama', [18]),
    ];
    const pages: number[] = [];
    const deps = {
      history: watchedHistory,
      pool: async () => pool,
      discover: async (
        mediaType: 'movie' | 'tv',
        _ids: number[],
        page: number
      ) => {
        pages.push(page);
        return mediaType === 'movie' && page === 1 ? discover : [];
      },
      open,
      now: () => new Date('2026-12-29T00:00:00Z'),
    };

    const first = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      undefined,
      3,
      deps
    );
    assert.deepEqual(
      first.Items.map((item) => item.name),
      ['Crime 1', 'Crime 2', 'Crime 3']
    );
    assert.equal(first.NextCursor, 'p:3');

    const second = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      first.NextCursor ?? undefined,
      3,
      deps
    );
    assert.deepEqual(
      second.Items.map((item) => item.name),
      ['Crime 4', 'Crime 5', 'Discover A']
    );
    assert.ok(second.NextCursor?.startsWith('d:'));

    const third = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      second.NextCursor ?? undefined,
      3,
      deps
    );
    assert.deepEqual(
      third.Items.map((item) => item.name),
      ['Discover B']
    );
    assert.equal(third.NextCursor, null);
    assert.ok(pages.every((page) => page === 1));
  });

  it('fills a page when some previews fail and resumes discover from the cursor', async () => {
    const pool = [
      title(1, 'Crime 1', [80]),
      title(2, 'Crime 2', [80]),
      title(3, 'Crime 3', [80]),
    ];
    const discoverPage = [
      title(30, 'Later A', [80]),
      title(31, 'Later B', [80]),
    ];
    const asked: string[] = [];
    const first = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      undefined,
      2,
      {
        history: async () => [],
        pool: async () => pool,
        discover: async () => [],
        open: async (titles) =>
          open(titles.filter((entry) => entry.title !== 'Crime 1')),
      }
    );
    assert.deepEqual(
      first.Items.map((item) => item.name),
      ['Crime 2', 'Crime 3']
    );

    const resumed = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      encodeGenreCursor({
        kind: 'discover',
        moviePage: 2,
        tvPage: 1,
        movieAt: 0,
        tvAt: 0,
      }),
      2,
      {
        history: async () => [],
        pool: async () => pool,
        discover: async (mediaType, _ids, page) => {
          asked.push(`${mediaType}:${page}`);
          return mediaType === 'movie' && page === 2 ? discoverPage : [];
        },
        open,
        now: () => new Date('2026-12-29T00:00:00Z'),
      }
    );
    assert.deepEqual(
      resumed.Items.map((item) => item.name),
      ['Later A', 'Later B']
    );
    assert.ok(asked.includes('movie:2'));
    assert.ok(!asked.includes('movie:1'));
    assert.equal(decodeGenreCursor('d:2:1:0:0').kind, 'discover');
  });
});

describe('Based on You genres from IMDb history', { concurrency: 1 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'based-on-you-genre-'));
  const dbPath = path.join(dir, 'db.sqlite');
  const uuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const userData = { uuid } as UserData;

  const crime = (tmdbId: number, name: string): TMDBTitle =>
    title(tmdbId, name, [80, 18]);

  async function watchImdb(
    profile: string,
    imdbId: string,
    name: string,
    lastPlayedAt: number
  ): Promise<void> {
    await WatchStateRepository.upsert(
      { uuid, profile },
      {
        itemKey: `m|${imdbId}`,
        kind: 'movie',
        mediaType: 'movie',
        baseId: imdbId,
      },
      {
        played: true,
        positionMs: 0,
        durationMs: 100_000,
        lastPlayedAt,
        snapshot: { name },
      }
    );
  }

  const resolveTmdb = async (entry: WatchedTitle) => {
    const ids: Record<string, number> = {
      tt0111161: 278,
      tt0068646: 238,
    };
    return ids[entry.baseId];
  };

  before(async () => {
    setLocalCacheDirForTests(dir);
    await initDb(`sqlite://${dbPath}`);
    await initialiseConfig();
    await getDb().exec(
      sql`INSERT INTO users (uuid, password_hash, config, config_salt)
          VALUES (${uuid}, ${'hash'}, ${'{}'}, ${'salt'})`
    );
  });

  after(async () => {
    setLocalCacheDirForTests(undefined);
    await closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('builds genre counts from loadHistory IMDb ids without injecting pool or history', async () => {
    await watchImdb('imdb', 'tt0111161', 'The Shawshank Redemption', 200);
    await watchImdb('imdb', 'tt0068646', 'The Godfather', 100);

    const history = await loadHistory({ uuid, profile: 'imdb' });
    assert.equal(history.length, 2);
    assert.equal(history[0]?.baseId, 'tt0111161');
    assert.equal(history[0]?.tmdbId, undefined);

    const lists: Record<number, TMDBTitle[]> = {
      278: [
        crime(278, 'The Shawshank Redemption'),
        crime(1, 'Crime 1'),
        crime(2, 'Crime 2'),
        crime(3, 'Crime 3'),
        crime(4, 'Crime 4'),
      ],
      238: [
        crime(238, 'The Godfather'),
        crime(2, 'Crime 2'),
        crime(5, 'Crime 5'),
        crime(6, 'Crime 6'),
      ],
    };
    const deps = {
      resolveTmdb,
      fetchRecommendations: async (
        _mediaType: 'movie' | 'tv',
        tmdbId: number
      ) => lists[tmdbId] ?? [],
    };

    const first = await cachedBasedOnYouGenreCounts(
      { uuid, profile: 'imdb' },
      userData,
      deps
    );
    assert.equal(first.pending, true);
    assert.equal(first.counts, null);

    let ready = first;
    for (let i = 0; i < 50 && ready.pending; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      ready = await cachedBasedOnYouGenreCounts(
        { uuid, profile: 'imdb' },
        userData,
        deps
      );
    }
    assert.equal(ready.pending, false);
    assert.deepEqual(
      ready.counts?.map((entry) => entry.Name),
      ['Crime']
    );
    assert.ok((ready.counts?.[0]?.Count ?? 0) >= 4);

    const page = await serveBasedOnYouGenre(
      { uuid, profile: 'imdb' },
      userData,
      null,
      'Crime',
      undefined,
      6,
      {
        ...deps,
        discover: async () => [],
        open,
        now: () => new Date('2026-12-29T00:00:00Z'),
      }
    );
    const names = page.Items.map((item) => item.name);
    assert.ok(names.includes('Crime 1'));
    assert.equal(names.includes('The Shawshank Redemption'), false);
    assert.equal(names.includes('The Godfather'), false);
  });

  it('keeps the pool when one seed fails and discovers when the pool is missing', async () => {
    await watchImdb('fail', 'tt0111161', 'The Shawshank Redemption', 200);
    await watchImdb('fail', 'tt0068646', 'The Godfather', 100);

    const deps = {
      resolveTmdb,
      fetchRecommendations: async (
        _mediaType: 'movie' | 'tv',
        tmdbId: number
      ) => {
        if (tmdbId === 238) throw new Error('seed failed');
        return [
          crime(1, 'Crime 1'),
          crime(2, 'Crime 2'),
          crime(3, 'Crime 3'),
          crime(4, 'Crime 4'),
        ];
      },
    };

    let ready = await cachedBasedOnYouGenreCounts(
      { uuid, profile: 'fail' },
      userData,
      deps
    );
    for (let i = 0; i < 50 && ready.pending; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      ready = await cachedBasedOnYouGenreCounts(
        { uuid, profile: 'fail' },
        userData,
        deps
      );
    }
    assert.equal(ready.pending, false);
    assert.equal(ready.counts?.[0]?.Name, 'Crime');

    await watchImdb('missing', 'tt0111161', 'The Shawshank Redemption', 200);
    const fallback = await serveBasedOnYouGenre(
      { uuid, profile: 'missing' },
      userData,
      null,
      'Crime',
      undefined,
      2,
      {
        resolveTmdb,
        fetchRecommendations: async () => {
          throw new Error('genre pool unavailable');
        },
        discover: async (mediaType) =>
          mediaType === 'movie'
            ? [crime(20, 'Discover A'), crime(21, 'Discover B')]
            : [],
        open,
        now: () => new Date('2026-12-29T00:00:00Z'),
      }
    );
    assert.deepEqual(
      fallback.Items.map((item) => item.name),
      ['Discover A', 'Discover B']
    );
  });
});
