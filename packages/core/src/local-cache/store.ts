import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import { getDb } from '../db/db.js';
import type { ParsedMeta, Subtitle } from '../db/schemas.js';
import { createLogger } from '../logging/logger.js';
import {
  ASSET_FRESH_MS,
  METADATA_FRESH_MS,
  REVIEWS_FRESH_MS,
  UPSTREAM_TIMEOUT_MS,
} from './config.js';
import { readBlob, urlHash, writeBlobAtomic } from './blob-store.js';
import {
  getLocalCacheFetchers,
  type CachedCommentsPage,
  type CachedCommentsQuery,
} from './fetchers.js';
import { staleWhileRevalidate } from './swr.js';
import { withTimeout } from './timeout.js';

const logger = createLogger('local-cache');

function ready(): boolean {
  try {
    getDb();
    return true;
  } catch {
    return false;
  }
}

/**
 * Metadata is stored as the upstream addon payload, scoped to a configuration
 * so one user's addon response cannot be served to another. Poster-service
 * URLs, discover links, and processed streams are applied after lookup.
 */
export function metadataCacheKey(type: string, id: string, scope = ''): string {
  return `v2|${scope}|${type}|${id}`;
}

export function reviewsCacheKey(
  query: CachedCommentsQuery,
  source: string
): string {
  const page = Math.max(1, Math.floor(query.page ?? 1) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 50) || 50));
  return [
    source,
    query.mediaType,
    query.imdbId ?? '',
    query.tmdbId ?? '',
    query.season ?? '-',
    query.episode ?? '-',
    page,
    limit,
  ].join('|');
}

export function subtitleListKey(
  type: string,
  id: string,
  extras?: string,
  scope = ''
): string {
  return `list|v2|${scope}|${type}|${id}|${extras ?? ''}`;
}

interface CachedMetaPayload {
  v: 2;
  meta: ParsedMeta;
  instanceId?: string;
}

function parseCachedMetaPayload(payload: string): CachedMetaPayload | null {
  const parsed = JSON.parse(payload) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.v === 2 && parsed.meta && typeof parsed.meta === 'object') {
    return {
      v: 2,
      meta: parsed.meta as ParsedMeta,
      instanceId:
        typeof parsed.instanceId === 'string' ? parsed.instanceId : undefined,
    };
  }
  if (typeof parsed.id === 'string') {
    return { v: 2, meta: parsed as unknown as ParsedMeta };
  }
  return null;
}

export function subtitleBodyKey(url: string): string {
  return `body|${urlHash(url)}`;
}

