import { describe, expect, it } from 'vitest';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { RecommendationRow } from '@/lib/jellyfin/queries';
import {
  appendUniqueItems,
  shouldContinueGenrePages,
  filterRecommendationItems,
  groupItems,
  primaryGenre,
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
    Items: [
      item('dune', ['Science Fiction']),
      item('barbie', ['Comedy']),
      item('heat', ['Crime', 'Drama']),
      item('sicario', ['Crime', 'Thriller']),
      item('zodiac', ['Crime', 'Mystery', 'Drama']),
      item('se7en', ['Crime', 'Drama', 'Mystery']),
    ],
  },
  {
    Id: 'because-dune',
    Kind: 'because',
    SeedTitle: 'Dune',
    Name: 'Because you watched Dune',
    Items: [
      item('dune', ['Science Fiction']),
      item('arrival', ['Drama', 'Science Fiction']),
      item('blade', ['Science Fiction', 'Thriller']),
      item('matrix', ['Science Fiction', 'Action']),
      item('inception', ['Science Fiction', 'Adventure']),
    ],
  },
];

describe('Based on You recommendations', () => {
  it('unions recommendation groups without repeating a title', () => {
    expect(recommendationItems(rows).map((entry) => entry.Id)).toEqual([
      'dune',
      'barbie',
      'heat',
      'sicario',
      'zodiac',
      'se7en',
      'arrival',
      'blade',
      'matrix',
      'inception',
    ]);
  });

  it('assigns one primary genre and hides sparse genres', () => {
    expect(primaryGenre(['Drama', 'Crime', 'Mystery'])).toBe('Crime');
    expect(primaryGenre(['Science Fiction', 'Adventure'])).toBe(
      'Sci-Fi & Fantasy'
    );
    expect(primaryGenre(['Action & Adventure', 'Drama'])).toBe(
      'Action & Adventure'
    );
    expect(recommendationGenres(recommendationItems(rows))).toEqual([
      'Crime',
      'Sci-Fi & Fantasy',
    ]);
    expect(
      filterRecommendationItems(recommendationItems(rows), 'Crime').map(
        (entry) => entry.Id
      )
    ).toEqual(['heat', 'sicario', 'zodiac', 'se7en']);
    expect(
      filterRecommendationItems(recommendationItems(rows), 'Drama').map(
        (entry) => entry.Id
      )
    ).toEqual([]);
  });

  it('keeps each recommendation group reachable', () => {
    expect(groupItems(rows, 'because-dune').map((entry) => entry.Id)).toEqual([
      'dune',
      'arrival',
      'blade',
      'matrix',
      'inception',
    ]);
  });

  it('gives each Based on You tile its own artwork when another title is free', () => {
    const items = recommendationItems(rows);
    const art = recommendationTileArt(items, ['Sci-Fi & Fantasy', 'Crime']);
    expect(art.all?.Id).toBe('dune');
    expect(art.genres['Sci-Fi & Fantasy']?.Id).not.toBe(art.all?.Id);
    expect(art.genres.Crime?.Id).toBe('heat');
    expect(
      new Set([
        art.all?.Id,
        art.genres['Sci-Fi & Fantasy']?.Id,
        art.genres.Crime?.Id,
      ]).size
    ).toBe(3);
  });

  it('appends a later page without repeating a title', () => {
    const first = [item('a', ['Crime']), item('b', ['Crime'])];
    expect(
      appendUniqueItems(first, [
        item('b', ['Crime']),
        item('c', ['Crime']),
      ]).map((entry) => entry.Id)
    ).toEqual(['a', 'b', 'c']);
  });

  it('keeps loading after an empty page that still has a cursor', () => {
    expect(shouldContinueGenrePages(0, 'd:2:1:0:0', false)).toBe(true);
    expect(shouldContinueGenrePages(0, null, false)).toBe(false);
    expect(shouldContinueGenrePages(3, 'p:18', false)).toBe(false);
  });
});
