import type { AIOStreams } from '../main/index.js';
import type { UserData } from '../db/schemas.js';
import type { TMDBTitle } from '../metadata/tmdb.js';
import { staleWhileRevalidate } from '../local-cache/swr.js';
import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import {
  canonicalGenre,
  discoverGenreIds,
  primaryGenre,
  tmdbGenreNames,
} from './tmdb-genres.js';
import { titlePreviews, tmdbFor } from './tmdb-titles.js';
import {
  isWatchedTitle,
  loadHistory,
  watchedSetOf,
  weighSeeds,
  type BecauseYouWatchedItem,
} from './because-you-watched.js';
import type { WatchScope } from '../watch-state/types.js';

export const GENRE_PAGE = 18;
export const GENRE_MIN_TITLES = 4;
const POOL_FRESH_MS = 6 * 60 * 60 * 1000;
const DISCOVER_PAGE_CAP = 12;

export interface GenreCount {
  Name: string;
  Count: number;
}

export interface BasedOnYouGenrePage {
  Items: BecauseYouWatchedItem[];
  NextIndex: number | null;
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
}

function titleGenres(title: TMDBTitle): string[] {
  return tmdbGenreNames(title.mediaType, title.genreIds);
}

function titleKey(title: Pick<TMDBTitle, 'mediaType' | 'tmdbId'>): string {
  return `${title.mediaType}|${title.tmdbId}`;
}

function carriesGenre(title: TMDBTitle, genre: string): boolean {
  return titleGenres(title).some((name) => canonicalGenre(name) === genre);
}

async function readPool(
  key: string
): Promise<{ value: TMDBTitle[]; fetchedAt: number } | null> {
  const row = await LocalCacheRepository.getMetadata(key);
  if (!row) return null;
  try {
    return {
      value: JSON.parse(row.payload) as TMDBTitle[],
      fetchedAt: row.fetchedAt,
    };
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

/** Personalized candidates, including a second TMDB page, without changing the Home rows. */
export async function personalizedGenrePool(
  scope: WatchScope,
  userData: UserData
): Promise<TMDBTitle[]> {
  const tmdb = tmdbFor(userData);
  if (!tmdb) return [];
  const history = await loadHistory(scope);
  const seeds = weighSeeds(history);
  if (!seeds.length) return [];
  const key = `based-on-you-pool:${scope.uuid}:${scope.profile || 'owner'}`;
  return staleWhileRevalidate({
    key,
    freshMs: POOL_FRESH_MS,
    timeoutMs: 8000,
    read: () => readPool(key),
    write: (value) => writePool(key, value),
    fetch: async () => {
      const seen = new Set<string>();
      const titles: TMDBTitle[] = [];
      for (const seed of seeds) {
        const mediaType = seed.kind === 'movie' ? 'movie' : 'tv';
        for (const page of [1, 2]) {
          const list = await tmdb
            .getRecommendations(mediaType, seed.tmdbId, page)
            .catch(() => []);
          for (const title of list) {
            const id = titleKey(title);
            if (seen.has(id)) continue;
            seen.add(id);
            titles.push(title);
          }
        }
      }
      return titles;
    },
    empty: [],
  });
}

export function genreCountsOf(
  pool: TMDBTitle[],
  watched: ReturnType<typeof watchedSetOf>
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

export async function basedOnYouGenreCounts(
  scope: WatchScope,
  userData: UserData
): Promise<GenreCount[]> {
  const history = await loadHistory(scope);
  const pool = await personalizedGenrePool(scope, userData);
  return genreCountsOf(pool, watchedSetOf(history));
}

async function openTitles(
  engine: AIOStreams | null,
  userData: UserData,
  titles: TMDBTitle[]
): Promise<BecauseYouWatchedItem[]> {
  const tmdb = tmdbFor(userData);
  if (!engine || !tmdb || !titles.length) return [];
  const opened: BecauseYouWatchedItem[] = [];
  for (const title of titles) {
    const [preview] = await titlePreviews(engine, tmdb, [title]);
    if (!preview) continue;
    opened.push({
      ...preview,
      tmdbId: title.tmdbId,
      mediaType: title.mediaType,
    });
  }
  return opened;
}

async function discoverMatches(
  want: string,
  watched: ReturnType<typeof watchedSetOf>,
  seen: Set<string>,
  skip: number,
  limit: number,
  discover: NonNullable<GenrePageDeps['discover']>
): Promise<{ titles: TMDBTitle[]; exhausted: boolean; taken: number }> {
  const ids = discoverGenreIds(want);
  const titles: TMDBTitle[] = [];
  let matched = 0;
  let exhausted = false;
  for (let page = 1; page <= DISCOVER_PAGE_CAP; page++) {
    const [movies, shows] = await Promise.all([
      discover('movie', ids.movie, page).catch(() => []),
      discover('tv', ids.tv, page).catch(() => []),
    ]);
    if (!movies.length && !shows.length) {
      exhausted = true;
      break;
    }
    const batch: TMDBTitle[] = [];
    const n = Math.max(movies.length, shows.length);
    for (let i = 0; i < n; i++) {
      if (movies[i]) batch.push(movies[i]!);
      if (shows[i]) batch.push(shows[i]!);
    }
    for (const title of batch) {
      const id = titleKey(title);
      if (seen.has(id) || isWatchedTitle(title, watched)) continue;
      if (!carriesGenre(title, want)) continue;
      seen.add(id);
      if (matched < skip) {
        matched++;
        continue;
      }
      titles.push(title);
      matched++;
      if (titles.length >= limit) {
        return { titles, exhausted: false, taken: matched };
      }
    }
    if (movies.length < 20 && shows.length < 20) {
      exhausted = true;
      break;
    }
  }
  return { titles, exhausted, taken: matched };
}

/**
 * One bounded page of a Based on You genre. Personalized titles come first;
 * TMDB discover continues the list after those run out.
 */
export async function serveBasedOnYouGenre(
  scope: WatchScope,
  userData: UserData,
  engine: AIOStreams | null,
  genre: string,
  startIndex: number,
  limit: number,
  deps: GenrePageDeps = {}
): Promise<BasedOnYouGenrePage> {
  const want = canonicalGenre(genre);
  const history = deps.history
    ? await deps.history()
    : await loadHistory(scope);
  const watched = watchedSetOf(history);
  const pool = (
    deps.pool ? await deps.pool() : await personalizedGenrePool(scope, userData)
  ).filter(
    (title) =>
      !isWatchedTitle(title, watched) &&
      primaryGenre(titleGenres(title)) === want
  );
  const pageSize = Math.min(Math.max(1, limit), GENRE_PAGE);
  const start = Math.max(0, startIndex);
  const open =
    deps.open ??
    ((titles: TMDBTitle[]) => openTitles(engine, userData, titles));

  if (start < pool.length) {
    const slice = pool.slice(start, start + pageSize);
    return { Items: await open(slice), NextIndex: start + slice.length };
  }

  const tmdb = tmdbFor(userData);
  const discover =
    deps.discover ??
    (tmdb
      ? (mediaType, genreIds, page) =>
          tmdb.discoverByGenre(mediaType, genreIds, page)
      : null);
  if (!discover) return { Items: [], NextIndex: null };

  const seen = new Set(pool.map(titleKey));
  const found = await discoverMatches(
    want,
    watched,
    seen,
    start - pool.length,
    pageSize,
    discover
  );
  const next = start + found.titles.length;
  return {
    Items: await open(found.titles),
    NextIndex: found.exhausted || !found.titles.length ? null : next,
  };
}
