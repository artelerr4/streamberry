import pLimit from 'p-limit';
import type { AIOStreams } from '../main/index.js';
import type { UserData } from '../db/schemas.js';
import type { TMDBTitle } from '../metadata/tmdb.js';
import { staleWhileRevalidate } from '../local-cache/swr.js';
import { isFresh } from '../local-cache/timeout.js';
import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import { createLogger } from '../logging/logger.js';
import {
  canonicalGenre,
  discoverGenreIds,
  primaryGenre,
  tmdbGenreNames,
} from './tmdb-genres.js';
import { titlePreviewSlots, tmdbFor } from './tmdb-titles.js';
import {
  applyCachedHistoryTmdb,
  historyFingerprint,
  isWatchedTitle,
  loadHistory,
  rankCandidates,
  resolveHistoryTmdb,
  watchedSetOf,
  weighSeeds,
  type BecauseYouWatchedDeps,
  type BecauseYouWatchedItem,
  type WatchedSet,
  type WatchedTitle,
  type WeightedSeed,
} from './because-you-watched.js';
import type { WatchScope } from '../watch-state/types.js';

const logger = createLogger('based-on-you-genre');

export const GENRE_PAGE = 18;
export const GENRE_MIN_TITLES = 4;
export const DISCOVER_VOTE_FLOOR = 20;
export const DISCOVER_PAGE_LIMIT = 500;
const POOL_FRESH_MS = 6 * 60 * 60 * 1000;
const POOL_FETCH_CONCURRENCY = 4;
const POOL_CAP = 640;
const DISCOVER_FETCH_BUDGET = 8;

export interface GenreCount {
  Name: string;
  Count: number;
}

export interface BasedOnYouGenrePage {
  Items: BecauseYouWatchedItem[];
  NextCursor: string | null;
}

export interface GenrePageDeps {
  pool?: () => Promise<TMDBTitle[]>;
  discover?: (
    mediaType: 'movie' | 'tv',
    genreIds: number[],
    page: number
  ) => Promise<TMDBTitle[]>;
  open?: (titles: TMDBTitle[]) => Promise<BecauseYouWatchedItem[]>;
  history?: () => Promise<Awaited<ReturnType<typeof loadHistory>>>;
  now?: () => Date;
  resolveTmdb?: BecauseYouWatchedDeps['resolveTmdb'];
  fetchRecommendations?: (
    mediaType: 'movie' | 'tv',
    tmdbId: number,
    page: number
  ) => Promise<TMDBTitle[]>;
}

interface PoolCursor {
  kind: 'pool';
  index: number;
}

interface DiscoverCursor {
  kind: 'discover';
  moviePage: number;
  tvPage: number;
  movieAt: number;
  tvAt: number;
}

type GenreCursor = PoolCursor | DiscoverCursor;

function titleGenres(title: TMDBTitle): string[] {
  return tmdbGenreNames(title.mediaType, title.genreIds);
}

function titleKey(title: Pick<TMDBTitle, 'mediaType' | 'tmdbId'>): string {
  return `${title.mediaType}|${title.tmdbId}`;
}

function released(title: TMDBTitle, today: string): boolean {
  return !!title.date && title.date <= today;
}

function discoverEligible(
  title: TMDBTitle,
  want: string,
  today: string
): boolean {
  return (
    primaryGenre(titleGenres(title)) === want &&
    title.voteCount >= DISCOVER_VOTE_FLOOR &&
    released(title, today)
  );
}

export function encodeGenreCursor(cursor: GenreCursor): string {
  if (cursor.kind === 'pool') return `p:${cursor.index}`;
  return `d:${cursor.moviePage}:${cursor.tvPage}:${cursor.movieAt}:${cursor.tvAt}`;
}

export function decodeGenreCursor(raw: string | undefined): GenreCursor {
  if (!raw) return { kind: 'pool', index: 0 };
  const parts = raw.split(':');
  if (parts[0] === 'd' && parts.length === 5) {
    return {
      kind: 'discover',
      moviePage: Math.max(1, Number(parts[1]) || 1),
      tvPage: Math.max(1, Number(parts[2]) || 1),
      movieAt: Math.max(0, Number(parts[3]) || 0),
      tvAt: Math.max(0, Number(parts[4]) || 0),
    };
  }
  const index = parts[0] === 'p' ? Number(parts[1]) : Number(raw);
  return {
    kind: 'pool',
    index: Math.max(0, Number.isFinite(index) ? index : 0),
  };
}

