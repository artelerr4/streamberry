import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../index.js';
import type { TMDBTitle } from '../metadata/tmdb.js';
import type { UserData } from '../db/schemas.js';
import {
  decodeGenreCursor,
  encodeGenreCursor,
  genreCountsOf,
  serveBasedOnYouGenre,
} from './based-on-you-genre.js';
import {
  rankCandidates,
  watchedSetOf,
  type BecauseYouWatchedItem,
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
