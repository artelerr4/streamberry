import type { BaseItemDto } from '@/lib/jellyfin/types';

export type MovieRowId = 'trending' | 'recent' | 'top' | 'upcoming';
export type CatalogKind = 'movies' | 'tvshows' | 'mixed' | 'other';

export type SeriesRowId = 'series' | 'series-recent';

export interface RowSource {
  id: MovieRowId | SeriesRowId;
  viewId: string;
  /** Catalog name when the row cannot honestly use its usual label. */
  catalogName?: string;
}

/** Hide a later row only when subtracting earlier titles leaves fewer than this. */
export const MIN_ROW_ITEMS = 3;

const BLOCKED = /\b(?:live\s*tv|adult|nsfw|xxx|porn|erotic|onlyfans)\b|18\+/i;

/** Hide a later row only when dedupe actually removed titles and too few remain. */
export function hideDedupedRow(
  shown: number,
  removed: boolean,
  min = MIN_ROW_ITEMS
): boolean {
  if (shown <= 0) return true;
  return removed && shown < min;
}

const MOVIE_IDS: Record<MovieRowId, string[]> = {
  upcoming: [],
  top: ['tmdb.top_rated_movie'],
  recent: ['tmdb.discover.new_movies_new_movies'],
  trending: [
    'tmdb.trending_movie',
    'tvdb.trending_movie',
    'tmdb.discover.trending_movies_trending_movies',
  ],
};

const SERIES_IDS = [
  'tmdb.top_series',
  'tmdb.trending_series',
  'tvdb.trending_series',
  'tmdb.discover.trending_tv_trending_series',
];

const SERIES_RECENT_IDS = [
  'mdblist.91048',
  'tmdb.discover.new_series_new_series',
];

const GENRE_MOVIE_IDS = ['tmdb.top_movie', 'lumiere.popular'];
const GENRE_SERIES_IDS = ['tmdb.top_series', 'lumiere.popular'];

const GENERAL_DISCOVER = new Set([
  'tmdb.discover.new_movies_new_movies',
  'tmdb.discover.new_series_new_series',
  'tmdb.discover.trending_movies_trending_movies',
  'tmdb.discover.trending_tv_trending_series',
]);

const MOVIE_PATTERNS: Record<MovieRowId, RegExp[]> = {
  upcoming: [/\bupcoming\b/i, /\bcoming soon\b/i],
  top: [/\btop[\s-]*rated\b/i, /\bhighest[\s-]*rated\b/i],
  recent: [
    /\bnew releases?\b/i,
    /\brecently added\b/i,
    /\bnow playing\b/i,
    /\blatest\b/i,
    /\bnewly added\b/i,
    /\bnew movies\b/i,
  ],
  trending: [/\btrending\b/i, /\bpopular\b/i],
};

const SERIES_PATTERNS = [/\bpopular\b/i, /\btrending\b/i];

const SERIES_RECENT_PATTERNS = [
  /\bnew releases?\b/i,
  /\brecently added\b/i,
  /\blatest\b/i,
  /\bnewly added\b/i,
  /\bnew (series|shows)\b/i,
];

const NICHE_NAME =
  /\b(netflix|hulu|disney\+?|hbo|prime video|apple tv|paramount|peacock|crunchyroll|discovery\+?|amc\+?|mgm\+?|starz|documentary|history releases?|top\s*10|by year|by language)\b/i;

const MOVIE_TYPES = new Set(['movie', 'films', 'film']);
const SERIES_TYPES = new Set(['series', 'shows', 'show', 'anime', 'tv']);
const CATALOG_FAMILY =
  /^(tmdb|tvdb|lumiere|streaming|flixpatrol|mdblist|tvmaze|aiom)\./i;

/** Catalog sorts the Jellyfin facade ignores, kept here so tests can show it. */
export function catalogOrder(
  items: BaseItemDto[],
  sortBy?: string
): BaseItemDto[] {
  if (sortBy?.toLowerCase() === 'random') return [...items].reverse();
  return items;
}