async function rememberArtwork(
  meta: ParsedMeta,
  mediaId: string
): Promise<void> {
  const now = Date.now();
  const pairs: [string | null | undefined, string][] = [
    [meta.poster, 'poster'],
    [meta.background, 'backdrop'],
    [meta.logo, 'logo'],
  ];
  for (const video of meta.videos ?? []) {
    if (video?.thumbnail) pairs.push([video.thumbnail, 'still']);
  }
  for (const [url, kind] of pairs) {
    if (!url || !/^https?:\/\//i.test(url)) continue;
    const hash = urlHash(url);
    const existing = await LocalCacheRepository.getAsset(hash);
    if (existing) continue;
    await LocalCacheRepository.putAsset({
      urlHash: hash,
      sourceUrl: url,
      kind,
      mediaId,
      contentHash: null,
      contentType: null,
      byteSize: 0,
      diskPath: null,
      fetchedAt: now,
      lastAccessAt: now,
      pinned: false,
    });
  }
}

export async function readCachedMeta(
  type: string,
  id: string,
  scope = ''
): Promise<{
  value: ParsedMeta;
  fetchedAt: number;
  instanceId?: string;
} | null> {
  if (!ready()) return null;
  const readKey = async (key: string) => {
    const row = await LocalCacheRepository.getMetadata(key);
    if (!row) return null;
    try {
      const payload = parseCachedMetaPayload(row.payload);
      if (!payload) return null;
      void LocalCacheRepository.touchMetadata(row.cacheKey, Date.now()).catch(
        () => undefined
      );
      return {
        value: payload.meta,
        fetchedAt: row.fetchedAt,
        instanceId: payload.instanceId,
      };
    } catch {
      return null;
    }
  };
  const scoped = await readKey(metadataCacheKey(type, id, scope));
  if (scoped || !scope) return scoped;
  // Admin warming stores canonical metadata without a user scope.
  return readKey(metadataCacheKey(type, id, ''));
}

export async function writeCachedMeta(
  type: string,
  id: string,
  meta: ParsedMeta,
  source = 'addon',
  options?: { scope?: string; instanceId?: string }
): Promise<void> {
  if (!ready()) return;
  const now = Date.now();
  const payload: CachedMetaPayload = {
    v: 2,
    meta,
    instanceId: options?.instanceId,
  };
  await LocalCacheRepository.putMetadata({
    cacheKey: metadataCacheKey(type, id, options?.scope ?? ''),
    mediaType: type,
    mediaId: id,
    payload: JSON.stringify(payload),
    source,
    fetchedAt: now,
    expiresAt: now + METADATA_FRESH_MS,
    lastAccessAt: now,
    pinned: false,
  });
  await rememberArtwork(meta, id).catch(() => undefined);
}

export async function withCachedMetaResponse<
  T extends { data: ParsedMeta | null },
>(type: string, id: string, live: () => Promise<T>, scope = ''): Promise<T> {
  const cached = await readCachedMeta(type, id, scope).catch(() => null);
  const runLive = async () => {
    const result = await live();
    if (result.data)
      await writeCachedMeta(type, id, result.data, 'addon', { scope });
    return result;
  };

  if (cached && Date.now() - cached.fetchedAt < METADATA_FRESH_MS) {
    return { data: cached.value } as T;
  }

  if (cached) {
    void withTimeout(
      () => runLive(),
      UPSTREAM_TIMEOUT_MS,
      `meta:${type}:${id}`
    ).catch((error) => {
      logger.debug(
        {
          type,
          id,
          err: error instanceof Error ? error.message : String(error),
        },
        'meta revalidate failed; keeping stale'
      );
    });
    return { data: cached.value } as T;
  }

  try {
    return await runLive();
  } catch (error) {
    logger.debug(
      {
        type,
        id,
        err: error instanceof Error ? error.message : String(error),
      },
      'meta fetch failed with empty cache'
    );
    return { data: null } as T;
  }
}

export async function serveCachedMeta<
  T extends {
    success: boolean;
    data: ParsedMeta | null;
    errors: unknown;
    instanceId?: string;
  },
>(
  type: string,
  id: string,
  live: () => Promise<T>,
  finish: (meta: ParsedMeta, info: { instanceId?: string }) => Promise<T>,
  scope = ''
): Promise<T> {
  const cached = await readCachedMeta(type, id, scope).catch(() => null);

  const runLive = async (): Promise<T> => {
    const result = await live();
    if (result.data) {
      await writeCachedMeta(type, id, result.data, 'addon', {
        scope,
        instanceId: result.instanceId,
      }).catch(() => undefined);
    }
    return result;
  };

  if (cached && Date.now() - cached.fetchedAt < METADATA_FRESH_MS) {
    return finish(cached.value, { instanceId: cached.instanceId });
  }

  if (cached) {
    void withTimeout(
      () => runLive(),
      Math.max(UPSTREAM_TIMEOUT_MS, 8000),
      `meta:${type}:${id}`
    ).catch((error) => {
      logger.debug(
        {
          type,
          id,
          err: error instanceof Error ? error.message : String(error),
        },
        'meta revalidate failed; keeping stale'
      );
    });
    return finish(cached.value, { instanceId: cached.instanceId });
  }

  try {
    const result = await runLive();
    if (result.data) {
      return finish(result.data, { instanceId: result.instanceId });
    }
    return result;
  } catch (error) {
    logger.warn(
      {
        type,
        id,
        err: error instanceof Error ? error.message : String(error),
      },
      'meta fetch failed'
    );
    return { success: false, data: null, errors: [] } as unknown as T;
  }
}

export async function getCachedImage(
  url: string,
  kind = 'poster',
  mediaId?: string | null
): Promise<{ body: Buffer; contentType: string } | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  const hash = urlHash(url);
  if (ready()) {
    const row = await LocalCacheRepository.getAsset(hash).catch(() => null);
    if (row?.diskPath) {
      const body = await readBlob(row.diskPath);
      if (body) {
        void LocalCacheRepository.touchAsset(hash, Date.now()).catch(
          () => undefined
        );
        if (Date.now() - row.fetchedAt < ASSET_FRESH_MS) {
          return {
            body,
            contentType: row.contentType || 'application/octet-stream',
          };
        }
        void fetchAndStoreImage(url, kind, mediaId).catch(() => undefined);
        return {
          body,
          contentType: row.contentType || 'application/octet-stream',
        };
      }
    }
  }

  try {
    return await fetchAndStoreImage(url, kind, mediaId);
  } catch (error) {
    logger.debug(
      { url, err: error instanceof Error ? error.message : String(error) },
      'image fetch failed'
    );
    if (ready()) {
      const row = await LocalCacheRepository.getAsset(hash).catch(() => null);
      if (row?.diskPath) {
        const body = await readBlob(row.diskPath);
        if (body) {
          return {
            body,
            contentType: row.contentType || 'application/octet-stream',
          };
        }
      }
    }
    return null;
  }
}

