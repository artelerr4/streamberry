import { describe, expect, it } from 'vitest';
import {
  catalogOrder,
  isUnreleased,
  keepRowItems,
  pickMovieRows,
  pickSeriesRow,
  substantiallySame,
  usableCatalog,
} from '../phone-rows';
import type { BaseItemDto } from '@/lib/jellyfin/types';

const view = (
  id: string,
  name: string,
  collectionType: BaseItemDto['CollectionType'] = 'movies'
): BaseItemDto => ({
  Id: id,
  Name: name,
  CollectionType: collectionType,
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
    expect(pickMovieRows(views)).toEqual([
      { id: 'trending', viewId: 'trend' },
      { id: 'recent', viewId: 'recent' },
      { id: 'top', viewId: 'top' },
      { id: 'upcoming', viewId: 'soon' },
    ]);
    expect(pickSeriesRow(views)).toEqual({ id: 'series', viewId: 'shows' });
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

  it('treats two rows as duplicates when most titles repeat', () => {
    expect(substantiallySame(['a', 'b', 'c'], ['a', 'b', 'd'])).toBe(true);
    expect(substantiallySame(['a', 'b', 'c'], ['d', 'e', 'f'])).toBe(false);
  });
});
