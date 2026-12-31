import type { BaseItemDto } from '@/lib/jellyfin/types';

/**
 * A catalog of collections. CollectionType `boxsets` is what the row heading
 * labels Collections; a collection catalog's Path is the fallback when the
 * view has no type.
 */
export function isCollectionCatalog(
  view: Pick<BaseItemDto, 'CollectionType' | 'Path'>
): boolean {
  if (view.CollectionType === 'boxsets') return true;
  const path = view.Path ?? '';
  return /^\/aiostreams\/collections?\//i.test(path);
}

/**
 * Opens a catalog's full list. Phone Discover shows the card-deck landing
 * whenever `grid` is missing, so a phone row link has to carry `grid=1`.
 * Desktop and TV already open the catalog grid without `grid`, and leaving it
 * off keeps catalog, type, and genre changes on the history stack.
 * Collection catalogs also pass `kind=BoxSet` so the grid asks for collections.
 */
export function catalogBrowsePath(
  view: Pick<BaseItemDto, 'Id' | 'CollectionType' | 'Path'>,
  opts: { phone?: boolean } = {}
): string {
  if (!view.Id) return '/discover';
  const params = new URLSearchParams();
  if (isCollectionCatalog(view)) params.set('kind', 'BoxSet');
  if (opts.phone) params.set('grid', '1');
  const query = params.toString();
  return `/discover/${view.Id}${query ? `?${query}` : ''}`;
}

/** Catalog titles come from the addon; a known misspelling is shown correctly. */
export function displayCatalogName(name?: string | null): string {
  if (!name) return '';
  return name.replace(/\bDicover\b/g, 'Discover');
}