export function viewCatalog(
  view: BaseItemDto
): { type: string; catalogId: string } | undefined {
  const path = view.Path ?? '';
  const match = /^\/aiostreams\/([^/]+)\/(.+)$/.exec(path);
  if (!match) return undefined;
  return { type: match[1]!, catalogId: match[2]! };
}

/** Drop the addon instance prefix (`31de3b0.tmdb.top_movie` → `tmdb.top_movie`). */
export function bareCatalogId(catalogId: string): string {
  if (!catalogId.includes('.') || CATALOG_FAMILY.test(catalogId))
    return catalogId;
  const rest = catalogId.slice(catalogId.indexOf('.') + 1);
  return CATALOG_FAMILY.test(rest) ? rest : catalogId;
}

export function catalogKind(view: BaseItemDto): CatalogKind {
  const type = view.CollectionType as string | undefined;
  if (type === 'movies' || type === 'tvshows') return type;
  if (type === 'mixed') return 'mixed';
  if (type === 'boxsets' || type === 'playlists' || type === 'livetv')
    return 'other';
  const declared = viewCatalog(view)?.type.toLowerCase();
  if (!declared) return 'mixed';
  if (MOVIE_TYPES.has(declared)) return 'movies';
  if (SERIES_TYPES.has(declared)) return 'tvshows';
  if (declared === 'collection' || declared === 'collections') return 'other';
  return 'mixed';
}

export function plainCatalogName(name?: string | null): string | undefined {
  if (!name) return undefined;
  const trimmed = name.trim();
  const cut = trimmed.replace(/^.{1,48}?\s[-–—]\s+/, '').trim();
  return cut || trimmed;
}

export function usableCatalog(view: BaseItemDto): boolean {
  const kind = catalogKind(view);
  if (kind === 'other') return false;
  if (BLOCKED.test(view.Name ?? '')) return false;
  if (BLOCKED.test(view.OfficialRating ?? '')) return false;
  return !!view.Id;
}

function catalogIdOf(view: BaseItemDto): string {
  return bareCatalogId(viewCatalog(view)?.catalogId ?? '');
}

export function isNicheCatalog(view: BaseItemDto): boolean {
  const id = catalogIdOf(view);
  if (/^(streaming|flixpatrol)\./i.test(id)) return true;
  if (/^aiom\.(collection|similar)/i.test(id)) return true;
  if (id.startsWith('tmdb.discover.') && !GENERAL_DISCOVER.has(id)) return true;
  if (/^tmdb\.(year|language)_/i.test(id)) return true;
  if (/^tvdb\.(genres|collections)_/i.test(id)) return true;
  if (/(schedule|airing_today|calendar)/i.test(id)) return true;
  if (NICHE_NAME.test(view.Name ?? '')) return true;
  return false;
}

function catalogsOf(views: BaseItemDto[], kind: 'movies' | 'tvshows') {
  const usable = views.filter(
    (view) => usableCatalog(view) && !isNicheCatalog(view)
  );
  const exact = usable.filter((view) => catalogKind(view) === kind);
  if (exact.length) return exact;
  return usable.filter((view) => catalogKind(view) === 'mixed');
}

function findByIds(
  views: BaseItemDto[],
  ids: string[],
  used: Set<string>
): BaseItemDto | undefined {
  for (const id of ids) {
    const found = views.find(
      (view) => view.Id && !used.has(view.Id) && catalogIdOf(view) === id
    );
    if (found) return found;
  }
  return undefined;
}

export function catalogIdsMatch(view: BaseItemDto, id: string): boolean {
  return catalogIdOf(view) === id;
}

function matchView(
  views: BaseItemDto[],
  patterns: RegExp[],
  used: Set<string>
): BaseItemDto | undefined {
  for (const pattern of patterns) {
    const found = views.find(
      (view) =>
        view.Id &&
        !used.has(view.Id) &&
        pattern.test(plainCatalogName(view.Name) ?? view.Name ?? '')
    );
    if (found) return found;
  }
  return undefined;
}

