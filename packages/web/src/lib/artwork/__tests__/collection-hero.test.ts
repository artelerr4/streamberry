import { describe, expect, it } from 'vitest';
import {
  collectionHeroFit,
  collectionHeroLayout,
} from '../collection-hero-fit';
import type { BaseItemDto } from '@/lib/jellyfin/types';

const collection = (fields: Partial<BaseItemDto>): BaseItemDto =>
  ({
    Type: 'BoxSet',
    ...fields,
  }) as BaseItemDto;

describe('collection-hero-fit', () => {
  it('contain-same-art', () => {
    expect(
      collectionHeroFit(
        collection({
          PrimaryImageAspectRatio: 1.78,
          ImageTags: { Primary: 'title' },
          BackdropImageTags: ['title'],
        })
      )
    ).toBe('contain');
  });

  it('cover-photo', () => {
    expect(
      collectionHeroFit(
        collection({
          PrimaryImageAspectRatio: 1.78,
          ImageTags: { Primary: 'title' },
          BackdropImageTags: ['photo'],
        })
      )
    ).toBe('cover');
  });

  it('cover-movie', () => {
    expect(
      collectionHeroFit({
        Type: 'Movie',
        BackdropImageTags: ['photo'],
      } as BaseItemDto)
    ).toBe('cover');
  });

  it('picks banner, logo, or cover from the art', () => {
    expect(
      collectionHeroLayout(
        collection({
          PrimaryImageAspectRatio: 1.78,
          ImageTags: { Primary: 'title' },
          BackdropImageTags: ['title'],
        })
      )
    ).toBe('banner');
    expect(
      collectionHeroLayout(
        collection({
          PrimaryImageAspectRatio: 1.1,
          ImageTags: { Primary: 'logo' },
          BackdropImageTags: ['logo'],
        })
      )
    ).toBe('logo');
    expect(
      collectionHeroLayout(
        collection({
          PrimaryImageAspectRatio: 0.67,
          ImageTags: { Primary: 'tile' },
          BackdropImageTags: ['photo'],
        })
      )
    ).toBe('cover');
  });
});
