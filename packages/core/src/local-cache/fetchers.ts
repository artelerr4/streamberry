import { config as appConfig } from '../config/index.js';
import { makeRequest } from '../utils/http/request.js';
import { readBodyUpTo } from '../utils/http/safe-fetch.js';
import { createLogger } from '../logging/logger.js';
import { UPSTREAM_TIMEOUT_MS } from './config.js';

export interface CachedCommentItem {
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

export interface CachedCommentsPage {
  items: CachedCommentItem[];
  page: number;
  pageCount: number;
  totalCount: number;
}

export interface CachedCommentsQuery {
  mediaType: 'movie' | 'show';
  imdbId?: string | null;
  tmdbId?: string | number | null;
  season?: number | null;
  episode?: number | null;
  page?: number;
  limit?: number;
}

const logger = createLogger('local-cache');

export interface ImageFetchResult {
  body: Buffer;
  contentType: string | null;
}

export interface SubtitleFetchResult {
  body: string;
  contentType: string | null;
}

export interface MetadataFetcher {
  readonly id: string;
}

export interface ImageFetcher {
  readonly id: string;
  fetch(url: string, signal: AbortSignal): Promise<ImageFetchResult | null>;
}

export interface SubtitleFetcher {
  readonly id: string;
  fetch(url: string, signal: AbortSignal): Promise<SubtitleFetchResult | null>;
}

export interface ReviewsFetcher {
  readonly id: string;
  fetchTrakt(query: CachedCommentsQuery): Promise<CachedCommentsPage>;
  fetchTmdb(query: CachedCommentsQuery): Promise<CachedCommentsPage>;
}

export interface LocalCacheFetchers {
  images: ImageFetcher;
  subtitles: SubtitleFetcher;
  reviews: ReviewsFetcher;
}

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;

async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > max) return null;
  const { body, truncated } = await readBodyUpTo(res, max);
  if (truncated) return null;
  return body;
}

export const defaultImageFetcher: ImageFetcher = {
  id: 'http-image',
  async fetch(url, signal) {
    const res = await fetch(url, { signal, redirect: 'follow' });
    if (!res.ok) return null;
    const body = await readCapped(res, MAX_IMAGE_BYTES);
    if (!body) return null;
    return { body, contentType: res.headers.get('content-type') };
  },
};

export const defaultSubtitleFetcher: SubtitleFetcher = {
  id: 'http-subtitle',
  async fetch(url, signal) {
    const res = await fetch(url, { signal, redirect: 'follow' });
    if (!res.ok) return null;
    const body = await readCapped(res, MAX_SUBTITLE_BYTES);
    if (!body) return null;
    return {
      body: body.toString('utf8'),
      contentType: res.headers.get('content-type'),
    };
  },
};

function tmdbAuth(): {
  headers: Record<string, string>;
  apiKey: string | null;
} {
  const token = appConfig.metadata.tmdb.accessToken;
  const apiKey = appConfig.metadata.tmdb.apiKey;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': appConfig.http.defaultUserAgent,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { headers, apiKey: token ? null : apiKey };
}

function numericId(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (Math.imul(31, hash) + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) || 1;
}

interface TmdbReviewDto {
  id?: string;
  author?: string;
  content?: string;
  created_at?: string;
  author_details?: {
    username?: string;
    rating?: number | null;
  };
}

async function resolveTmdbId(
  query: CachedCommentsQuery
): Promise<string | null> {
  if (query.tmdbId != null && String(query.tmdbId).trim()) {
    return String(query.tmdbId).trim();
  }
  const imdb = query.imdbId?.trim();
  if (!imdb) return null;
  const imdbId = imdb.startsWith('tt') ? imdb : `tt${imdb}`;
  const { headers, apiKey } = tmdbAuth();
  if (!apiKey && !headers.Authorization) {
    throw new Error('TMDB reviews unavailable: missing credentials');
  }
  const url = new URL(`https://api.themoviedb.org/3/find/${imdbId}`);
  url.searchParams.set('external_source', 'imdb_id');
  if (apiKey) url.searchParams.set('api_key', apiKey);
  const response = await makeRequest(url.toString(), {
    timeout: UPSTREAM_TIMEOUT_MS,
    headers,
  });
  if (!response.ok) {
    throw new Error(`TMDB find failed: ${response.status}`);
  }
  const body = (await response.json()) as {
    movie_results?: { id?: number }[];
    tv_results?: { id?: number }[];
  };
  const hit =
    query.mediaType === 'movie'
      ? body.movie_results?.[0]?.id
      : body.tv_results?.[0]?.id;
  return hit ? String(hit) : null;
}

