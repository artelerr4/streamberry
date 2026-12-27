import type { Migration } from './types.js';

/**
 * Persistent local copies of metadata, artwork, subtitles and reviews so
 * previously viewed titles keep working when TMDB, Trakt, OpenSubtitles or
 * companion services are down.
 */
const ddl = (big: string, flag: string) => `
      CREATE TABLE IF NOT EXISTS media_metadata_cache (
        cache_key     TEXT NOT NULL PRIMARY KEY,
        media_type    TEXT NOT NULL,
        media_id      TEXT NOT NULL,
        payload       TEXT NOT NULL,
        source        TEXT,
        fetched_at    ${big} NOT NULL,
        expires_at    ${big} NOT NULL,
        last_access_at ${big} NOT NULL,
        pinned        ${flag} NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_media_metadata_cache_media
        ON media_metadata_cache (media_type, media_id);
      CREATE INDEX IF NOT EXISTS idx_media_metadata_cache_access
        ON media_metadata_cache (last_access_at);

      CREATE TABLE IF NOT EXISTS media_asset_cache (
        url_hash      TEXT NOT NULL PRIMARY KEY,
        source_url    TEXT NOT NULL,
        kind          TEXT NOT NULL,
        media_id      TEXT,
        content_hash  TEXT,
        content_type  TEXT,
        byte_size     ${big} NOT NULL DEFAULT 0,
        disk_path     TEXT,
        fetched_at    ${big} NOT NULL,
        last_access_at ${big} NOT NULL,
        pinned        ${flag} NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_media_asset_cache_media
        ON media_asset_cache (media_id);
      CREATE INDEX IF NOT EXISTS idx_media_asset_cache_access
        ON media_asset_cache (last_access_at);
      CREATE INDEX IF NOT EXISTS idx_media_asset_cache_hash
        ON media_asset_cache (content_hash);

      CREATE TABLE IF NOT EXISTS subtitle_cache (
        cache_key     TEXT NOT NULL PRIMARY KEY,
        source_url    TEXT NOT NULL,
        media_id      TEXT,
        language      TEXT,
        format        TEXT,
        content_hash  TEXT,
        disk_path     TEXT,
        byte_size     ${big} NOT NULL DEFAULT 0,
        payload       TEXT,
        fetched_at    ${big} NOT NULL,
        last_access_at ${big} NOT NULL,
        pinned        ${flag} NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_subtitle_cache_media
        ON subtitle_cache (media_id);
      CREATE INDEX IF NOT EXISTS idx_subtitle_cache_url
        ON subtitle_cache (source_url);
      CREATE INDEX IF NOT EXISTS idx_subtitle_cache_access
        ON subtitle_cache (last_access_at);

      CREATE TABLE IF NOT EXISTS media_reviews_cache (
        cache_key     TEXT NOT NULL PRIMARY KEY,
        media_type    TEXT NOT NULL,
        media_id      TEXT NOT NULL,
        source        TEXT NOT NULL,
        payload       TEXT NOT NULL,
        fetched_at    ${big} NOT NULL,
        expires_at    ${big} NOT NULL,
        last_access_at ${big} NOT NULL,
        pinned        ${flag} NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_media_reviews_cache_media
        ON media_reviews_cache (media_type, media_id);
      CREATE INDEX IF NOT EXISTS idx_media_reviews_cache_access
        ON media_reviews_cache (last_access_at);
`;

export const resilientLocalCache: Migration = {
  id: 60,
  name: 'resilient_local_cache',
  up: {
    sqlite: ddl('INTEGER', 'INTEGER'),
    postgres: ddl('BIGINT', 'SMALLINT'),
  },
};
