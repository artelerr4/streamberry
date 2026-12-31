import { describe, expect, it } from 'vitest';
import { homeCatalogRows, isCollectionHomeRow } from '../phone-home';
import type { BaseItemDto } from '@/lib/jellyfin/types';

describe('imported Home collections', () => {
  it('leaves existing collection rows in place', () => {
    const collections: BaseItemDto[] = [
      {
        Id: 'c1',
        Name: 'Streaming services',
        CollectionType: 'boxsets',
        Path: '/aiostreams/collection/demo',
      },
    ];
    const catalogs: BaseItemDto[] = [
      { Id: 'm1', Name: 'Movies', CollectionType: 'movies' },
    ];
    expect(isCollectionHomeRow(collections[0]!)).toBe(true);
    expect(homeCatalogRows([...catalogs, ...collections])).toEqual(collections);
  });
});
