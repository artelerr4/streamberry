import { describe, expect, it } from 'vitest';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { RecommendationRow } from '@/lib/jellyfin/queries';
import {
  filterRecommendationItems,
  groupItems,
  recommendationGenres,
  recommendationItems,
  recommendationTileArt,
} from '../based-on-you-data';

const item = (id: string, genres: string[]): BaseItemDto => ({
  Id: id,
  Name: id,
  Genres: genres,
  ImageTags: { Primary: 'poster' },
});

const rows: RecommendationRow[] = [
  {
    Id: 'for-you',
    Kind: 'for-you',
    SeedTitle: null,
    Name: 'Recommended for you',
    Items: [item('dune', ['Science Fiction']), item('barbie', ['Comedy'])],
  },
  {
    Id: 'because-dune',
    Kind: 'because',
    SeedTitle: 'Dune',
    Name: 'Because you watched Dune',
    Items: [item('dune', ['Science Fiction']), item('arrival', ['Drama'])],
  },
];

describe('Based on You recommendations', () => {
  it('unions recommendation groups without repeating a title', () => {
    expect(recommendationItems(rows).map((entry) => entry.Id)).toEqual([
      'dune',
      'barbie',
      'arrival',
    ]);
  });

  it('keeps each recommendation group reachable and filters by genre', () => {
    expect(groupItems(rows, 'because-dune').map((entry) => entry.Id)).toEqual([
      'dune',
      'arrival',
    ]);
    expect(recommendationGenres(recommendationItems(rows))).toEqual([
      'Comedy',
      'Drama',
      'Science Fiction',
    ]);
    expect(
      filterRecommendationItems(recommendationItems(rows), 'Drama').map(
        (entry) => entry.Id
      )
    ).toEqual(['arrival']);
  });

  it('gives each Based on You tile its own artwork when another title is free', () => {
    const items = recommendationItems(rows);
    const art = recommendationTileArt(items, ['Science Fiction', 'Drama']);
    expect(art.all?.Id).toBe('dune');
    expect(art.genres['Science Fiction']?.Id).not.toBe(art.all?.Id);
    expect(art.genres.Drama?.Id).toBe('arrival');
    expect(
      new Set([
        art.all?.Id,
        art.genres['Science Fiction']?.Id,
        art.genres.Drama?.Id,
      ]).size
    ).toBe(3);
  });
});
