import type { BaseItemDto } from '@/lib/jellyfin/types';
import { isCollectionCatalog } from '@/lib/catalog-browse';

/**
 * A Home row of collections, as Home itself labels them. CollectionType
 * `boxsets` is what the row heading uses; a collection catalog's Path is the
 * fallback when the view has no type. Classify independently of visibility.
 */
export function isCollectionHomeRow(view: BaseItemDto): boolean {
  return isCollectionCatalog(view);
}

/** Big-screen Home keeps collection rows when the account has any; otherwise the usual catalogs. */
export function homeCatalogRows(views: BaseItemDto[]): BaseItemDto[] {
  const collections = views.filter(isCollectionHomeRow);
  return collections.length ? collections : views;
}

/** Discover owns collection shelves on phones. Keep saved order and visibility. */
export function phoneHomeCatalogs(views: BaseItemDto[]): BaseItemDto[] {
  return views.filter((view) => !isCollectionHomeRow(view));
}

/** Big-screen Home replaces the recommendation rows with Based on You. */
export function hideBigScreenHomeRecommendations(phone: boolean): boolean {
  return !phone;
}
