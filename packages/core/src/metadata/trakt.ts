import { z } from 'zod';
import {
  AnimeDatabase,
  Cache,
  createLogger,
  makeRequest,
  ParsedId,
  formatZodError,
  Env,
  appConfig,
} from '../utils/index.js';
import { MetadataTitle } from './utils.js';
import { iso31661ToIso6391 } from '../utils/languages.js';

const traktAliasCache = Cache.getInstance<string, MetadataTitle[]>(
  'trakt-aliases'
);
const TRAKT_ALIAS_CACHE_TTL = 7 * 24 * 60 * 60; // 7 days

const TraktAliasSchema = z.array(
  z.object({
    title: z.string(),
    country: z.string(), // 2 letter country code
  })
);
const TRAKT_API_BASE_URL = 'https://api.trakt.tv';

const logger = createLogger('trakt');

export async function getTraktAliases(
  parsedId: ParsedId
): Promise<MetadataTitle[] | null> {
  // the API rejects unauthenticated requests
  if (!appConfig.metadata.trakt.clientId) {
    return null;
  }
  const cacheKey = `${parsedId.type}:${parsedId.value}`;
  const cachedAliases = await traktAliasCache.get(cacheKey);
  if (cachedAliases) {
    logger.debug(
      `Retrieved ${cachedAliases.length} (cached) Trakt aliases for ${parsedId.value}`
    );
    if (cachedAliases.every((a) => typeof a === 'string')) {
      return (cachedAliases as unknown as string[]).map((title) => ({
        title,
        language: undefined,
      }));
    }
    return cachedAliases;
  }
  // need imdb id, trakt id requires authentication.
  let imdbId = parsedId.type === 'imdbId' ? parsedId.value : null;
  // try to get imdb ID from anime database
  if (!imdbId) {
    const animeEntry = await AnimeDatabase.getInstance().getEntryById(
      parsedId.type,
      parsedId.value
    );
    imdbId = animeEntry?.mappings?.imdbId?.toString() ?? null;
  }
  if (!imdbId) {
    return null;
  }

  try {
    const response = await makeRequest(
      `${TRAKT_API_BASE_URL}/${parsedId.mediaType === 'movie' ? 'movies' : 'shows'}/${imdbId}/aliases`,
      {
        timeout: 5000,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': appConfig.http.defaultUserAgent,
          'trakt-api-version': '2',
          'trakt-api-key': appConfig.metadata.trakt.clientId,
        },
      }
    );
    if (!response.ok) {
      throw new Error(
        `Failed to retrieve Trakt aliases: ${response.status} - ${response.statusText}`
      );
    }
    const parsedData = TraktAliasSchema.safeParse(await response.json());

    if (!parsedData.success) {
      logger.error(
        `Failed to parse Trakt aliases: ${formatZodError(parsedData.error)}`
      );
      return null;
    }
    // country is a 2-letter country code (e.g. "ru", "us") — convert to ISO 639-1 language code
    const aliases: MetadataTitle[] = parsedData.data.map((alias) => ({
      title: alias.title,
      language: iso31661ToIso6391(alias.country) || undefined,
    }));
    traktAliasCache.set(cacheKey, aliases, TRAKT_ALIAS_CACHE_TTL);
    logger.debug(
      `Retrieved ${aliases.length} Trakt aliases for ${parsedId.value}`
    );
    return aliases;
  } catch (error) {
    logger.error(`Failed to retrieve Trakt aliases: ${error}`);
    return null;
  }
}

/* ---------------------------------------------------------------------------------------------
 * Trakt comments (public, read-only; needs only the client ID), shown on Thiatro's item pages.
 * ------------------------------------------------------------------------------------------- */

