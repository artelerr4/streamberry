import { getDb } from '../db.js';
import { sql } from '../sql.js';

export interface MetadataCacheRow {
  cacheKey: string;
  mediaType: string;
  mediaId: string;
  payload: string;
  source: string | null;
  fetchedAt: number;
  expiresAt: number;
  lastAccessAt: number;
  pinned: boolean;
}

export interface AssetCacheRow {
  urlHash: string;
  sourceUrl: string;
  kind: string;
  mediaId: string | null;
  contentHash: string | null;
  contentType: string | null;
  byteSize: number;
  diskPath: string | null;
  fetchedAt: number;
  lastAccessAt: number;
  pinned: boolean;
}

export interface SubtitleCacheRow {
  cacheKey: string;
  sourceUrl: string;
  mediaId: string | null;
  language: string | null;
  format: string | null;
  contentHash: string | null;
  diskPath: string | null;
  byteSize: number;
  payload: string | null;
  fetchedAt: number;
  lastAccessAt: number;
  pinned: boolean;
}

export interface ReviewsCacheRow {
  cacheKey: string;
  mediaType: string;
  mediaId: string;
  source: string;
  payload: string;
  fetchedAt: number;
  expiresAt: number;
  lastAccessAt: number;
  pinned: boolean;
}

interface MetaDbRow {
  cache_key: string;
  media_type: string;
  media_id: string;
  payload: string;
  source: string | null;
  fetched_at: number | string;
  expires_at: number | string;
  last_access_at: number | string;
  pinned: number | string;
  [k: string]: unknown;
}

interface AssetDbRow {
  url_hash: string;
  source_url: string;
  kind: string;
  media_id: string | null;
  content_hash: string | null;
  content_type: string | null;
  byte_size: number | string;
  disk_path: string | null;
  fetched_at: number | string;
  last_access_at: number | string;
  pinned: number | string;
  [k: string]: unknown;
}

interface SubDbRow {
  cache_key: string;
  source_url: string;
  media_id: string | null;
  language: string | null;
  format: string | null;
  content_hash: string | null;
  disk_path: string | null;
  byte_size: number | string;
  payload: string | null;
  fetched_at: number | string;
  last_access_at: number | string;
  pinned: number | string;
  [k: string]: unknown;
}

interface ReviewDbRow {
  cache_key: string;
  media_type: string;
  media_id: string;
  source: string;
  payload: string;
  fetched_at: number | string;
  expires_at: number | string;
  last_access_at: number | string;
  pinned: number | string;
  [k: string]: unknown;
}

const flag = (v: number | string) => Number(v) !== 0;

function metaFrom(r: MetaDbRow): MetadataCacheRow {
  return {
    cacheKey: r.cache_key,
    mediaType: r.media_type,
    mediaId: r.media_id,
    payload: r.payload,
    source: r.source,
    fetchedAt: Number(r.fetched_at),
    expiresAt: Number(r.expires_at),
    lastAccessAt: Number(r.last_access_at),
    pinned: flag(r.pinned),
  };
}

function assetFrom(r: AssetDbRow): AssetCacheRow {
  return {
    urlHash: r.url_hash,
    sourceUrl: r.source_url,
    kind: r.kind,
    mediaId: r.media_id,
    contentHash: r.content_hash,
    contentType: r.content_type,
    byteSize: Number(r.byte_size),
    diskPath: r.disk_path,
    fetchedAt: Number(r.fetched_at),
    lastAccessAt: Number(r.last_access_at),
    pinned: flag(r.pinned),
  };
}

function subFrom(r: SubDbRow): SubtitleCacheRow {
  return {
    cacheKey: r.cache_key,
    sourceUrl: r.source_url,
    mediaId: r.media_id,
    language: r.language,
    format: r.format,
    contentHash: r.content_hash,
    diskPath: r.disk_path,
    byteSize: Number(r.byte_size),
    payload: r.payload,
    fetchedAt: Number(r.fetched_at),
    lastAccessAt: Number(r.last_access_at),
    pinned: flag(r.pinned),
  };
}

