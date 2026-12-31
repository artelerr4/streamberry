import { describe, expect, it } from 'vitest';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import {
  catalogBrowsePath,
  displayCatalogName,
  isCollectionCatalog,
} from '../catalog-browse';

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

describe('collection catalog browse links', () => {
  const studios = view(
    'studios-id',
    'Studios',
    'boxsets',
    '/aiostreams/collection/31de3b0.aiom.collection.studios'
  );
  const documentaries = view(
    'docs-id',
    'Documentaries',
    undefined,
    '/aiostreams/collection/31de3b0.aiom.collection.documentaries'
  );
  const movies = view(
    'movies-id',
    'Latest Movies',
    'movies',
    '/aiostreams/movie/tmdb.top'
  );

  it('opens each collection on its own Discover grid, not the Discover landing', () => {
    expect(catalogBrowsePath(studios, { phone: true })).toBe(
      '/discover/studios-id?kind=BoxSet&grid=1'
    );
    expect(catalogBrowsePath(documentaries, { phone: true })).toBe(
      '/discover/docs-id?kind=BoxSet&grid=1'
    );
    expect(catalogBrowsePath(movies, { phone: true })).toBe(
      '/discover/movies-id?grid=1'
    );
    expect(catalogBrowsePath(studios)).toBe('/discover/studios-id?kind=BoxSet');
    expect(catalogBrowsePath(movies)).toBe('/discover/movies-id');
    expect(catalogBrowsePath(studios, { phone: true })).not.toBe('/discover');
    expect(catalogBrowsePath({ Id: undefined })).toBe('/discover');
  });

  it('treats boxsets and collection paths as collection catalogs', () => {
    expect(isCollectionCatalog(studios)).toBe(true);
    expect(isCollectionCatalog(documentaries)).toBe(true);
    expect(isCollectionCatalog(movies)).toBe(false);
  });

  it('shows the Dicover catalog title as Discover', () => {
    expect(displayCatalogName('Dicover')).toBe('Discover');
    expect(displayCatalogName('Cine y series de habla hispana')).toBe(
      'Cine y series de habla hispana'
    );
  });
});
