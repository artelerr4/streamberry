import pLimit from 'p-limit';
import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import { WatchStateRepository } from '../db/repositories/watch-state.js';
import type { WatchStateRow } from '../db/repositories/watch-state.js';
import type { MetaPreview, UserData } from '../db/schemas.js';
import type { AIOStreams } from '../main/index.js';
import { createLogger } from '../logging/logger.js';
import { IdMappingDataset } from '../metadata/id-mappings.js';
import type { TMDBMetadata, TMDBTitle } from '../metadata/tmdb.js';
import { IdParser } from '../utils/id-parser.js';
import { getSimpleTextHash } from '../utils/crypto.js';
import { userScopeKey } from '../utils/user-scope.js';
import { seriesIdOf, type WatchScope } from '../watch-state/types.js';
import { staleWhileRevalidate } from '../local-cache/swr.js';
import { isFresh } from '../local-cache/timeout.js';
import { tmdbFor, titlePreviews } from './tmdb-titles.js';
import { tmdbGenreNames } from './tmdb-genres.js';

const logger = createLogger('because-you-watched');

export const SEED_LIMIT = 16;
export const HISTORY_SCAN = 120;
export const RESULT_CAP = 40;
export const BECAUSE_ROWS = 2;
export const BECAUSE_ROW_CAP = 20;
export const TMDB_RECS_FRESH_MS = 24 * 60 * 60 * 1000;
export const PROFILE_RECS_FRESH_MS = 6 * 60 * 60 * 1000;
const TMDB_FETCH_CONCURRENCY = 4;
const PROFILE_MISS_WAIT_MS = 8000;

export interface WatchedTitle {
  key: string;
  kind: 'movie' | 'series';
  mediaType: string;
  baseId: string;
  title: string;
  played: boolean;
  sortAt: number;
  tmdbId?: number;
}

export interface WeightedSeed extends WatchedTitle {
  tmdbId: number;
  recency: number;
  weight: number;
}

export interface RankedTitle extends TMDBTitle {
  score: number;
  seedKeys: string[];
}

export interface BecauseYouWatchedItem extends MetaPreview {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
}

export interface BecauseYouWatchedRow {
  id: string;
  kind: 'for-you' | 'because';
  seedTitle?: string;
  items: BecauseYouWatchedItem[];
}

export interface BecauseYouWatchedResult {
  historyKey: string;
  rows: BecauseYouWatchedRow[];
  /** True when a first compute is still running and the caller should retry. */
  pending?: boolean;
}

export interface WatchedSet {
  tmdb: Set<string>;
  ids: Set<string>;
}

export type RecListKind = 'recommendations' | 'similar';

export interface BecauseYouWatchedDeps {
  fetchList?: (
    mediaType: 'movie' | 'tv',
    tmdbId: number,
    kind: RecListKind
  ) => Promise<TMDBTitle[]>;
  resolveTmdb?: (title: WatchedTitle) => Promise<number | undefined>;
  openTitle?: (title: TMDBTitle) => Promise<BecauseYouWatchedItem | null>;
  now?: () => number;
}

interface CachedProfilePayload {
  v: 2;
  historyKey: string;
  rows: BecauseYouWatchedRow[];
}

const inflight = new Map<string, Promise<BecauseYouWatchedResult>>();
/** Successful TMDB id lookups, keyed by `kind|baseId`. */
const resolvedTmdbIds = new Map<string, number>();

export function tmdbRecsCacheKey(
  mediaType: 'movie' | 'tv',
  tmdbId: number,
  kind: RecListKind
): string {
  return `tmdb-recs|v1|${mediaType}|${tmdbId}|${kind}`;
}

export function profileRecsCacheKey(
  userScope: string,
  profile: string
): string {
  return `profile-recs|v1|${userScope}|${profile}`;
}

function titleKind(row: WatchStateRow): 'movie' | 'series' {
  return row.kind === 'movie' || row.mediaType === 'movie' ? 'movie' : 'series';
}

function titleBaseId(row: WatchStateRow): string {
  if (titleKind(row) === 'movie') return row.baseId;
  return seriesIdOf(row.baseId, row.videoId, row.mediaType);
}

function displayTitle(row: WatchStateRow): string {
  return row.snapshot?.seriesName || row.snapshot?.name || titleBaseId(row);
}

