import { describe, expect, it } from 'vitest';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import {
  hideBigScreenHomeRecommendations,
  homeCatalogRows,
  isCollectionHomeRow,
  phoneHomeCatalogs,
} from '../phone-home';

const view = (
  id: string,
  name: string,
  collectionType?: BaseItemDto['CollectionType'],
  path?: string
): BaseItemDto => ({
  Id: id,
  Name: name,
  CollectionType: collectionType,
  Path: path,
});

describe('phone Home collection rows', () => {
  const catalogs = [
    view(
      'lumiere-m',
      'David - LumiereDB Popular',
      'movies',
      '/aiostreams/Films/31de3b0.lumiere.popular'
    ),
    view(
      'latest-m',
      'David - Latest Movies',
      'movies',
      '/aiostreams/Films/31de3b0.mdblist.88306'
    ),
    view(
      'latest-s',
      'David - Latest Shows',
      'tvshows',
      '/aiostreams/Shows/31de3b0.mdblist.91048'
    ),
  ];
  const collections = [
    view(
      'streaming',
      'Streaming Services',
      'boxsets',
      '/aiostreams/collection/31de3b0.aiom.collection.collection-streaming-services'
    ),
    view(
      'genres',
      'Genres',
      undefined,
      '/aiostreams/collection/31de3b0.aiom.collection.collection-genres'
    ),
  ];

  it('treats boxsets and collection paths as collection rows', () => {
    expect(isCollectionHomeRow(collections[0]!)).toBe(true);
    expect(isCollectionHomeRow(collections[1]!)).toBe(true);
    expect(isCollectionHomeRow(catalogs[0]!)).toBe(false);
    expect(isCollectionHomeRow(catalogs[2]!)).toBe(false);
  });

  it('keeps ordinary phone shelves in saved order without changing Discover', () => {
    const home = [...catalogs, ...collections];
    expect(phoneHomeCatalogs(home)).toEqual(catalogs);
    expect(home).toEqual([...catalogs, ...collections]);
    expect(phoneHomeCatalogs(collections)).toEqual([]);
  });

  it('keeps collection rows on big-screen Home and hides regular catalogs', () => {
    const home = [...catalogs, ...collections];
    expect(homeCatalogRows(home).map((row) => row.Id)).toEqual([
      'streaming',
      'genres',
    ]);
    expect(hideBigScreenHomeRecommendations(false)).toBe(true);
    expect(hideBigScreenHomeRecommendations(true)).toBe(false);
  });

  it('keeps the normal Home when the account has no collection rows', () => {
    expect(phoneHomeCatalogs(catalogs)).toEqual(catalogs);
  });
});