function poolCacheKey(scope: WatchScope, historyKey: string): string {
  return `based-on-you-pool:${scope.uuid}:${scope.profile || 'owner'}:${historyKey}`;
}

function pagingPoolKey(scope: WatchScope, historyKey: string): string {
  return `based-on-you-page:${scope.uuid}:${scope.profile || 'owner'}:${historyKey}`;
}

async function readPool(
  key: string
): Promise<{ value: TMDBTitle[]; fetchedAt: number } | null> {
  const row = await LocalCacheRepository.getMetadata(key);
  if (!row) return null;
  try {
    const value = JSON.parse(row.payload) as TMDBTitle[];
    if (!Array.isArray(value)) return null;
    return { value, fetchedAt: row.fetchedAt };
  } catch {
    return null;
  }
}

async function writePool(key: string, titles: TMDBTitle[]): Promise<void> {
  const now = Date.now();
  await LocalCacheRepository.putMetadata({
    cacheKey: key,
    mediaType: 'based-on-you',
    mediaId: 'genre-pool',
    payload: JSON.stringify(titles),
    source: 'tmdb',
    fetchedAt: now,
    expiresAt: now + POOL_FRESH_MS,
    lastAccessAt: now,
    pinned: false,
  });
}

async function resolvedHistory(
  scope: WatchScope,
  userData: UserData,
  history: WatchedTitle[] | undefined,
  resolveTmdb?: BecauseYouWatchedDeps['resolveTmdb']
): Promise<{ history: WatchedTitle[]; watched: WatchedSet }> {
  const titles = history ?? (await loadHistory(scope));
  const watched = await resolveHistoryTmdb(titles, userData, resolveTmdb);
  return { history: titles, watched };
}

async function fetchRankedPool(
  userData: UserData,
  seeds: WeightedSeed[],
  watched: WatchedSet,
  fetchRecommendations?: GenrePageDeps['fetchRecommendations']
): Promise<TMDBTitle[]> {
  const tmdb = tmdbFor(userData);
  const fetchList =
    fetchRecommendations ??
    (tmdb
      ? (mediaType: 'movie' | 'tv', tmdbId: number, page: number) =>
          tmdb.getRecommendations(mediaType, tmdbId, page)
      : null);
  if (!fetchList || !seeds.length) return [];
  const limit = pLimit(POOL_FETCH_CONCURRENCY);
  const lists = new Map<string, TMDBTitle[]>();
  await Promise.all(
    seeds.map((seed) =>
      limit(async () => {
        const mediaType = seed.kind === 'movie' ? 'movie' : 'tv';
        try {
          const [first, second] = await Promise.all([
            fetchList(mediaType, seed.tmdbId, 1),
            fetchList(mediaType, seed.tmdbId, 2),
          ]);
          lists.set(seed.key, [...first, ...second]);
        } catch (error) {
          logger.debug(
            {
              tmdbId: seed.tmdbId,
              err: error instanceof Error ? error.message : String(error),
            },
            'genre pool TMDB list failed'
          );
        }
      })
    )
  );
  if (!lists.size) return [];
  return rankCandidates(seeds, lists, watched, POOL_CAP);
}

/**
 * Pool used while a genre page is open. The first page freezes the current
 * ranked list so a later background refresh cannot shift the cursor.
 */
const freezing = new Map<string, Promise<TMDBTitle[]>>();

export async function pagingGenrePool(
  scope: WatchScope,
  userData: UserData,
  deps: GenrePageDeps = {}
): Promise<TMDBTitle[]> {
  const { history } = await resolvedHistory(
    scope,
    userData,
    deps.history ? await deps.history() : undefined,
    deps.resolveTmdb
  );
  if (!history.length) return [];
  const key = pagingPoolKey(scope, historyFingerprint(history));
  const frozen = await readPool(key);
  if (frozen && isFresh(frozen.fetchedAt, POOL_FRESH_MS)) return frozen.value;
  const pending = freezing.get(key);
  if (pending) return pending;
  const next = freezePagingPool(scope, userData, history, key, deps).finally(
    () => {
      freezing.delete(key);
    }
  );
  freezing.set(key, next);
  return next;
}