function reviewFrom(r: ReviewDbRow): ReviewsCacheRow {
  return {
    cacheKey: r.cache_key,
    mediaType: r.media_type,
    mediaId: r.media_id,
    source: r.source,
    payload: r.payload,
    fetchedAt: Number(r.fetched_at),
    expiresAt: Number(r.expires_at),
    lastAccessAt: Number(r.last_access_at),
    pinned: flag(r.pinned),
  };
}

export const LocalCacheRepository = {
  async getMetadata(cacheKey: string): Promise<MetadataCacheRow | null> {
    const row = await getDb().maybeOne<MetaDbRow>(
      sql`SELECT * FROM media_metadata_cache WHERE cache_key = ${cacheKey}`
    );
    return row ? metaFrom(row) : null;
  },

  async putMetadata(row: MetadataCacheRow): Promise<void> {
    await getDb().exec(sql`
      INSERT INTO media_metadata_cache (
        cache_key, media_type, media_id, payload, source,
        fetched_at, expires_at, last_access_at, pinned
      ) VALUES (
        ${row.cacheKey}, ${row.mediaType}, ${row.mediaId}, ${row.payload},
        ${row.source}, ${row.fetchedAt}, ${row.expiresAt}, ${row.lastAccessAt},
        ${row.pinned ? 1 : 0}
      )
      ON CONFLICT (cache_key) DO UPDATE SET
        media_type = excluded.media_type,
        media_id = excluded.media_id,
        payload = excluded.payload,
        source = excluded.source,
        fetched_at = excluded.fetched_at,
        expires_at = excluded.expires_at,
        last_access_at = excluded.last_access_at,
        pinned = CASE
          WHEN media_metadata_cache.pinned = 1 THEN 1
          ELSE excluded.pinned
        END
    `);
  },

  async touchMetadata(cacheKey: string, at: number): Promise<void> {
    await getDb().exec(
      sql`UPDATE media_metadata_cache SET last_access_at = ${at} WHERE cache_key = ${cacheKey}`
    );
  },

  async getAsset(urlHash: string): Promise<AssetCacheRow | null> {
    const row = await getDb().maybeOne<AssetDbRow>(
      sql`SELECT * FROM media_asset_cache WHERE url_hash = ${urlHash}`
    );
    return row ? assetFrom(row) : null;
  },

  async putAsset(row: AssetCacheRow): Promise<void> {
    await getDb().exec(sql`
      INSERT INTO media_asset_cache (
        url_hash, source_url, kind, media_id, content_hash, content_type,
        byte_size, disk_path, fetched_at, last_access_at, pinned
      ) VALUES (
        ${row.urlHash}, ${row.sourceUrl}, ${row.kind}, ${row.mediaId},
        ${row.contentHash}, ${row.contentType}, ${row.byteSize}, ${row.diskPath},
        ${row.fetchedAt}, ${row.lastAccessAt}, ${row.pinned ? 1 : 0}
      )
      ON CONFLICT (url_hash) DO UPDATE SET
        source_url = excluded.source_url,
        kind = excluded.kind,
        media_id = COALESCE(media_asset_cache.media_id, excluded.media_id),
        content_hash = excluded.content_hash,
        content_type = excluded.content_type,
        byte_size = excluded.byte_size,
        disk_path = excluded.disk_path,
        fetched_at = excluded.fetched_at,
        last_access_at = excluded.last_access_at,
        pinned = CASE
          WHEN media_asset_cache.pinned = 1 THEN 1
          ELSE excluded.pinned
        END
    `);
  },

  async touchAsset(urlHash: string, at: number): Promise<void> {
    await getDb().exec(
      sql`UPDATE media_asset_cache SET last_access_at = ${at} WHERE url_hash = ${urlHash}`
    );
  },

  async getSubtitle(cacheKey: string): Promise<SubtitleCacheRow | null> {
    const row = await getDb().maybeOne<SubDbRow>(
      sql`SELECT * FROM subtitle_cache WHERE cache_key = ${cacheKey}`
    );
    return row ? subFrom(row) : null;
  },

  async getSubtitleByUrl(sourceUrl: string): Promise<SubtitleCacheRow | null> {
    const row = await getDb().maybeOne<SubDbRow>(
      sql`SELECT * FROM subtitle_cache WHERE source_url = ${sourceUrl} AND disk_path IS NOT NULL LIMIT 1`
    );
    return row ? subFrom(row) : null;
  },

  async putSubtitle(row: SubtitleCacheRow): Promise<void> {
    await getDb().exec(sql`
      INSERT INTO subtitle_cache (
        cache_key, source_url, media_id, language, format, content_hash,
        disk_path, byte_size, payload, fetched_at, last_access_at, pinned
      ) VALUES (
        ${row.cacheKey}, ${row.sourceUrl}, ${row.mediaId}, ${row.language},
        ${row.format}, ${row.contentHash}, ${row.diskPath}, ${row.byteSize},
        ${row.payload}, ${row.fetchedAt}, ${row.lastAccessAt},
        ${row.pinned ? 1 : 0}
      )
      ON CONFLICT (cache_key) DO UPDATE SET
        source_url = excluded.source_url,
        media_id = COALESCE(excluded.media_id, subtitle_cache.media_id),
        language = excluded.language,
        format = excluded.format,
        content_hash = excluded.content_hash,
        disk_path = excluded.disk_path,
        byte_size = excluded.byte_size,
        payload = excluded.payload,
        fetched_at = excluded.fetched_at,
        last_access_at = excluded.last_access_at,
        pinned = CASE
          WHEN subtitle_cache.pinned = 1 THEN 1
          ELSE excluded.pinned
        END
    `);
  },

  async touchSubtitle(cacheKey: string, at: number): Promise<void> {
    await getDb().exec(
      sql`UPDATE subtitle_cache SET last_access_at = ${at} WHERE cache_key = ${cacheKey}`
    );
  },

  async getReviews(cacheKey: string): Promise<ReviewsCacheRow | null> {
    const row = await getDb().maybeOne<ReviewDbRow>(
      sql`SELECT * FROM media_reviews_cache WHERE cache_key = ${cacheKey}`
    );
    return row ? reviewFrom(row) : null;
  },

  async putReviews(row: ReviewsCacheRow): Promise<void> {
    await getDb().exec(sql`
      INSERT INTO media_reviews_cache (
        cache_key, media_type, media_id, source, payload,
        fetched_at, expires_at, last_access_at, pinned
      ) VALUES (
        ${row.cacheKey}, ${row.mediaType}, ${row.mediaId}, ${row.source},
        ${row.payload}, ${row.fetchedAt}, ${row.expiresAt}, ${row.lastAccessAt},
        ${row.pinned ? 1 : 0}
      )
      ON CONFLICT (cache_key) DO UPDATE SET
        media_type = excluded.media_type,
        media_id = excluded.media_id,
        source = excluded.source,
        payload = excluded.payload,
        fetched_at = excluded.fetched_at,
        expires_at = excluded.expires_at,
        last_access_at = excluded.last_access_at,
        pinned = CASE
          WHEN media_reviews_cache.pinned = 1 THEN 1
          ELSE excluded.pinned
        END
    `);
  },

  async touchReviews(cacheKey: string, at: number): Promise<void> {
    await getDb().exec(
      sql`UPDATE media_reviews_cache SET last_access_at = ${at} WHERE cache_key = ${cacheKey}`
    );
  },

  async pinMedia(mediaId: string): Promise<void> {
    const db = getDb();
    await db.exec(
      sql`UPDATE media_metadata_cache SET pinned = 1 WHERE media_id = ${mediaId}`
    );
    await db.exec(
      sql`UPDATE media_asset_cache SET pinned = 1 WHERE media_id = ${mediaId}`
    );
    await db.exec(
      sql`UPDATE subtitle_cache SET pinned = 1 WHERE media_id = ${mediaId}`
    );
    await db.exec(
      sql`UPDATE media_reviews_cache SET pinned = 1 WHERE media_id = ${mediaId}`
    );
  },

  async watchedMediaIds(): Promise<Set<string>> {
    try {
      const rows = await getDb().query<{ base_id: string }>(
        sql`SELECT DISTINCT base_id FROM watch_state WHERE played = 1 OR favorite = 1 OR play_count > 0`
      );
      return new Set(rows.map((r) => r.base_id).filter(Boolean));
    } catch {
      return new Set();
    }
  },

  async stats(): Promise<{
    metadata: number;
    assets: number;
    subtitles: number;
    reviews: number;
    assetBytes: number;
    subtitleBytes: number;
    pinned: number;
  }> {
    const db = getDb();
    const metadata = await db.count(
      sql`SELECT COUNT(*) FROM media_metadata_cache`
    );
    const assets = await db.count(sql`SELECT COUNT(*) FROM media_asset_cache`);
    const subtitles = await db.count(sql`SELECT COUNT(*) FROM subtitle_cache`);
    const reviews = await db.count(
      sql`SELECT COUNT(*) FROM media_reviews_cache`
    );
    const assetBytes = await db.count(
      sql`SELECT COALESCE(SUM(byte_size), 0) FROM media_asset_cache`
    );
    const subtitleBytes = await db.count(
      sql`SELECT COALESCE(SUM(byte_size), 0) FROM subtitle_cache`
    );
    const pinned =
      (await db.count(
        sql`SELECT COUNT(*) FROM media_metadata_cache WHERE pinned = 1`
      )) +
      (await db.count(
        sql`SELECT COUNT(*) FROM media_asset_cache WHERE pinned = 1`
      ));
    return {
      metadata,
      assets,
      subtitles,
      reviews,
      assetBytes,
      subtitleBytes,
      pinned,
    };
  },

  async listAssetsByAccess(): Promise<AssetCacheRow[]> {
    const rows = await getDb().query<AssetDbRow>(
      sql`SELECT * FROM media_asset_cache ORDER BY last_access_at ASC`
    );
    return rows.map(assetFrom);
  },

  async listSubtitlesByAccess(): Promise<SubtitleCacheRow[]> {
    const rows = await getDb().query<SubDbRow>(
      sql`SELECT * FROM subtitle_cache WHERE disk_path IS NOT NULL ORDER BY last_access_at ASC`
    );
    return rows.map(subFrom);
  },

  async deleteAsset(urlHash: string): Promise<void> {
    await getDb().exec(
      sql`DELETE FROM media_asset_cache WHERE url_hash = ${urlHash}`
    );
  },

  async deleteSubtitle(cacheKey: string): Promise<void> {
    await getDb().exec(
      sql`DELETE FROM subtitle_cache WHERE cache_key = ${cacheKey}`
    );
  },

  async contentHashStillUsed(contentHash: string): Promise<boolean> {
    const assets = await getDb().count(
      sql`SELECT COUNT(*) FROM media_asset_cache WHERE content_hash = ${contentHash}`
    );
    if (assets > 0) return true;
    const subs = await getDb().count(
      sql`SELECT COUNT(*) FROM subtitle_cache WHERE content_hash = ${contentHash}`
    );
    return subs > 0;
  },

  async purgeAll(): Promise<void> {
    const db = getDb();
    await db.exec(sql`DELETE FROM media_metadata_cache`);
    await db.exec(sql`DELETE FROM media_asset_cache`);
    await db.exec(sql`DELETE FROM subtitle_cache`);
    await db.exec(sql`DELETE FROM media_reviews_cache`);
  },

  async listMetadataIds(
    limit: number
  ): Promise<{ mediaType: string; mediaId: string }[]> {
    const rows = await getDb().query<{ media_type: string; media_id: string }>(
      sql`SELECT media_type, media_id FROM media_metadata_cache ORDER BY last_access_at DESC LIMIT ${limit}`
    );
    return rows.map((r) => ({ mediaType: r.media_type, mediaId: r.media_id }));
  },
};
