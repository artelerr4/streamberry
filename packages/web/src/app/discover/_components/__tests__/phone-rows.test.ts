import { describe, expect, it } from 'vitest';
import {
  bareCatalogId,
  catalogKind,
  catalogOrder,
  hideDedupedRow,
  isNicheCatalog,
  isUnreleased,
  keepRowItems,
  MIN_ROW_ITEMS,
  pickGenreSource,
  pickMovieRows,
  pickSeriesRecentRow,
  pickSeriesRow,
  plainCatalogName,
  usableCatalog,
  withoutShown,
} from '../phone-rows';
import {
  catalogSupportsGenre,
  isCatalogGenre,
  orderGenreNames,
} from '../phone-filter';
import type { BaseItemDto } from '@/lib/jellyfin/types';

const view = (
  id: string,
  name: string,
  collectionType: BaseItemDto['CollectionType'] = 'movies',
  path?: string
): BaseItemDto => ({
  Id: id,
  Name: name,
  CollectionType: collectionType,
  Path: path,
});

const untyped = (
  id: string,
  name: string,
  type: string,
  catalogId: string
): BaseItemDto => ({
  Id: id,
  Name: name,
  Path: `/aiostreams/${type}/${catalogId}`,
});

const title = (id: string, premiere: string, year: number): BaseItemDto => ({
  Id: id,
  Name: id,
  PremiereDate: premiere,
  ProductionYear: year,
});