/** One movie or show per history identity, newest first. */
export function collapseHistory(rows: WatchStateRow[]): WatchedTitle[] {
  const seen = new Map<string, WatchedTitle>();
  for (const row of rows) {
    if (row.kind === 'season') continue;
    const kind = titleKind(row);
    const baseId = titleBaseId(row);
    const key = `${kind}|${baseId}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, {
        key,
        kind,
        mediaType: kind === 'movie' ? 'movie' : row.mediaType || 'series',
        baseId,
        title: displayTitle(row),
        played: row.played,
        sortAt: row.sortAt,
      });
      continue;
    }
    existing.played = existing.played || row.played;
    if (row.sortAt > existing.sortAt) {
      existing.sortAt = row.sortAt;
      existing.title = displayTitle(row);
    }
  }
  return [...seen.values()].sort((a, b) => b.sortAt - a.sortAt);
}

export function historyFingerprint(titles: WatchedTitle[]): string {
  return getSimpleTextHash(
    titles
      .slice(0, SEED_LIMIT)
      .map((t) => `${t.key}:${t.sortAt}:${t.played ? 1 : 0}`)
      .join('|')
  );
}

export function tmdbIdFromBaseId(
  kind: 'movie' | 'series',
  baseId: string
): number | undefined {
  const parsed = IdParser.parse(baseId, kind === 'movie' ? 'movie' : 'series');
  if (!parsed) return undefined;
  const maps = IdMappingDataset.getInstance();
  if (parsed.type === 'themoviedbId') {
    const id = Number(parsed.value);
    return Number.isInteger(id) && id > 0 ? id : undefined;
  }
  if (parsed.type === 'imdbId') {
    const imdb = String(parsed.value);
    return maps.resolve(kind, {
      imdbId: imdb.startsWith('tt') ? imdb : `tt${imdb}`,
    }).tmdbId;
  }
  if (parsed.type === 'thetvdbId') {
    const tvdbId = Number(parsed.value);
    const imdb = maps.imdbIdFor(kind, 'tvdb', tvdbId);
    if (!imdb) return undefined;
    return maps.resolve(kind, { imdbId: imdb, tvdbId }).tmdbId;
  }
  return undefined;
}

export function watchedSetOf(titles: WatchedTitle[]): WatchedSet {
  const tmdb = new Set<string>();
  const ids = new Set<string>();
  for (const title of titles) {
    ids.add(title.baseId);
    ids.add(`${title.kind}|${title.baseId}`);
    const tmdbId = title.tmdbId ?? tmdbIdFromBaseId(title.kind, title.baseId);
    if (tmdbId) {
      title.tmdbId = tmdbId;
      tmdb.add(`${title.kind === 'movie' ? 'movie' : 'tv'}|${tmdbId}`);
    }
  }
  return { tmdb, ids };
}

export function isWatchedTitle(
  title: Pick<TMDBTitle, 'tmdbId' | 'mediaType'> & { id?: string },
  watched: WatchedSet
): boolean {
  if (watched.tmdb.has(`${title.mediaType}|${title.tmdbId}`)) return true;
  if (title.id && watched.ids.has(title.id)) return true;
  return false;
}

export function weighSeeds(titles: WatchedTitle[]): WeightedSeed[] {
  return titles
    .filter((t): t is WatchedTitle & { tmdbId: number } => !!t.tmdbId)
    .slice(0, SEED_LIMIT)
    .map((title, index) => {
      const recency = 1 / (1 + index);
      const weight = recency * (title.played ? 1.25 : 1);
      return { ...title, recency, weight };
    });
}

function candidateKey(title: Pick<TMDBTitle, 'mediaType' | 'tmdbId'>): string {
  return `${title.mediaType}|${title.tmdbId}`;
}

/** Merge seed lists: frequency across seeds, recency, then TMDB popularity. */
export function rankCandidates(
  seeds: WeightedSeed[],
  lists: Map<string, TMDBTitle[]>,
  watched: WatchedSet,
  cap = RESULT_CAP
): RankedTitle[] {
  const byKey = new Map<
    string,
    RankedTitle & { freq: number; recency: number }
  >();
  let maxPopularity = 1;
  for (const seed of seeds) {
    for (const title of lists.get(seed.key) ?? []) {
      if (title.popularity > maxPopularity) maxPopularity = title.popularity;
    }
  }
  for (const seed of seeds) {
    const seen = new Set<string>();
    for (const title of lists.get(seed.key) ?? []) {
      const key = candidateKey(title);
      if (seen.has(key) || isWatchedTitle(title, watched)) continue;
      seen.add(key);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          ...title,
          score: 0,
          seedKeys: [seed.key],
          freq: seed.weight,
          recency: seed.recency,
        });
        continue;
      }
      existing.freq += seed.weight;
      existing.recency = Math.max(existing.recency, seed.recency);
      existing.seedKeys.push(seed.key);
      if (title.popularity > existing.popularity) {
        existing.popularity = title.popularity;
      }
    }
  }
  const ranked = [...byKey.values()].map((entry) => {
    const tmdbScore = entry.popularity / maxPopularity;
    return {
      ...entry,
      score: entry.freq * 3 + entry.recency * 1.5 + tmdbScore,
    };
  });
  ranked.sort((a, b) => b.score - a.score || b.popularity - a.popularity);
  return ranked.slice(0, cap).map(({ freq: _f, recency: _r, ...rest }) => rest);
}

export function seedRowTitles(
  list: TMDBTitle[],
  watched: WatchedSet,
  cap = BECAUSE_ROW_CAP
): TMDBTitle[] {
  const out: TMDBTitle[] = [];
  const seen = new Set<string>();
  for (const title of list) {
    const key = candidateKey(title);
    if (seen.has(key) || isWatchedTitle(title, watched)) continue;
    seen.add(key);
    out.push(title);
    if (out.length >= cap) break;
  }
  return out;
}

export function dropWatchedRows(
  rows: BecauseYouWatchedRow[],
  watched: WatchedSet
): BecauseYouWatchedRow[] {
  return rows
    .map((row) => ({
      ...row,
      items: row.items.filter((item) => !isWatchedTitle(item, watched)),
    }))
    .filter((row) => row.items.length > 0);
}

async function readMetadata<T>(
  cacheKey: string
): Promise<{ value: T; fetchedAt: number } | null> {
  const row = await LocalCacheRepository.getMetadata(cacheKey);
  if (!row) return null;
  try {
    return { value: JSON.parse(row.payload) as T, fetchedAt: row.fetchedAt };
  } catch {
    return null;
  }
}

async function writeMetadata(
  cacheKey: string,
  mediaType: string,
  mediaId: string,
  value: unknown,
  freshMs: number,
  source: string
): Promise<void> {
  const now = Date.now();
  await LocalCacheRepository.putMetadata({
    cacheKey,
    mediaType,
    mediaId,
    payload: JSON.stringify(value),
    source,
    fetchedAt: now,
    expiresAt: now + freshMs,
    lastAccessAt: now,
    pinned: false,
  });
}

async function cachedTmdbList(
  mediaType: 'movie' | 'tv',
  tmdbId: number,
  kind: RecListKind,
  fetchList: NonNullable<BecauseYouWatchedDeps['fetchList']>
): Promise<TMDBTitle[]> {
  const key = tmdbRecsCacheKey(mediaType, tmdbId, kind);
  return staleWhileRevalidate({
    key,
    freshMs: TMDB_RECS_FRESH_MS,
    timeoutMs: 5000,
    read: () => readMetadata<TMDBTitle[]>(key),
    write: (value) =>
      writeMetadata(
        key,
        'tmdb-recs',
        `${mediaType}:${tmdbId}`,
        value,
        TMDB_RECS_FRESH_MS,
        'tmdb'
      ),
    fetch: () => fetchList(mediaType, tmdbId, kind),
    empty: [],
  });
}

async function defaultFetchList(
  tmdb: TMDBMetadata | null,
  mediaType: 'movie' | 'tv',
  tmdbId: number,
  kind: RecListKind
): Promise<TMDBTitle[]> {
  if (!tmdb) return [];
  try {
    return kind === 'similar'
      ? await tmdb.getSimilar(mediaType, tmdbId)
      : await tmdb.getRecommendations(mediaType, tmdbId);
  } catch (error) {
    logger.debug(
      {
        tmdbId,
        mediaType,
        kind,
        err: error instanceof Error ? error.message : String(error),
      },
      'TMDB list failed'
    );
    return [];
  }
}

async function resolveTitleTmdb(
  title: WatchedTitle,
  tmdb: TMDBMetadata | null,
  resolveTmdb?: BecauseYouWatchedDeps['resolveTmdb']
): Promise<number | undefined> {
  const cacheKey = `${title.kind}|${title.baseId}`;
  const cached = resolvedTmdbIds.get(cacheKey);
  if (cached) return cached;
  if (resolveTmdb) {
    const resolved = await resolveTmdb(title);
    if (resolved) resolvedTmdbIds.set(cacheKey, resolved);
    return resolved;
  }
  const mapped = tmdbIdFromBaseId(title.kind, title.baseId);
  if (mapped) {
    resolvedTmdbIds.set(cacheKey, mapped);
    return mapped;
  }
  if (!tmdb) return undefined;
  const parsed = IdParser.parse(
    title.baseId,
    title.kind === 'movie' ? 'movie' : 'series'
  );
  if (!parsed) return undefined;
  const resolved = await tmdb.resolveTmdbId(parsed);
  if (resolved) resolvedTmdbIds.set(cacheKey, resolved);
  return resolved;
}

/** Apply cached TMDB ids without a network lookup. */
export function applyCachedHistoryTmdb(history: WatchedTitle[]): void {
  for (const title of history) {
    if (title.tmdbId) continue;
    const cached = resolvedTmdbIds.get(`${title.kind}|${title.baseId}`);
    if (cached) title.tmdbId = cached;
  }
}

/**
 * Fill `tmdbId` on collapsed history the same way the Home recommender does:
 * local id maps first, then a TMDB lookup. Resolutions are cached so later
 * Based on You and genre paths reuse them.
 */
export async function resolveHistoryTmdb(
  history: WatchedTitle[],
  userData: UserData,
  resolveTmdb?: BecauseYouWatchedDeps['resolveTmdb']
): Promise<WatchedSet> {
  watchedSetOf(history);
  const tmdb = tmdbFor(userData);
  for (const title of history) {
    if (title.tmdbId) continue;
    title.tmdbId = await resolveTitleTmdb(title, tmdb, resolveTmdb);
  }
  return watchedSetOf(history);
}

async function openDefault(
  engine: AIOStreams | null,
  tmdb: TMDBMetadata | null,
  title: TMDBTitle
): Promise<BecauseYouWatchedItem | null> {
  if (engine && tmdb) {
    const [preview] = await titlePreviews(engine, tmdb, [title]);
    if (!preview) return null;
    return { ...preview, tmdbId: title.tmdbId, mediaType: title.mediaType };
  }
  const type = title.mediaType === 'movie' ? 'movie' : 'series';
  return {
    id: `tmdb:${title.tmdbId}`,
    type,
    name: title.title,
    tmdbId: title.tmdbId,
    mediaType: title.mediaType,
    genres: tmdbGenreNames(title.mediaType, title.genreIds),
  } as BecauseYouWatchedItem;
}

export async function loadHistory(scope: WatchScope): Promise<WatchedTitle[]> {
  const rows = await WatchStateRepository.listHistory(
    scope.uuid,
    [scope.profile],
    { limit: HISTORY_SCAN }
  );
  return collapseHistory(rows);
}

async function computeProfileRows(
  scope: WatchScope,
  userData: UserData,
  engine: AIOStreams | null,
  history: WatchedTitle[],
  deps: BecauseYouWatchedDeps
): Promise<BecauseYouWatchedResult> {
  const tmdb = tmdbFor(userData);
  const refreshed = await resolveHistoryTmdb(
    history,
    userData,
    deps.resolveTmdb
  );
  const seeds = weighSeeds(history);
  const historyKey = historyFingerprint(history);
  if (!seeds.length) return { historyKey, rows: [] };

  const fetchList =
    deps.fetchList ??
    ((mediaType, tmdbId, kind) =>
      defaultFetchList(tmdb, mediaType, tmdbId, kind));
  const pool = pLimit(TMDB_FETCH_CONCURRENCY);
  const lists = new Map<string, TMDBTitle[]>();
  await Promise.all(
    seeds.map((seed) =>
      pool(async () => {
        const mediaType = seed.kind === 'movie' ? 'movie' : 'tv';
        let titles = await cachedTmdbList(
          mediaType,
          seed.tmdbId,
          'recommendations',
          fetchList
        );
        if (!titles.length) {
          titles = await cachedTmdbList(
            mediaType,
            seed.tmdbId,
            'similar',
            fetchList
          );
        }
        lists.set(seed.key, titles);
      })
    )
  );

  const openTitle =
    deps.openTitle ?? ((title: TMDBTitle) => openDefault(engine, tmdb, title));

  const opened = new Map<string, BecauseYouWatchedItem | null>();
  const openAll = async (titles: TMDBTitle[]) => {
    const items: BecauseYouWatchedItem[] = [];
    for (const title of titles) {
      const key = candidateKey(title);
      if (!opened.has(key)) opened.set(key, await openTitle(title));
      const item = opened.get(key);
      if (item) items.push(item);
    }
    return items;
  };

  const rows: BecauseYouWatchedRow[] = [];
  if (seeds.length >= 2) {
    const ranked = rankCandidates(seeds, lists, refreshed, RESULT_CAP);
    const items = await openAll(ranked);
    if (items.length) {
      rows.push({ id: 'for-you', kind: 'for-you', items });
    }
  }
  for (const seed of seeds.slice(0, BECAUSE_ROWS)) {
    const titles = seedRowTitles(
      lists.get(seed.key) ?? [],
      refreshed,
      BECAUSE_ROW_CAP
    );
    const items = await openAll(titles);
    if (!items.length) continue;
    rows.push({
      id: `because:${seed.key}`,
      kind: 'because',
      seedTitle: seed.title,
      items,
    });
  }
  return { historyKey, rows };
}

async function refreshProfile(
  cacheKey: string,
  scope: WatchScope,
  userData: UserData,
  engine: AIOStreams | null,
  history: WatchedTitle[],
  deps: BecauseYouWatchedDeps
): Promise<BecauseYouWatchedResult> {
  const existing = inflight.get(cacheKey);
  if (existing) return existing;
  const pending = computeProfileRows(scope, userData, engine, history, deps)
    .then(async (result) => {
      await writeMetadata(
        cacheKey,
        'profile-recs',
        scope.profile || 'owner',
        { v: 2, ...result } satisfies CachedProfilePayload,
        PROFILE_RECS_FRESH_MS,
        'tmdb'
      ).catch((error) => {
        logger.debug(
          {
            key: cacheKey,
            err: error instanceof Error ? error.message : String(error),
          },
          'profile recommendations cache write failed'
        );
      });
      return result;
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });
  inflight.set(cacheKey, pending);
  return pending;
}

/**
 * Per-profile recommendations from that history only. Cached lists are served
 * immediately; TMDB is refreshed in the background when the cache is stale or
 * the history fingerprint changed. A miss waits briefly, then returns empty
 * while the compute finishes so the home screen is not held on TMDB.
 */
export async function serveBecauseYouWatched(
  scope: WatchScope,
  userData: UserData,
  engine: AIOStreams | null = null,
  deps: BecauseYouWatchedDeps = {}
): Promise<BecauseYouWatchedResult> {
  const history = await loadHistory(scope);
  const historyKey = historyFingerprint(history);
  if (!history.length) return { historyKey, rows: [] };

  const userScope = userScopeKey(userData);
  const cacheKey = profileRecsCacheKey(userScope, scope.profile);
  const watched = watchedSetOf(history);
  const now = deps.now?.() ?? Date.now();

  let cached: { value: CachedProfilePayload; fetchedAt: number } | null = null;
  try {
    cached = await readMetadata<CachedProfilePayload>(cacheKey);
  } catch (error) {
    logger.debug(
      { err: error instanceof Error ? error.message : String(error) },
      'profile recommendations cache read failed'
    );
  }

  const usable =
    cached?.value?.v === 2 && Array.isArray(cached.value.rows) ? cached : null;

  if (usable) {
    const stale =
      usable.value.historyKey !== historyKey ||
      !isFresh(usable.fetchedAt, PROFILE_RECS_FRESH_MS, now);
    if (stale) {
      void refreshProfile(
        cacheKey,
        scope,
        userData,
        engine,
        history,
        deps
      ).catch((error) => {
        logger.debug(
          { err: error instanceof Error ? error.message : String(error) },
          'background recommendations refresh failed'
        );
      });
    }
    return {
      historyKey: usable.value.historyKey,
      rows: dropWatchedRows(usable.value.rows, watched),
    };
  }

  const pending = refreshProfile(
    cacheKey,
    scope,
    userData,
    engine,
    history,
    deps
  );
  const timed = await Promise.race([
    pending,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), PROFILE_MISS_WAIT_MS)
    ),
  ]);
  if (timed) {
    return {
      historyKey: timed.historyKey,
      rows: dropWatchedRows(timed.rows, watched),
    };
  }
  void pending.catch((error) => {
    logger.debug(
      { err: error instanceof Error ? error.message : String(error) },
      'recommendations miss compute failed'
    );
  });
  return { historyKey, rows: [], pending: true };
}

export function movieRecommendationRows(
  result: BecauseYouWatchedResult
): BecauseYouWatchedRow[] {
  return result.rows
    .map((row) => ({
      ...row,
      items: row.items.filter((item) => item.mediaType === 'movie'),
    }))
    .filter((row) => row.items.length > 0);
}

export function seriesRecommendationRows(
  result: BecauseYouWatchedResult
): BecauseYouWatchedRow[] {
  return result.rows
    .map((row) => ({
      ...row,
      items: row.items.filter((item) => item.mediaType === 'tv'),
    }))
    .filter((row) => row.items.length > 0);
}