async function freezePagingPool(
  scope: WatchScope,
  userData: UserData,
  history: WatchedTitle[],
  key: string,
  deps: GenrePageDeps
): Promise<TMDBTitle[]> {
  const again = await readPool(key);
  if (again && isFresh(again.fetchedAt, POOL_FRESH_MS)) return again.value;
  let pool: TMDBTitle[] = [];
  try {
    pool = await personalizedGenrePool(scope, userData, deps, history);
  } catch (error) {
    logger.debug(
      { err: error instanceof Error ? error.message : String(error) },
      'genre pool unavailable; falling back to discover'
    );
    return [];
  }
  if (pool.length) {
    const raced = await readPool(key);
    if (raced && isFresh(raced.fetchedAt, POOL_FRESH_MS)) return raced.value;
    await writePool(key, pool).catch((error) => {
      logger.debug(
        { err: error instanceof Error ? error.message : String(error) },
        'genre paging snapshot write failed'
      );
    });
  }
  return pool;
}

/** Personalized candidates ranked like the Home recommender, including a second TMDB page. */
export async function personalizedGenrePool(
  scope: WatchScope,
  userData: UserData,
  deps: GenrePageDeps = {},
  history?: WatchedTitle[]
): Promise<TMDBTitle[]> {
  const resolved = await resolvedHistory(
    scope,
    userData,
    history ?? (deps.history ? await deps.history() : undefined),
    deps.resolveTmdb
  );
  const seeds = weighSeeds(resolved.history);
  if (!seeds.length) return [];
  const key = poolCacheKey(scope, historyFingerprint(resolved.history));
  return staleWhileRevalidate({
    key,
    freshMs: POOL_FRESH_MS,
    timeoutMs: 15000,
    read: () => readPool(key),
    write: (value) => writePool(key, value),
    fetch: () =>
      fetchRankedPool(
        userData,
        seeds,
        resolved.watched,
        deps.fetchRecommendations
      ),
    empty: [],
  });
}

export function genreCountsOf(
  pool: TMDBTitle[],
  watched: WatchedSet
): GenreCount[] {
  const counts = new Map<string, number>();
  for (const title of pool) {
    if (isWatchedTitle(title, watched)) continue;
    const genre = primaryGenre(titleGenres(title));
    if (!genre) continue;
    counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= GENRE_MIN_TITLES)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([Name, Count]) => ({ Name, Count }));
}

const warming = new Set<string>();
const warmFailedAt = new Map<string, number>();
const resolvedEmpty = new Set<string>();
const WARM_RETRY_MS = 60_000;

function warmGenrePool(
  scope: WatchScope,
  userData: UserData,
  key: string,
  history: WatchedTitle[],
  deps: GenrePageDeps = {}
) {
  if (warming.has(key)) return;
  warming.add(key);
  void resolveHistoryTmdb(history, userData, deps.resolveTmdb)
    .then(async () => {
      if (!weighSeeds(history).length) {
        resolvedEmpty.add(key);
        warmFailedAt.delete(key);
        return;
      }
      resolvedEmpty.delete(key);
      await personalizedGenrePool(scope, userData, deps, history);
      const cached = await readPool(key);
      if (cached) warmFailedAt.delete(key);
      else warmFailedAt.set(key, Date.now());
    })
    .catch((error) => {
      warmFailedAt.set(key, Date.now());
      logger.debug(
        { err: error instanceof Error ? error.message : String(error) },
        'genre pool warm failed'
      );
    })
    .finally(() => warming.delete(key));
}

/**
 * Genre counts for Home. Reads the cached pool only; a miss warms in the
 * background so `/Recommendations` is not held on TMDB. TMDB id resolution
 * for IMDb history also runs in that warm.
 */
