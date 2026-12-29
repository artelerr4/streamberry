import type { BaseItemDto } from '@/lib/jellyfin/types';

export type MovieRowId = 'trending' | 'recent' | 'top' | 'upcoming';

export interface RowSource {
  id: MovieRowId | 'series';
  viewId: string;
  /** Catalog name when the row cannot honestly use its usual label. */
  catalogName?: string;
}

const BLOCKED = /\b(live\s*tv|adult|nsfw|xxx|porn|erotic|18\+|onlyfans)\b/i;

const MOVIE_PATTERNS: Record<MovieRowId, RegExp[]> = {
  upcoming: [/\bupcoming\b/i, /\bcoming soon\b/i],
  top: [/\btop[\s-]*rated\b/i, /\bhighest[\s-]*rated\b/i, /\btop\b/i],
  recent: [
    /\bnew releases?\b/i,
    /\brecent(ly)?\b/i,
    /\bnow playing\b/i,
    /\blatest\b/i,
    /\bnewly added\b/i,
  ],
  trending: [/\btrending\b/i, /\bpopular\b/i],
};

const SERIES_PATTERNS = [/\bpopular\b/i, /\btrending\b/i];

/** Catalog sorts the Jellyfin facade ignores, kept here so tests can show it. */
export function catalogOrder(
  items: BaseItemDto[],
  sortBy?: string
): BaseItemDto[] {
  if (sortBy?.toLowerCase() === 'random') return [...items].reverse();
  return items;
}

export function usableCatalog(view: BaseItemDto): boolean {
  const type = view.CollectionType as string | undefined;
  if (type && type !== 'movies' && type !== 'tvshows' && type !== 'mixed')
    return false;
  if (BLOCKED.test(view.Name ?? '')) return false;
  if (BLOCKED.test(view.OfficialRating ?? '')) return false;
  return !!view.Id;
}

function movieCatalogs(views: BaseItemDto[]) {
  return views.filter(
    (view) =>
      usableCatalog(view) &&
      (!view.CollectionType ||
        view.CollectionType === 'movies' ||
        (view.CollectionType as string) === 'mixed')
  );
}

function seriesCatalogs(views: BaseItemDto[]) {
  return views.filter(
    (view) =>
      usableCatalog(view) &&
      (!view.CollectionType ||
        view.CollectionType === 'tvshows' ||
        (view.CollectionType as string) === 'mixed')
  );
}

function matchView(
  views: BaseItemDto[],
  patterns: RegExp[],
  used: Set<string>
): BaseItemDto | undefined {
  for (const pattern of patterns) {
    const found = views.find(
      (view) => view.Id && !used.has(view.Id) && pattern.test(view.Name ?? '')
    );
    if (found) return found;
  }
  return undefined;
}

/**
 * Pick one unused catalog per movie row. A row with no fitting catalog is
 * omitted. The first leftover movie catalog may stand in for Trending only
 * under that catalog's real name.
 */
export function pickMovieRows(views: BaseItemDto[]): RowSource[] {
  const catalogs = movieCatalogs(views);
  const used = new Set<string>();
  const rows: RowSource[] = [];
  const order: MovieRowId[] = ['upcoming', 'top', 'recent', 'trending'];
  for (const id of order) {
    const view = matchView(catalogs, MOVIE_PATTERNS[id], used);
    if (!view?.Id) continue;
    used.add(view.Id);
    rows.push({ id, viewId: view.Id });
  }
  if (!rows.some((row) => row.id === 'trending')) {
    const fallback = catalogs.find((view) => view.Id && !used.has(view.Id));
    if (fallback?.Id) {
      rows.push({
        id: 'trending',
        viewId: fallback.Id,
        catalogName: fallback.Name ?? undefined,
      });
    }
  }
  const rank: Record<string, number> = {
    trending: 0,
    recent: 1,
    top: 2,
    upcoming: 3,
  };
  return rows.sort((a, b) => rank[a.id]! - rank[b.id]!);
}

export function pickSeriesRow(views: BaseItemDto[]): RowSource | undefined {
  const catalogs = seriesCatalogs(views);
  const named = matchView(catalogs, SERIES_PATTERNS, new Set());
  const view = named ?? catalogs[0];
  if (!view?.Id) return undefined;
  return {
    id: 'series',
    viewId: view.Id,
    catalogName: named ? undefined : (view.Name ?? undefined),
  };
}

function premiereMs(item: BaseItemDto): number | null {
  if (item.PremiereDate) {
    const at = Date.parse(item.PremiereDate);
    if (Number.isFinite(at)) return at;
  }
  return null;
}

export function isUnreleased(item: BaseItemDto, now = Date.now()): boolean {
  const at = premiereMs(item);
  if (at != null) return at > now;
  return (item.ProductionYear ?? 0) > new Date(now).getFullYear();
}

export function isReleased(item: BaseItemDto, now = Date.now()): boolean {
  return !isUnreleased(item, now);
}

/** Later row is a duplicate when most of its titles already appeared above. */
export function substantiallySame(earlier: string[], later: string[]): boolean {
  if (!earlier.length || !later.length) return false;
  const seen = new Set(earlier);
  const shared = later.filter((id) => seen.has(id)).length;
  return shared / Math.min(earlier.length, later.length) >= 0.6;
}

export function keepRowItems(
  row: MovieRowId | 'series',
  items: BaseItemDto[],
  now = Date.now()
): BaseItemDto[] {
  if (row === 'upcoming')
    return items.filter((item) => isUnreleased(item, now));
  if (row === 'recent') return items.filter((item) => isReleased(item, now));
  return items;
}