const traktCommentsCache = Cache.getInstance<string, TraktCommentsPage>(
  'trakt-comments'
);
const traktCommentsIdCache = Cache.getInstance<string, string>(
  'trakt-comments-ids'
);
const TRAKT_COMMENTS_CACHE_TTL = 6 * 60 * 60; // 6 hours
const TRAKT_COMMENTS_ID_CACHE_TTL = 7 * 24 * 60 * 60; // 7 days
const TRAKT_COMMENTS_TIMEOUT = 8000;
const INLINE_SPOILER = /\[spoiler\][\s\S]*?\[\/spoiler\]/i;
const INLINE_SPOILER_TAGS = /\[\/?spoiler\]/gi;

export interface TraktCommentsQuery {
  mediaType: 'movie' | 'show';
  imdbId?: string | null;
  tmdbId?: string | number | null;
  season?: number | null;
  episode?: number | null;
  page?: number;
  limit?: number;
}

export interface TraktCommentItem {
  id: number;
  author: string;
  username: string | null;
  text: string;
  spoiler: boolean;
  review: boolean;
  rating: number | null;
  likes: number;
  replies: number;
  createdAt: string | null;
}

export interface TraktCommentsPage {
  items: TraktCommentItem[];
  page: number;
  pageCount: number;
  totalCount: number;
}

interface TraktCommentDto {
  id?: number;
  comment?: string | null;
  spoiler?: boolean | null;
  review?: boolean | null;
  likes?: number | null;
  replies?: number | null;
  created_at?: string | null;
  user_rating?: number | null;
  user_stats?: { rating?: number | null } | null;
  user?: { username?: string | null; name?: string | null } | null;
}

interface TraktSearchIds {
  trakt?: number | null;
  slug?: string | null;
  imdb?: string | null;
}

interface TraktSearchDto {
  type?: string;
  movie?: { ids?: TraktSearchIds } | null;
  show?: { ids?: TraktSearchIds } | null;
}

function traktHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'User-Agent': appConfig.http.defaultUserAgent,
    'trakt-api-version': '2',
    'trakt-api-key': appConfig.metadata.trakt.clientId ?? '',
  };
}

/** A Trakt GET, retried once after about a second when Trakt answers 429. */
async function traktGet(url: string) {
  let response = await makeRequest(url, {
    timeout: TRAKT_COMMENTS_TIMEOUT,
    headers: traktHeaders(),
  });
  if (response.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    response = await makeRequest(url, {
      timeout: TRAKT_COMMENTS_TIMEOUT,
      headers: traktHeaders(),
      ignoreCooldown: true,
    });
  }
  return response;
}

/** The Trakt path id for a TMDB id: its IMDb id, else Trakt id, else slug. */
async function traktIdForTmdb(
  mediaType: 'movie' | 'show',
  tmdbId: string
): Promise<string | null> {
  const cacheKey = mediaType + ':tmdb:' + tmdbId;
  const cached = await traktCommentsIdCache.get(cacheKey);
  if (cached) return cached;
  const response = await traktGet(
    TRAKT_API_BASE_URL +
      '/search/tmdb/' +
      encodeURIComponent(tmdbId) +
      '?type=' +
      mediaType
  );
  if (!response.ok) {
    if (response.status === 404) return null;
    logger.warn(
      'Trakt TMDB lookup failed for ' +
        mediaType +
        ' ' +
        tmdbId +
        ': ' +
        response.status
    );
    throw new Error(
      'Trakt comments unavailable: TMDB lookup failed: ' + response.status
    );
  }
  const results = (await response.json()) as TraktSearchDto[];
  const match = Array.isArray(results)
    ? results.find((r) => r.type?.toLowerCase() === mediaType)
    : undefined;
  const ids = mediaType === 'movie' ? match?.movie?.ids : match?.show?.ids;
  const pathId = ids?.imdb || (ids?.trakt ? String(ids.trakt) : ids?.slug);
  if (!pathId) return null;
  await traktCommentsIdCache.set(cacheKey, pathId, TRAKT_COMMENTS_ID_CACHE_TTL);
  return pathId;
}