async function fetchAndStoreImage(
  url: string,
  kind: string,
  mediaId?: string | null
): Promise<{ body: Buffer; contentType: string } | null> {
  const fetched = await withTimeout(
    (signal) => getLocalCacheFetchers().images.fetch(url, signal),
    UPSTREAM_TIMEOUT_MS,
    `image:${url}`
  );
  if (!fetched) return null;
  const stored = await writeBlobAtomic(fetched.body);
  if (ready()) {
    const now = Date.now();
    await LocalCacheRepository.putAsset({
      urlHash: urlHash(url),
      sourceUrl: url,
      kind,
      mediaId: mediaId ?? null,
      contentHash: stored.contentHash,
      contentType: fetched.contentType,
      byteSize: stored.byteSize,
      diskPath: stored.diskPath,
      fetchedAt: now,
      lastAccessAt: now,
      pinned: false,
    }).catch(() => undefined);
  }
  return {
    body: fetched.body,
    contentType: fetched.contentType || 'application/octet-stream',
  };
}

export async function getCachedSubtitleBody(
  url: string,
  mediaId?: string | null
): Promise<{ body: string; contentType: string | null } | null> {
  const key = subtitleBodyKey(url);
  if (ready()) {
    const row =
      (await LocalCacheRepository.getSubtitle(key).catch(() => null)) ??
      (await LocalCacheRepository.getSubtitleByUrl(url).catch(() => null));
    if (row?.diskPath) {
      const buf = await readBlob(row.diskPath);
      if (buf) {
        void LocalCacheRepository.touchSubtitle(row.cacheKey, Date.now()).catch(
          () => undefined
        );
        return { body: buf.toString('utf8'), contentType: row.format };
      }
    }
  }
  try {
    const fetched = await withTimeout(
      (signal) => getLocalCacheFetchers().subtitles.fetch(url, signal),
      UPSTREAM_TIMEOUT_MS,
      `subtitle:${url}`
    );
    if (!fetched) {
      return null;
    }
    const stored = await writeBlobAtomic(Buffer.from(fetched.body, 'utf8'));
    if (ready()) {
      const now = Date.now();
      await LocalCacheRepository.putSubtitle({
        cacheKey: key,
        sourceUrl: url,
        mediaId: mediaId ?? null,
        language: null,
        format: fetched.contentType,
        contentHash: stored.contentHash,
        diskPath: stored.diskPath,
        byteSize: stored.byteSize,
        payload: null,
        fetchedAt: now,
        lastAccessAt: now,
        pinned: false,
      }).catch(() => undefined);
    }
    return fetched;
  } catch (error) {
    logger.debug(
      { url, err: error instanceof Error ? error.message : String(error) },
      'subtitle fetch failed'
    );
    return null;
  }
}

export async function readCachedSubtitleList(
  type: string,
  id: string,
  extras?: string,
  scope = ''
): Promise<{ value: Subtitle[]; fetchedAt: number } | null> {
  if (!ready()) return null;
  const row = await LocalCacheRepository.getSubtitle(
    subtitleListKey(type, id, extras, scope)
  );
  if (!row?.payload) return null;
  try {
    return {
      value: JSON.parse(row.payload) as Subtitle[],
      fetchedAt: row.fetchedAt,
    };
  } catch {
    return null;
  }
}

export async function writeCachedSubtitleList(
  type: string,
  id: string,
  extras: string | undefined,
  subtitles: Subtitle[],
  scope = ''
): Promise<void> {
  if (!ready()) return;
  const now = Date.now();
  await LocalCacheRepository.putSubtitle({
    cacheKey: subtitleListKey(type, id, extras, scope),
    sourceUrl: '',
    mediaId: id,
    language: null,
    format: 'json',
    contentHash: null,
    diskPath: null,
    byteSize: 0,
    payload: JSON.stringify(subtitles),
    fetchedAt: now,
    lastAccessAt: now,
    pinned: false,
  });
}

export async function serveCachedSubtitles<
  T extends { data: Subtitle[]; errors?: unknown[]; partial?: boolean },
