import { describe, expect, it } from 'vitest';
import {
  advanceDeck,
  assignGenreArt,
  deckItems,
  deckQuery,
  orderGenreNames,
} from '../phone-filter';
import type { BaseItemDto } from '@/lib/jellyfin/types';

const item = (
  id: string,
  genres: string[],
  type: BaseItemDto['Type'] = 'Movie'
): BaseItemDto => ({
  Id: id,
  Name: id,
  Type: type,
  Genres: genres,
});

describe('phone Discover deck filtering', () => {
  const catalog = [
    item('digger', ['Comedy']),
    item('dune', ['Science Fiction']),
    item('spider', ['Animation', 'Action']),
    item('shrek', ['Animation', 'Comedy']),
    item('show', ['Animation'], 'Series'),
  ];

  it('keeps the default set on All and filters Movies, Series, and genre', () => {
    expect(
      deckItems(catalog, { id: 'all', label: 'All' }).map((i) => i.Id)
    ).toEqual(['digger', 'dune', 'spider', 'shrek', 'show']);
    expect(
      deckItems(catalog, { id: 'movies', label: 'Movies' }).every(
        (i) => i.Type === 'Movie'
      )
    ).toBe(true);
    expect(
      deckItems(catalog, {
        id: 'genre:Animation',
        label: 'Animation',
        genre: 'Animation',
      }).map((i) => i.Id)
    ).toEqual(['spider', 'shrek', 'show']);
    expect(deckQuery({ id: 'all', label: 'All' })).toEqual({
      parent: 'movies',
      types: 'Movie',
      genre: undefined,
    });
    expect(
      deckQuery({
        id: 'genre:Animation',
        label: 'Animation',
        genre: 'Animation',
      })
    ).toEqual({ parent: 'movies', types: 'Movie', genre: 'Animation' });
    expect(deckQuery({ id: 'series', label: 'Series' })).toEqual({
      parent: 'series',
      types: 'Series',
    });
  });

  it('puts mainstream genres first and keeps obscure catalog genres', () => {
    expect(
      orderGenreNames(['Short', 'Animation', 'Sporting Event', 'Drama'])
    ).toEqual([
      'Action',
      'Comedy',
      'Drama',
      'Horror',
      'Science Fiction',
      'Romance',
      'Animation',
      'Documentary',
      'Thriller',
      'Adventure',
      'Short',
      'Sporting Event',
    ]);
  });

  it('gives each genre unused matching art and leaves a miss empty', () => {
    const art = assignGenreArt(['Comedy', 'Animation', 'Short'], catalog);
    expect(art.Comedy?.Id).toBe('digger');
    expect(art.Animation?.Id).toBe('spider');
    expect(art.Short).toBeUndefined();
    expect(art.Comedy?.Id).not.toBe(art.Animation?.Id);
  });
});

describe('phone Discover consecutive swipes', () => {
  it('advances through rapid swipes and wraps from 10 back to 1', () => {
    expect(advanceDeck(2, 1, 10)).toBe(3);
    expect(advanceDeck(3, 1, 10, 4)).toBe(7);
    expect(advanceDeck(9, 1, 10)).toBe(0);
    expect(advanceDeck(0, -1, 10)).toBe(9);
    expect(advanceDeck(7, -1, 10, 3)).toBe(4);
  });
});