export async function fetchTmdbReviews(
  query: CachedCommentsQuery
): Promise<CachedCommentsPage> {
  const page = Math.max(1, Math.floor(query.page ?? 1) || 1);
  const empty: CachedCommentsPage = {
    items: [],
    page,
    pageCount: 0,
    totalCount: 0,
  };
  const { headers, apiKey } = tmdbAuth();
  if (!apiKey && !headers.Authorization) {
    throw new Error('TMDB reviews unavailable: missing credentials');
  }
  const tmdbId = await resolveTmdbId(query);
  // A successful find with no match is a cacheable empty page. Transport and
  // HTTP errors throw from resolveTmdbId so they are not stored as misses.
  if (!tmdbId) return empty;
  const kind = query.mediaType === 'movie' ? 'movie' : 'tv';
  const episodeLevel =
    kind === 'tv' &&
    typeof query.season === 'number' &&
    typeof query.episode === 'number';
  const path = episodeLevel
    ? `https://api.themoviedb.org/3/tv/${tmdbId}/season/${query.season}/episode/${query.episode}/reviews`
    : `https://api.themoviedb.org/3/${kind}/${tmdbId}/reviews`;
  const url = new URL(path);
  url.searchParams.set('page', String(page));
  if (apiKey) url.searchParams.set('api_key', apiKey);
  const response = await makeRequest(url.toString(), {
    timeout: UPSTREAM_TIMEOUT_MS,
    headers,
  });
  if (!response.ok) {
    if (response.status === 404) return empty;
    logger.warn(`TMDB reviews failed: ${response.status}`);
    throw new Error(`TMDB reviews failed: ${response.status}`);
  }
  const body = (await response.json()) as {
    results?: TmdbReviewDto[];
    total_pages?: number;
    total_results?: number;
  };
  const items = (body.results ?? [])
    .filter((r) => typeof r.content === 'string' && r.content.trim())
    .map((r) => {
      const author =
        r.author?.trim() || r.author_details?.username || 'TMDB user';
      return {
        id: numericId(String(r.id ?? author + r.created_at)),
        author,
        username: r.author_details?.username ?? null,
        text: r.content!.trim(),
        spoiler: false,
        review: true,
        rating:
          typeof r.author_details?.rating === 'number'
            ? r.author_details.rating
            : null,
        likes: 0,
        replies: 0,
        createdAt: r.created_at ?? null,
      };
    });
  return {
    items,
    page,
    pageCount: body.total_pages ?? (items.length ? page : 0),
    totalCount: body.total_results ?? items.length,
  };
}

let fetchers: LocalCacheFetchers | null = null;

export function getLocalCacheFetchers(): LocalCacheFetchers {
  if (!fetchers) {
    fetchers = {
      images: defaultImageFetcher,
      subtitles: defaultSubtitleFetcher,
      reviews: {
        id: 'trakt-tmdb-reviews',
        fetchTrakt: async () => {
          throw new Error('Trakt fetcher is bound by metadata/trakt');
        },
        fetchTmdb: fetchTmdbReviews,
      },
    };
  }
  return fetchers;
}

export function setLocalCacheFetchers(
  next: Partial<LocalCacheFetchers> | null
): void {
  if (!next) {
    fetchers = null;
    return;
  }
  const current = getLocalCacheFetchers();
  fetchers = {
    images: next.images ?? current.images,
    subtitles: next.subtitles ?? current.subtitles,
    reviews: next.reviews ?? current.reviews,
  };
}