function normalizeComment(c: TraktCommentDto): TraktCommentItem | null {
  const raw = typeof c.comment === 'string' ? c.comment : '';
  if (!raw.trim() || typeof c.id !== 'number') return null;
  const username = c.user?.username?.trim() || null;
  const name = c.user?.name?.trim() || null;
  const rating = c.user_rating ?? c.user_stats?.rating ?? null;
  return {
    id: c.id,
    author: name ?? username ?? 'Trakt user',
    username,
    text: raw.replace(INLINE_SPOILER_TAGS, '').trim(),
    spoiler: Boolean(c.spoiler) || INLINE_SPOILER.test(raw),
    review: Boolean(c.review),
    rating: typeof rating === 'number' ? rating : null,
    likes: typeof c.likes === 'number' ? c.likes : 0,
    replies: typeof c.replies === 'number' ? c.replies : 0,
    createdAt: c.created_at ?? null,
  };
}

const wholeNumber = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0;

/**
 * The most-liked Trakt comments for a movie, a show, or one episode of a show.
 * A successful Trakt response with no comments is an empty page. Unconfigured
 * Trakt, a missing mapping, and Trakt's 404 throw so TMDB fallback can run.
 */
export async function getTraktComments(
  query: TraktCommentsQuery
): Promise<TraktCommentsPage> {
  const { getCachedReviews } = await import('../local-cache/store.js');
  return getCachedReviews(query, () => fetchTraktCommentsLive(query));
}

async function fetchTraktCommentsLive(
  query: TraktCommentsQuery
): Promise<TraktCommentsPage> {
  const page = Math.max(1, Math.floor(query.page ?? 1) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 50) || 50));
  if (!appConfig.metadata.trakt.clientId) {
    throw new Error('Trakt comments unavailable: missing client id');
  }
  const mediaType = query.mediaType === 'movie' ? 'movie' : 'show';
  const episodeLevel =
    mediaType === 'show' &&
    wholeNumber(query.season) &&
    wholeNumber(query.episode);

  let pathId = query.imdbId?.trim() || null;
  if (pathId && /^\d+$/.test(pathId)) pathId = 'tt' + pathId;
  if (!pathId && query.tmdbId != null && String(query.tmdbId).trim()) {
    pathId = await traktIdForTmdb(mediaType, String(query.tmdbId).trim());
  }
  if (!pathId) {
    throw new Error('Trakt comments unavailable: missing id');
  }

  const cacheKey = [
    mediaType,
    pathId,
    episodeLevel ? query.season : '-',
    episodeLevel ? query.episode : '-',
    page,
    limit,
  ].join('|');
  const cached = await traktCommentsCache.get(cacheKey);
  if (cached) return cached;

  const base =
    mediaType === 'movie'
      ? TRAKT_API_BASE_URL + '/movies/' + encodeURIComponent(pathId)
      : episodeLevel
        ? TRAKT_API_BASE_URL +
          '/shows/' +
          encodeURIComponent(pathId) +
          '/seasons/' +
          query.season +
          '/episodes/' +
          query.episode
        : TRAKT_API_BASE_URL + '/shows/' + encodeURIComponent(pathId);
  const response = await traktGet(
    base + '/comments/likes?page=' + page + '&limit=' + limit
  );
  if (response.status === 404) {
    throw new Error('Trakt comments unavailable: not found');
  }
  if (!response.ok) {
    throw new Error(
      'Trakt comments failed: ' + response.status + ' ' + response.statusText
    );
  }
  const body = (await response.json()) as TraktCommentDto[];
  const seen = new Set<number>();
  const items: TraktCommentItem[] = [];
  for (const dto of Array.isArray(body) ? body : []) {
    const item = normalizeComment(dto);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  const result: TraktCommentsPage = {
    items,
    page,
    pageCount:
      Number(response.headers.get('x-pagination-page-count')) ||
      (items.length ? page : 0),
    totalCount:
      Number(response.headers.get('x-pagination-item-count')) || items.length,
  };
  await traktCommentsCache.set(cacheKey, result, TRAKT_COMMENTS_CACHE_TTL);
  return result;
}