describe('phone Discover row sources', () => {
  const views = [
    view('live', 'Live TV', 'livetv'),
    view('adult', 'Adult Movies'),
    view('trend', 'TMDB Trending'),
    view('recent', 'New Releases'),
    view('top', 'Top Rated'),
    view('soon', 'Upcoming'),
    view('shows', 'Popular Series', 'tvshows'),
    view('boxes', 'Collections', 'boxsets'),
  ];

  it('keeps catalog order when the server ignores SortBy', () => {
    const items = [
      title('a', '2024-01-01', 2024),
      title('b', '2026-01-01', 2026),
    ];
    expect(
      catalogOrder(items, 'CommunityRating').map((item) => item.Id)
    ).toEqual(['a', 'b']);
    expect(catalogOrder(items, 'PremiereDate').map((item) => item.Id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('matches each movie row to a distinct catalog and skips live, adult, and collections', () => {
    expect(usableCatalog(views[0]!)).toBe(false);
    expect(usableCatalog(views[1]!)).toBe(false);
    expect(usableCatalog(view('rated', 'Late Night', 'movies'))).toBe(true);
    expect(
      usableCatalog({
        Id: 'adult-rating',
        Name: 'Late Night',
        CollectionType: 'movies',
        OfficialRating: '18+',
      })
    ).toBe(false);
    expect(pickMovieRows(views)).toEqual([
      { id: 'trending', viewId: 'trend' },
      { id: 'recent', viewId: 'recent' },
      { id: 'top', viewId: 'top' },
      { id: 'upcoming', viewId: 'soon' },
    ]);
    expect(pickSeriesRow(views)).toEqual({ id: 'series', viewId: 'shows' });
    expect(pickSeriesRecentRow(views)).toBeUndefined();
  });

  it('picks Latest Shows for New Release Series without changing Popular Series', () => {
    const withLatest = [...views, view('latest-s', 'Latest Shows', 'tvshows')];
    expect(pickSeriesRecentRow(withLatest)).toEqual({
      id: 'series-recent',
      viewId: 'latest-s',
    });
    expect(pickSeriesRow(withLatest)).toEqual({
      id: 'series',
      viewId: 'shows',
    });
    expect(pickMovieRows(withLatest)).toEqual(pickMovieRows(views));
  });

  it('hides rows with no fitting catalog and labels a lone catalog with its real name', () => {
    expect(pickMovieRows([view('only', 'Popular Movies')])).toEqual([
      { id: 'trending', viewId: 'only' },
    ]);
    expect(pickMovieRows([view('lib', 'Movies')])).toEqual([
      {
        id: 'trending',
        viewId: 'lib',
        catalogName: 'Movies',
      },
    ]);
  });

  it('keeps Coming Soon to unreleased titles and drops those from New Releases', () => {
    const now = Date.parse('2026-12-28T00:00:00Z');
    const items = [
      title('old', '2024-06-01', 2024),
      title('soon', '2027-03-01', 2027),
    ];
    expect(isUnreleased(items[1]!, now)).toBe(true);
    expect(keepRowItems('upcoming', items, now).map((item) => item.Id)).toEqual(
      ['soon']
    );
    expect(keepRowItems('recent', items, now).map((item) => item.Id)).toEqual([
      'old',
    ]);
  });

  it('drops titles already shown above and keeps the later row when enough remain', () => {
    const later = [
      title('a', '2024-01-01', 2024),
      title('b', '2024-01-02', 2024),
      title('c', '2024-01-03', 2024),
      title('d', '2024-01-04', 2024),
      title('e', '2024-01-05', 2024),
    ];
    const kept = withoutShown(later, ['a', 'b']);
    expect(kept.map((item) => item.Id)).toEqual(['c', 'd', 'e']);
    expect(kept.length >= MIN_ROW_ITEMS).toBe(true);
    expect(withoutShown(later, ['a', 'b', 'c']).length < MIN_ROW_ITEMS).toBe(
      true
    );
  });

  it('hides a short row only after dedupe removed titles', () => {
    expect(hideDedupedRow(2, false)).toBe(false);
    expect(hideDedupedRow(2, true)).toBe(true);
    expect(hideDedupedRow(0, false)).toBe(true);
    expect(hideDedupedRow(3, true)).toBe(false);
  });
});

describe('phone Discover untyped AIOMetadata catalogs', () => {
  const live = [
    untyped(
      'col',
      'Studio - Discover',
      'collection',
      'aiom.collection.discover'
    ),
    untyped('pop-m', 'Studio - TMDB Popular', 'Films', 'tmdb.top_movie'),
    untyped('pop-s', 'Studio - TMDB Popular', 'Shows', 'tmdb.top_series'),
    untyped('tr-m', 'Studio - TMDB Trending', 'Films', 'tmdb.trending_movie'),
    untyped('tr-s', 'Studio - TMDB Trending', 'Shows', 'tmdb.trending_series'),
    untyped(
      'top-m',
      'Studio - TMDB Top Rated',
      'Films',
      'tmdb.top_rated_movie'
    ),
    untyped(
      'top-s',
      'Studio - TMDB Top Rated',
      'Shows',
      'tmdb.top_rated_series'
    ),
    untyped('year', 'Studio - TMDB By Year', 'Films', 'tmdb.year_movie'),
    untyped(
      'lang',
      'Studio - TMDB By Language',
      'Films',
      'tmdb.language_movie'
    ),
    untyped(
      'nfx',
      'Studio - Netflix Top 10',
      'Films',
      'flixpatrol.netflix.us.movie'
    ),
    untyped('latest', 'Studio - Latest Movies', 'Films', 'mdblist.1'),
    untyped('latest-s', 'Studio - Latest Shows', 'Shows', 'mdblist.91048'),
    untyped('docs', 'Studio - Top Documentary Shows', 'Shows', 'mdblist.2'),
    untyped('hist', 'Studio - Recent History Releases', 'Shows', 'mdblist.3'),
    untyped(
      'new-sf',
      'Studio - New Movies',
      'Films',
      'tmdb.discover.science_fiction_new_movies'
    ),
    untyped(
      'new-m',
      'Studio - New Movies',
      'Films',
      'tmdb.discover.new_movies_new_movies'
    ),
    untyped(
      'niche-pop',
      'Studio - Popular Movies',
      'Films',
      'tmdb.discover.action_popular_movies'
    ),
    untyped(
      'all',
      'Studio - Crunchyroll Top 10',
      'all',
      'flixpatrol.crunchyroll.us.all'
    ),
  ];
  const prefixed = live.map((entry) => ({
    ...entry,
    Path: entry.Path?.replace(
      /\/aiostreams\/([^/]+)\//,
      '/aiostreams/$1/31de3b0.'
    ),
  }));

  it('reads Films and Shows from Path when CollectionType is absent', () => {
    expect(catalogKind(live[1]!)).toBe('movies');
    expect(catalogKind(live[2]!)).toBe('tvshows');
    expect(catalogKind(live[0]!)).toBe('other');
    expect(usableCatalog(live[0]!)).toBe(false);
  });

  it('picks general catalogs by id and ignores niche, service, and per-genre lists', () => {
    const byId = (id: string) => live.find((entry) => entry.Id === id)!;
    expect(isNicheCatalog(byId('nfx'))).toBe(true);
    expect(isNicheCatalog(byId('new-sf'))).toBe(true);
    expect(isNicheCatalog(byId('niche-pop'))).toBe(true);
    expect(isNicheCatalog(byId('latest-s'))).toBe(false);
    expect(pickMovieRows(live)).toEqual([
      { id: 'trending', viewId: 'tr-m' },
      { id: 'recent', viewId: 'latest' },
      { id: 'top', viewId: 'top-m' },
    ]);
    expect(pickSeriesRow(live)).toEqual({ id: 'series', viewId: 'pop-s' });
    expect(pickSeriesRecentRow(live)).toEqual({
      id: 'series-recent',
      viewId: 'latest-s',
    });
    expect(pickGenreSource(live, 'movies')?.Id).toBe('pop-m');
    expect(pickGenreSource(live, 'tvshows')?.Id).toBe('pop-s');
  });

  it('does not treat a Shows catalog as a movie row', () => {
    expect(pickMovieRows(live).some((row) => row.viewId === 'pop-s')).toBe(
      false
    );
    expect(pickMovieRows(live).some((row) => row.viewId === 'docs')).toBe(
      false
    );
  });

  it('strips a catalog prefix when a fallback name is shown', () => {
    expect(plainCatalogName('Studio - Library Picks')).toBe('Library Picks');
  });

  it('accepts addon instance prefixes on real view paths', () => {
    expect(bareCatalogId('31de3b0.tmdb.trending_movie')).toBe(
      'tmdb.trending_movie'
    );
    expect(bareCatalogId('tmdb.trending_movie')).toBe('tmdb.trending_movie');
    expect(isNicheCatalog(prefixed.find((entry) => entry.Id === 'nfx')!)).toBe(
      true
    );
    expect(pickMovieRows(prefixed)).toEqual([
      { id: 'trending', viewId: 'tr-m' },
      { id: 'recent', viewId: 'latest' },
      { id: 'top', viewId: 'top-m' },
    ]);
    expect(pickSeriesRow(prefixed)).toEqual({ id: 'series', viewId: 'pop-s' });
    expect(pickSeriesRecentRow(prefixed)).toEqual({
      id: 'series-recent',
      viewId: 'latest-s',
    });
    expect(pickGenreSource(prefixed, 'movies')?.Id).toBe('pop-m');
    expect(pickGenreSource(prefixed, 'tvshows')?.Id).toBe('pop-s');
  });
});

describe('phone Discover mixed catalog fallback', () => {
  it('still fills rows and genre sources when every catalog is mixed', () => {
    const mixed = [
      untyped('trend', 'Trending', 'all', 'tmdb.trending_movie'),
      untyped('latest', 'Latest Movies', 'all', 'mdblist.1'),
      untyped('top', 'Top Rated', 'all', 'tmdb.top_rated_movie'),
      untyped('pop', 'Popular', 'all', 'tmdb.top_movie'),
    ];
    expect(catalogKind(mixed[0]!)).toBe('mixed');
    expect(pickMovieRows(mixed)).toEqual([
      { id: 'trending', viewId: 'trend' },
      { id: 'recent', viewId: 'latest' },
      { id: 'top', viewId: 'top' },
    ]);
    expect(pickGenreSource(mixed, 'movies')?.Id).toBe('pop');
    expect(pickSeriesRow(mixed)?.viewId).toBe('pop');
  });
});

describe('phone Discover genre options', () => {
  it('rejects windows, years, and languages as genres', () => {
    expect(isCatalogGenre('Day')).toBe(false);
    expect(isCatalogGenre('Week')).toBe(false);
    expect(isCatalogGenre('2024')).toBe(false);
    expect(isCatalogGenre('English')).toBe(false);
    expect(isCatalogGenre('Action')).toBe(true);
    expect(orderGenreNames(['Day', 'Week', '2024', 'English', 'Noir'])).toEqual(
      [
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
        'Noir',
      ]
    );
  });

  it('knows when a catalog cannot filter by the selected chip', () => {
    expect(catalogSupportsGenre(['Day', 'Week'], 'Action')).toBe(false);
    expect(catalogSupportsGenre(['None', 'Action', 'Comedy'], 'Action')).toBe(
      true
    );
    expect(catalogSupportsGenre(['Day', 'Week'], 'Action & Adventure')).toBe(
      false
    );
    expect(
      catalogSupportsGenre(
        ['Action & Adventure', 'Drama'],
        'Action & Adventure'
      )
    ).toBe(true);
  });
});