>(
  type: string,
  id: string,
  extras: string | undefined,
  live: () => Promise<T>,
  scope = ''
): Promise<T> {
  const cached = await readCachedSubtitleList(type, id, extras, scope).catch(
    () => null
  );
  const runLive = async () => {
    const result = await live();
    if (result.data?.length && !result.partial) {
      await writeCachedSubtitleList(type, id, extras, result.data, scope).catch(
        () => undefined
      );
    }
    return result;
  };
  if (cached && Date.now() - cached.fetchedAt < METADATA_FRESH_MS) {
    return { success: true, data: cached.value, errors: [] } as unknown as T;
  }
  if (cached) {
    void runLive().catch(() => undefined);
    return { success: true, data: cached.value, errors: [] } as unknown as T;
  }
  try {
    const result = await runLive();
    if (result.data?.length) return result;
    return result;
  } catch {
    return { success: true, data: [], errors: [] } as unknown as T;
  }
}

export async function getCachedReviews(
  query: CachedCommentsQuery,
  liveTrakt: () => Promise<CachedCommentsPage>
): Promise<CachedCommentsPage> {
  const empty: CachedCommentsPage = {
    items: [],
    page: Math.max(1, Math.floor(query.page ?? 1) || 1),
    pageCount: 0,
    totalCount: 0,
  };
  const traktKey = reviewsCacheKey(query, 'trakt');
  const tmdbKey = reviewsCacheKey(query, 'tmdb');

  const read = async (key: string) => {
    if (!ready()) return null;
    const row = await LocalCacheRepository.getReviews(key);
    if (!row) return null;
    try {
      void LocalCacheRepository.touchReviews(key, Date.now()).catch(
        () => undefined
      );
      return {
        value: JSON.parse(row.payload) as CachedCommentsPage,
        fetchedAt: row.fetchedAt,
      };
    } catch {
      return null;
    }
  };

  const write = async (
    key: string,
    source: string,
    page: CachedCommentsPage
  ) => {
    if (!ready()) return;
    const now = Date.now();
    const mediaId = String(query.imdbId || query.tmdbId || '');
    await LocalCacheRepository.putReviews({
      cacheKey: key,
      mediaType: query.mediaType,
      mediaId,
      source,
      payload: JSON.stringify(page),
      fetchedAt: now,
      expiresAt: now + REVIEWS_FRESH_MS,
      lastAccessAt: now,
      pinned: false,
    });
  };

  const cachedTrakt = await read(traktKey);
  if (cachedTrakt && Date.now() - cachedTrakt.fetchedAt < REVIEWS_FRESH_MS) {
    return cachedTrakt.value;
  }
  if (cachedTrakt) {
    void withTimeout(
      () => liveTrakt(),
      UPSTREAM_TIMEOUT_MS,
      `reviews:${traktKey}`
    )
      .then((value) => write(traktKey, 'trakt', value))
      .catch((error) => {
        logger.debug(
          { err: error instanceof Error ? error.message : String(error) },
          'trakt comments revalidate failed; keeping stale'
        );
      });
    return cachedTrakt.value;
  }

  try {
    const trakt = await withTimeout(
      () => liveTrakt(),
      UPSTREAM_TIMEOUT_MS,
      `reviews:${traktKey}`
    );
    // Successful Trakt pages, including a real empty page, skip TMDB. Throws
    // from unconfigured Trakt, missing ids, 404s, and transport errors fall
    // through to the TMDB fallback below.
    await write(traktKey, 'trakt', trakt);
    return trakt;
  } catch (error) {
    logger.debug(
      { err: error instanceof Error ? error.message : String(error) },
      'trakt comments failed'
    );
  }

  try {
    const tmdb = await staleWhileRevalidate({
      key: tmdbKey,
      freshMs: REVIEWS_FRESH_MS,
      timeoutMs: UPSTREAM_TIMEOUT_MS,
      read: () => read(tmdbKey),
      write: (value) => write(tmdbKey, 'tmdb', value),
      fetch: async () => getLocalCacheFetchers().reviews.fetchTmdb(query),
      empty: empty,
    });
    if (tmdb.items.length > 0) return tmdb;
  } catch (error) {
    logger.debug(
      { err: error instanceof Error ? error.message : String(error) },
      'tmdb reviews fallback failed'
    );
  }

  const cachedTmdb = await read(tmdbKey);
  if (cachedTmdb) return cachedTmdb.value;
  return empty;
}

export { METADATA_FRESH_MS };