function rowFor(
  id: MovieRowId | SeriesRowId,
  view: BaseItemDto,
  usual: boolean
): RowSource {
  return {
    id,
    viewId: view.Id!,
    catalogName: usual ? undefined : plainCatalogName(view.Name),
  };
}

/**
 * Pick one unused general catalog per movie row. A row with no fitting catalog
 * is omitted. The first leftover general movie catalog may stand in for
 * Trending only under that catalog's real name.
 */
export function pickMovieRows(views: BaseItemDto[]): RowSource[] {
  const catalogs = catalogsOf(views, 'movies');
  const used = new Set<string>();
  const rows: RowSource[] = [];
  const order: MovieRowId[] = ['upcoming', 'top', 'recent', 'trending'];
  for (const id of order) {
    const view =
      id === 'recent'
        ? (matchView(catalogs, MOVIE_PATTERNS[id], used) ??
          findByIds(catalogs, MOVIE_IDS[id], used))
        : (findByIds(catalogs, MOVIE_IDS[id], used) ??
          matchView(catalogs, MOVIE_PATTERNS[id], used));
    if (!view?.Id) continue;
    used.add(view.Id);
    rows.push(rowFor(id, view, true));
  }
  if (!rows.some((row) => row.id === 'trending')) {
    const fallback = catalogs.find((view) => view.Id && !used.has(view.Id));
    if (fallback?.Id) rows.push(rowFor('trending', fallback, false));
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
  const catalogs = catalogsOf(views, 'tvshows');
  const named =
    findByIds(catalogs, SERIES_IDS, new Set()) ??
    matchView(catalogs, SERIES_PATTERNS, new Set());
  const view = named ?? catalogs[0];
  if (!view?.Id) return undefined;
  return rowFor('series', view, !!named);
}

/**
 * Latest series catalog for New Release Series. Prefers the live Latest Shows
 * id, then the same name fallbacks as New Release Movies. Does not take a
 * leftover catalog, so Popular Series keeps its own pick.
 */
export function pickSeriesRecentRow(
  views: BaseItemDto[]
): RowSource | undefined {
  const catalogs = catalogsOf(views, 'tvshows').filter((view) => {
    if (catalogKind(view) === 'tvshows') return true;
    const id = catalogIdOf(view);
    if (SERIES_RECENT_IDS.includes(id)) return true;
    return /\b(shows?|series)\b/i.test(view.Name ?? '');
  });
  const view =
    findByIds(catalogs, SERIES_RECENT_IDS, new Set()) ??
    matchView(catalogs, SERIES_RECENT_PATTERNS, new Set());
  if (!view?.Id) return undefined;
  return rowFor('series-recent', view, true);
}

/** Catalog whose genre extra is real genres, used for chips, tiles, and the deck. */
export function pickGenreSource(
  views: BaseItemDto[],
  kind: 'movies' | 'tvshows'
): BaseItemDto | undefined {
  const catalogs = catalogsOf(views, kind);
  const preferred = findByIds(
    catalogs,
    kind === 'movies' ? GENRE_MOVIE_IDS : GENRE_SERIES_IDS,
    new Set()
  );
  if (preferred) return preferred;
  return (
    catalogs.find((view) => {
      const id = catalogIdOf(view);
      return (
        id !== 'tmdb.trending_movie' &&
        id !== 'tmdb.trending_series' &&
        id !== 'tvdb.trending_movie' &&
        id !== 'tvdb.trending_series'
      );
    }) ?? catalogs[0]
  );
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

/** Titles already shown above, removed from a later row. */
export function withoutShown(
  items: BaseItemDto[],
  shown: Iterable<string>
): BaseItemDto[] {
  const seen = new Set(shown);
  return items.filter((item) => !item.Id || !seen.has(item.Id));
}

export function keepRowItems(
  row: MovieRowId | SeriesRowId,
  items: BaseItemDto[],
  now = Date.now()
): BaseItemDto[] {
  if (row === 'upcoming')
    return items.filter((item) => isUnreleased(item, now));
  if (row === 'recent' || row === 'series-recent')
    return items.filter((item) => isReleased(item, now));
  return items;
}
