import { describe, expect, it } from 'vitest';
import {
  advanceDeck,
  assignGenreArt,
  deckItems,
  deckQuery,
  interleaveDeck,
  orderGenreNames,
  uniqueItems,
} from '../phone-filter';
import type { BaseItemDto } from '@/lib/jellyfin/types';

const item = (
  id: string,
  genres: string[],
  type: BaseItemDto['Type'] = 'Movie',
  art = true
): BaseItemDto => ({
  Id: id,
  Name: id,
  Type: type,
  Genres: genres,
  ImageTags: art ? { Primary: 'poster' } : undefined,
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

  it('interleaves movies and series in a genre deck', () => {
    const movies = Array.from({ length: 10 }, (_, i) =>
      item(`m${i}`, ['Action'])
    );
    const series = [
      item('s0', ['Action'], 'Series'),
      item('s1', ['Action'], 'Series'),
    ];
    expect(
      interleaveDeck(movies, series, {
        id: 'genre:Action',
        label: 'Action',
        genre: 'Action',
      }).map((entry) => entry.Id)
    ).toEqual(['m0', 's0', 'm1', 's1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
  });

  it('drops repeated ids when catalog pages overlap', () => {
    expect(
      uniqueItems([
        item('a', ['Drama']),
        item('a', ['Drama']),
        item('b', []),
      ]).map((entry) => entry.Id)
    ).toEqual(['a', 'b']);
  });

  it('skips artless titles when assigning genre covers', () => {
    const art = assignGenreArt(
      ['Comedy'],
      [item('blank', ['Comedy'], 'Movie', false), item('cover', ['Comedy'])]
    );
    expect(art.Comedy?.Id).toBe('cover');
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