export async function cachedBasedOnYouGenreCounts(
  scope: WatchScope,
  userData: UserData,
  deps: GenrePageDeps = {}
): Promise<{ counts: GenreCount[] | null; pending: boolean }> {
  const history = deps.history
    ? await deps.history()
    : await loadHistory(scope);
  if (!history.length) return { counts: [], pending: false };
  watchedSetOf(history);
  applyCachedHistoryTmdb(history);
  const historyKey = historyFingerprint(history);
  const key = poolCacheKey(scope, historyKey);
  if (!weighSeeds(history).length) {
    if (resolvedEmpty.has(key)) return { counts: [], pending: false };
    const failedAt = warmFailedAt.get(key);
    if (failedAt && Date.now() - failedAt < WARM_RETRY_MS) {
      return { counts: null, pending: false };
    }
    warmGenrePool(scope, userData, key, history, deps);
    return { counts: null, pending: true };
  }
  const cached = await readPool(key);
  if (cached) {
    if (!isFresh(cached.fetchedAt, POOL_FRESH_MS)) {
      warmGenrePool(scope, userData, key, history, deps);
    }
    return {
      counts: genreCountsOf(cached.value, watchedSetOf(history)),
      pending: false,
    };
  }
  const failedAt = warmFailedAt.get(key);
  if (failedAt && Date.now() - failedAt < WARM_RETRY_MS) {
    return { counts: null, pending: false };
  }
  warmGenrePool(scope, userData, key, history, deps);
  return { counts: null, pending: true };
}

async function openTitles(
  engine: AIOStreams | null,
  userData: UserData,
  titles: TMDBTitle[]
): Promise<BecauseYouWatchedItem[]> {
  const tmdb = tmdbFor(userData);
  if (!engine || !tmdb || !titles.length) return [];
  const previews = await titlePreviewSlots(engine, tmdb, titles);
  const opened: BecauseYouWatchedItem[] = [];
  for (const [index, title] of titles.entries()) {
    const preview = previews[index];
    if (!preview) continue;
    const type = title.mediaType === 'movie' ? 'movie' : 'series';
    if (preview.type !== type) continue;
    opened.push({
      ...preview,
      tmdbId: title.tmdbId,
      mediaType: title.mediaType,
    });
  }
  return opened;
}

async function fillFrom(
  candidates: TMDBTitle[],
  start: number,
  need: number,
  open: (titles: TMDBTitle[]) => Promise<BecauseYouWatchedItem[]>
): Promise<{ items: BecauseYouWatchedItem[]; next: number }> {
  const items: BecauseYouWatchedItem[] = [];
  let index = start;
  while (items.length < need && index < candidates.length) {
    const slice = candidates.slice(index, index + (need - items.length));
    const opened = await open(slice);
    items.push(...opened);
    index += slice.length;
  }
  return { items, next: index };
}

async function nextDiscoverTitle(
  cursor: DiscoverCursor,
  want: string,
  today: string,
  watched: WatchedSet,
  seen: Set<string>,
  discover: NonNullable<GenrePageDeps['discover']>,
  pages: {
    movie: TMDBTitle[] | null;
    tv: TMDBTitle[] | null;
    fetches: number;
  }
): Promise<TMDBTitle | null | 'budget'> {
  const ids = discoverGenreIds(want);
  while (pages.fetches < DISCOVER_FETCH_BUDGET) {
    if (cursor.moviePage <= DISCOVER_PAGE_LIMIT && pages.movie == null) {
      pages.movie = ids.movie.length
        ? await discover('movie', ids.movie, cursor.moviePage)
        : [];
      pages.fetches++;
    }
    if (cursor.tvPage <= DISCOVER_PAGE_LIMIT && pages.tv == null) {
      pages.tv = ids.tv.length
        ? await discover('tv', ids.tv, cursor.tvPage)
        : [];
      pages.fetches++;
    }
    const movie = pages.movie ?? [];
    const show = pages.tv ?? [];
    const movieDone =
      cursor.moviePage > DISCOVER_PAGE_LIMIT ||
      (pages.movie != null && cursor.movieAt >= movie.length);
    const tvDone =
      cursor.tvPage > DISCOVER_PAGE_LIMIT ||
      (pages.tv != null && cursor.tvAt >= show.length);
    if (movieDone && tvDone) {
      const movieMore =
        cursor.moviePage < DISCOVER_PAGE_LIMIT && movie.length >= 20;
      const tvMore = cursor.tvPage < DISCOVER_PAGE_LIMIT && show.length >= 20;
      if (!movieMore && !tvMore) return null;
      if (movieMore) {
        cursor.moviePage += 1;
        cursor.movieAt = 0;
        pages.movie = null;
      }
      if (tvMore) {
        cursor.tvPage += 1;
        cursor.tvAt = 0;
        pages.tv = null;
      }
      continue;
    }
    const takeMovie = !movieDone && (tvDone || cursor.movieAt <= cursor.tvAt);
    const title = takeMovie ? movie[cursor.movieAt] : show[cursor.tvAt];
    if (takeMovie) cursor.movieAt += 1;
    else cursor.tvAt += 1;
    if (!title) continue;
    const id = titleKey(title);
    if (seen.has(id) || isWatchedTitle(title, watched)) continue;
    if (!discoverEligible(title, want, today)) continue;
    seen.add(id);
    return title;
  }
  return 'budget';
}

