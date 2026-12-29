import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../index.js';
import type { TMDBTitle } from '../metadata/tmdb.js';
import type { UserData } from '../db/schemas.js';
import { genreCountsOf, serveBasedOnYouGenre } from './based-on-you-genre.js';
import {
  watchedSetOf,
  type BecauseYouWatchedItem,
} from './because-you-watched.js';

function title(
  tmdbId: number,
  name: string,
  genreIds: number[],
  mediaType: 'movie' | 'tv' = 'movie'
): TMDBTitle {
  return {
    tmdbId,
    mediaType,
    title: name,
    genreIds,
    popularity: 10,
    voteCount: 10,
  };
}

const userData = {} as UserData;
const scope = { uuid: 'u', profile: 'p' };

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

  it('pages personalized titles, then continues with discover without duplicates', async () => {
    const pool = Array.from({ length: 5 }, (_, i) =>
      title(i + 1, `Crime ${i + 1}`, [80, 18])
    );
    const discover = [
      title(3, 'Crime 3', [80]),
      title(20, 'Discover A', [80, 18]),
      title(21, 'Discover B', [80]),
      title(22, 'Watched', [80]),
    ];
    const open = async (
      titles: TMDBTitle[]
    ): Promise<BecauseYouWatchedItem[]> =>
      titles.map((entry) => ({
        id: `tmdb:${entry.tmdbId}`,
        type: entry.mediaType === 'movie' ? 'movie' : 'series',
        name: entry.title,
        tmdbId: entry.tmdbId,
        mediaType: entry.mediaType,
      })) as BecauseYouWatchedItem[];

    const first = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      0,
      3,
      {
        history: async () => [
          {
            key: 'movie|tmdb:22',
            kind: 'movie',
            mediaType: 'movie',
            baseId: 'tmdb:22',
            title: 'Watched',
            tmdbId: 22,
            played: true,
            sortAt: 1,
          },
        ],
        pool: async () => pool,
        discover: async () => discover,
        open,
      }
    );
    assert.deepEqual(
      first.Items.map((item) => item.name),
      ['Crime 1', 'Crime 2', 'Crime 3']
    );
    assert.equal(first.NextIndex, 3);

    const second = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      3,
      3,
      {
        history: async () => [
          {
            key: 'movie|tmdb:22',
            kind: 'movie',
            mediaType: 'movie',
            baseId: 'tmdb:22',
            title: 'Watched',
            tmdbId: 22,
            played: true,
            sortAt: 1,
          },
        ],
        pool: async () => pool,
        discover: async (mediaType) => (mediaType === 'movie' ? discover : []),
        open,
      }
    );
    assert.deepEqual(
      second.Items.map((item) => item.name),
      ['Crime 4', 'Crime 5']
    );
    assert.equal(second.NextIndex, 5);

    const third = await serveBasedOnYouGenre(
      scope,
      userData,
      null,
      'Crime',
      5,
      3,
      {
        history: async () => [
          {
            key: 'movie|tmdb:22',
            kind: 'movie',
            mediaType: 'movie',
            baseId: 'tmdb:22',
            title: 'Watched',
            tmdbId: 22,
            played: true,
            sortAt: 1,
          },
        ],
        pool: async () => pool,
        discover: async (mediaType) => (mediaType === 'movie' ? discover : []),
        open,
      }
    );
    assert.deepEqual(
      third.Items.map((item) => item.name),
      ['Discover A', 'Discover B']
    );
    assert.equal(third.NextIndex, null);
  });
});
