import type { BaseItemDto } from '@/lib/jellyfin/types';

/**
 * A Home row of collections, as Home itself labels them. CollectionType
 * `boxsets` is what the row heading uses; a collection catalog's Path is the
 * fallback when the view has no type. Manifest `hiddenhome` is ignored: live
 * collection catalogs still appear on Home.
 */
export function isCollectionHomeRow(view: BaseItemDto): boolean {
  if (view.CollectionType === 'boxsets') return true;
  const path = view.Path ?? '';
  return /^\/aiostreams\/collections?\//i.test(path);
}

/** Phone Home keeps collection rows when the account has any; otherwise the usual catalogs. */
export function phoneHomeCatalogs(
  views: BaseItemDto[],
  phone: boolean
): BaseItemDto[] {
  if (!phone) return views;
  const collections = views.filter(isCollectionHomeRow);
  return collections.length ? collections : views;
}

/** Recommendation rows stay on Home unless phone Home is showing collections. */
export function hidePhoneHomeRecommendations(
  views: BaseItemDto[],
  phone: boolean
): boolean {
  return phone && views.some(isCollectionHomeRow);
}
