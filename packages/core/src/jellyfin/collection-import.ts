/**
 * Public list and collection URLs a Home collection can be imported from.
 * Only TMDB lists and collections, Trakt lists, and MDBList lists are accepted.
 */

import { config as appConfig } from '../config/index.js';
import { makeRequest } from '../utils/http/index.js';
import type { UserData } from '../db/schemas.js';
import { TMDBMetadata } from '../metadata/tmdb.js';

export type ImportedCollectionKind =
  'tmdb-list' | 'tmdb-collection' | 'trakt-list' | 'mdblist';

export interface ParsedCollectionUrl {
  kind: ImportedCollectionKind;
  url: string;
  id: string;
  user?: string;
  slug?: string;
}

export interface ImportedTitle {
  type: 'movie' | 'series';
  tmdbId?: number;
  imdbId?: string;
  name: string;
  poster?: string;
  year?: string;
}

const TMDB_LIST = /(?:themoviedb\.org|tmdb\.org)\/list\/(\d+)/i;
const TMDB_COLLECTION = /(?:themoviedb\.org|tmdb\.org)\/collection\/(\d+)/i;
const TRAKT_USER_LIST = /trakt\.tv\/users\/([^/]+)\/lists\/([^/?#]+)/i;
const TRAKT_LIST = /trakt\.tv\/lists\/(\d+)/i;
const MDBLIST = /mdblist\.com\/lists\/([^/]+)\/([^/?#]+)/i;

function decodedPart(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function parseCollectionUrl(raw: string): ParsedCollectionUrl | null {
  const text = raw.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text.includes('://') ? text : `https://${text}`);
  } catch {
    return null;
  }
  const href = url.href;
  const list = href.match(TMDB_LIST);
  if (list) return { kind: 'tmdb-list', url: href, id: list[1]! };
  const collection = href.match(TMDB_COLLECTION);
  if (collection)
    return { kind: 'tmdb-collection', url: href, id: collection[1]! };
  const traktUser = href.match(TRAKT_USER_LIST);
  if (traktUser) {
    const user = decodedPart(traktUser[1]!);
    const slug = decodedPart(traktUser[2]!);
    if (!user || !slug) return null;
    return {
      kind: 'trakt-list',
      url: href,
      id: `${user}/${slug}`,
      user,
      slug,
    };
  }
  const trakt = href.match(TRAKT_LIST);
  if (trakt) return { kind: 'trakt-list', url: href, id: trakt[1]! };
  const mdb = href.match(MDBLIST);
  if (mdb) {
    const user = decodedPart(mdb[1]!);
    const slug = decodedPart(mdb[2]!);
    if (!user || !slug) return null;
    return {
      kind: 'mdblist',
      url: href,
      id: `${user}/${slug}`,
      user,
      slug,
    };
  }
  return null;
}

function tmdbAuth(userData: UserData) {
  return {
    accessToken:
      userData.tmdbAccessToken ||
      appConfig.metadata.tmdb.accessToken ||
      undefined,
    apiKey: userData.tmdbApiKey || appConfig.metadata.tmdb.apiKey || undefined,
  };
}

async function tmdbGet(path: string, userData: UserData): Promise<unknown> {
  const auth = tmdbAuth(userData);
  if (!auth.accessToken && !auth.apiKey)
    throw new Error('A TMDB key is needed to import this list');
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  if (auth.apiKey && !auth.accessToken)
    url.searchParams.set('api_key', auth.apiKey);
  const response = await makeRequest(url.href, {
    timeout: 15_000,
    headers: {
      accept: 'application/json',
      ...(auth.accessToken
        ? { authorization: `Bearer ${auth.accessToken}` }
        : {}),
    },
  });
  if (!response.ok) throw new Error('TMDB did not return this list');
  return response.json();
}

function tmdbTitle(item: {
  id?: number;
  title?: string;
  name?: string;
  media_type?: string;
  poster_path?: string | null;
  release_date?: string;
  first_air_date?: string;
}): ImportedTitle | null {
  if (!item?.id) return null;
  const series = item.media_type === 'tv' || (!item.title && !!item.name);
  return {
    type: series ? 'series' : 'movie',
    tmdbId: item.id,
    name: item.title || item.name || String(item.id),
    poster: item.poster_path
      ? `https://image.tmdb.org/t/p/w500${item.poster_path}`
      : undefined,
    year:
      (item.release_date || item.first_air_date || '').slice(0, 4) || undefined,
  };
}

async function fetchTmdb(
  parsed: ParsedCollectionUrl,
  userData: UserData
): Promise<{ name: string; titles: ImportedTitle[] }> {
  if (parsed.kind === 'tmdb-collection') {
    const body = (await tmdbGet(`/collection/${parsed.id}`, userData)) as {
      name?: string;
      parts?: Parameters<typeof tmdbTitle>[0][];
    };
    return {
      name: body.name || 'Collection',
      titles: (body.parts ?? [])
        .map((part) => tmdbTitle({ ...part, media_type: 'movie' }))
        .filter((title): title is ImportedTitle => !!title),
    };
  }
  // v3 lists are movies only. Current public lists, including mixed movie and
  // TV lists, are served by the v4 API. An empty v4 list is still that list.
  try {
    return await fetchTmdbV4List(parsed.id, userData);
  } catch (error) {
    // A later page that fails is not a missing legacy list.
    if (error instanceof TmdbListPageError) throw error;
    // Legacy movie lists still answer on the v3 endpoint.
  }
  const titles: ImportedTitle[] = [];
  let name = 'List';
  for (let page = 1; page <= 5; page++) {
    const body = (await tmdbGet(
      `/list/${parsed.id}?page=${page}`,
      userData
    )) as {
      name?: string;
      items?: Parameters<typeof tmdbTitle>[0][];
      total_pages?: number;
    };
    if (body.name) name = body.name;
    for (const item of body.items ?? []) {
      const title = tmdbTitle(item);
      if (title) titles.push(title);
    }
    if (!body.total_pages || page >= body.total_pages) break;
  }
  return { name, titles };
}

/** A v4 list that started loading and then failed on a later page. */
class TmdbListPageError extends Error {}

async function fetchTmdbV4List(
  id: string,
  userData: UserData
): Promise<{ name: string; titles: ImportedTitle[] }> {
  const auth = tmdbAuth(userData);
  if (!auth.accessToken && !auth.apiKey)
    throw new Error('A TMDB key is needed to import this list');
  const titles: ImportedTitle[] = [];
  let name = 'List';
  for (let page = 1; page <= 5; page++) {
    const url = new URL(`https://api.themoviedb.org/4/list/${id}`);
    url.searchParams.set('page', String(page));
    if (auth.apiKey && !auth.accessToken)
      url.searchParams.set('api_key', auth.apiKey);
    let response: Awaited<ReturnType<typeof makeRequest>>;
    try {
      response = await makeRequest(url.href, {
        timeout: 15_000,
        headers: {
          accept: 'application/json',
          ...(auth.accessToken
            ? { authorization: `Bearer ${auth.accessToken}` }
            : {}),
        },
      });
    } catch (error) {
      if (page > 1) throw new TmdbListPageError('TMDB did not return this list');
      throw error;
    }
    if (!response.ok) {
      if (page > 1) throw new TmdbListPageError('TMDB did not return this list');
      throw new Error('TMDB did not return this list');
    }
    const body = (await response.json()) as {
      name?: string;
      results?: Parameters<typeof tmdbTitle>[0][];
      total_pages?: number;
    };
    if (body.name) name = body.name;
    for (const item of body.results ?? []) {
      const title = tmdbTitle(item);
      if (title) titles.push(title);
    }
    if (!body.total_pages || page >= body.total_pages) break;
  }
  return { name, titles };
}

async function fetchTrakt(
  parsed: ParsedCollectionUrl
): Promise<{ name: string; titles: ImportedTitle[] }> {
  const clientId = appConfig.metadata.trakt.clientId;
  if (!clientId)
    throw new Error('A Trakt client ID is needed to import this list');
  const path = parsed.user
    ? `/users/${encodeURIComponent(parsed.user)}/lists/${encodeURIComponent(parsed.slug ?? '')}/items`
    : `/lists/${encodeURIComponent(parsed.id)}/items`;
  const response = await makeRequest(`https://api.trakt.tv${path}`, {
    timeout: 15_000,
    headers: {
      accept: 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': clientId,
    },
  });
  if (!response.ok) throw new Error('Trakt did not return this list');
  const rows = (await response.json()) as {
    type?: string;
    movie?: {
      title?: string;
      year?: number;
      ids?: { tmdb?: number; imdb?: string };
    };
    show?: {
      title?: string;
      year?: number;
      ids?: { tmdb?: number; imdb?: string };
    };
  }[];
  const titles: ImportedTitle[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const media = row.type === 'show' ? row.show : row.movie;
    if (!media?.title) continue;
    titles.push({
      type: row.type === 'show' ? 'series' : 'movie',
      tmdbId: media.ids?.tmdb,
      imdbId: media.ids?.imdb,
      name: media.title,
      year: media.year ? String(media.year) : undefined,
    });
  }
  return { name: parsed.slug || 'Trakt list', titles };
}

async function fetchMdbList(
  parsed: ParsedCollectionUrl
): Promise<{ name: string; titles: ImportedTitle[] }> {
  const response = await makeRequest(
    `https://mdblist.com/lists/${encodeURIComponent(parsed.user ?? '')}/${encodeURIComponent(parsed.slug ?? '')}/json`,
    {
      timeout: 15_000,
      headers: { accept: 'application/json' },
    }
  );
  if (!response.ok) throw new Error('MDBList did not return this list');
  const rows = (await response.json()) as {
    title?: string;
    imdb_id?: string;
    mediatype?: string;
    release_year?: number;
    poster?: string;
  }[];
  const titles: ImportedTitle[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row?.title) continue;
    titles.push({
      type: row.mediatype === 'show' ? 'series' : 'movie',
      imdbId: row.imdb_id,
      name: row.title,
      poster: row.poster,
      year: row.release_year ? String(row.release_year) : undefined,
    });
  }
  return { name: parsed.slug || 'MDBList', titles };
}

export async function fetchImportedCollection(
  raw: string,
  userData: UserData
): Promise<{
  name: string;
  kind: ImportedCollectionKind;
  titles: ImportedTitle[];
}> {
  const parsed = parseCollectionUrl(raw);
  if (!parsed) throw new Error('Paste a public TMDB, Trakt, or MDBList URL');
  const loaded =
    parsed.kind === 'trakt-list'
      ? await fetchTrakt(parsed)
      : parsed.kind === 'mdblist'
        ? await fetchMdbList(parsed)
        : await fetchTmdb(parsed, userData);
  return { ...loaded, kind: parsed.kind };
}

/** Kept so a missing TMDB client still fails with the same message. */
export function tmdbReady(userData: UserData): boolean {
  try {
    return !!new TMDBMetadata(tmdbAuth(userData));
  } catch {
    return false;
  }
}