/**
 * One bounded page of a Based on You genre. Personalized titles come first;
 * TMDB discover continues from a cursor after those run out.
 */
export async function serveBasedOnYouGenre(
  scope: WatchScope,
  userData: UserData,
  engine: AIOStreams | null,
  genre: string,
  cursorRaw: string | undefined,
  limit: number,
  deps: GenrePageDeps = {}
): Promise<BasedOnYouGenrePage> {
  const want = canonicalGenre(genre);
  const loaded = deps.history ? await deps.history() : await loadHistory(scope);
  const watched = await resolveHistoryTmdb(loaded, userData, deps.resolveTmdb);
  let poolTitles: TMDBTitle[] = [];
  try {
    poolTitles = deps.pool
      ? await deps.pool()
      : await pagingGenrePool(scope, userData, {
          ...deps,
          history: async () => loaded,
        });
  } catch (error) {
    logger.debug(
      { err: error instanceof Error ? error.message : String(error) },
      'genre pool unavailable; falling back to discover'
    );
  }
  const pool = poolTitles.filter(
    (title) =>
      !isWatchedTitle(title, watched) &&
      primaryGenre(titleGenres(title)) === want
  );
  const pageSize = Math.min(Math.max(1, limit), GENRE_PAGE);
  const open =
    deps.open ??
    ((titles: TMDBTitle[]) => openTitles(engine, userData, titles));
  const today = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
  let cursor = decodeGenreCursor(cursorRaw);
  const items: BecauseYouWatchedItem[] = [];

  if (cursor.kind === 'pool') {
    const filled = await fillFrom(pool, cursor.index, pageSize, open);
    items.push(...filled.items);
    if (filled.next < pool.length) {
      return {
        Items: items,
        NextCursor: encodeGenreCursor({ kind: 'pool', index: filled.next }),
      };
    }
    cursor = {
      kind: 'discover',
      moviePage: 1,
      tvPage: 1,
      movieAt: 0,
      tvAt: 0,
    };
    if (items.length >= pageSize) {
      return { Items: items, NextCursor: encodeGenreCursor(cursor) };
    }
  }

  const tmdb = tmdbFor(userData);
  const discover =
    deps.discover ??
    (tmdb
      ? (mediaType, genreIds, page) =>
          tmdb.discoverByGenre(mediaType, genreIds, page)
      : null);
  if (!discover || cursor.kind !== 'discover') {
    return { Items: items, NextCursor: null };
  }

  const seen = new Set(pool.map(titleKey));
  const pages = {
    movie: null as TMDBTitle[] | null,
    tv: null as TMDBTitle[] | null,
    fetches: 0,
  };
  while (items.length < pageSize) {
    const batch: TMDBTitle[] = [];
    while (batch.length < pageSize - items.length) {
      const next = await nextDiscoverTitle(
        cursor,
        want,
        today,
        watched,
        seen,
        discover,
        pages
      );
      if (next === 'budget') {
        if (batch.length) items.push(...(await open(batch)));
        return { Items: items, NextCursor: encodeGenreCursor(cursor) };
      }
      if (!next) {
        if (batch.length) items.push(...(await open(batch)));
        return { Items: items, NextCursor: null };
      }
      batch.push(next);
    }
    items.push(...(await open(batch)));
  }
  return { Items: items, NextCursor: encodeGenreCursor(cursor) };
}
