import type { BaseItemDto } from '@/lib/jellyfin/types';

/**
 * A collection hero fills the frame only for a photo backdrop. Landscape or
 * square title art, including that same art reused as the backdrop, stays whole.
 */
export function collectionHeroFit(item: BaseItemDto): 'cover' | 'contain' {
  if (item.Type !== 'BoxSet') return 'cover';
  const backdrop = item.BackdropImageTags?.[0];
  const tile = item.ImageTags?.Primary ?? item.ImageTags?.Thumb;
  if (backdrop && backdrop !== tile) return 'cover';
  const ratio = item.PrimaryImageAspectRatio ?? 0.6666;
  const shape = ratio > 1.2 ? 'landscape' : ratio > 0.85 ? 'square' : 'poster';
  return shape === 'poster' && backdrop ? 'cover' : 'contain';
}

/** Phone collection heroes: photo cover, wide banner, or a centered logo. */
export type CollectionHeroLayout = 'cover' | 'banner' | 'logo';

export function collectionHeroLayout(
  item: BaseItemDto,
  artRatio?: number | null
): CollectionHeroLayout {
  if (collectionHeroFit(item) === 'cover') return 'cover';
  const ratio = artRatio ?? item.PrimaryImageAspectRatio ?? 1;
  return ratio >= 1.45 ? 'banner' : 'logo';
}
