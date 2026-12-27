import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import { getDb } from '../db/db.js';
import { diskUsageBytes } from './blob-store.js';
import { localCacheDir, localCacheMaxBytes } from './config.js';
import { writeCachedMeta, getCachedImage, getCachedReviews } from './store.js';
import type { ParsedMeta } from '../db/schemas.js';
import { getLocalCacheFetchers } from './fetchers.js';

function ready(): boolean {
  try {
    getDb();
    return true;
  } catch {
    return false;
  }
}

export async function localCacheStats() {
  const diskBytes = await diskUsageBytes().catch(() => 0);
  const rows = ready()
    ? await LocalCacheRepository.stats()
    : {
        metadata: 0,
        assets: 0,
        subtitles: 0,
        reviews: 0,
        assetBytes: 0,
        subtitleBytes: 0,
        pinned: 0,
      };
  return {
    dir: localCacheDir(),
    maxBytes: localCacheMaxBytes(),
    diskBytes,
    ...rows,
  };
}

export interface WarmTarget {
  type: string;
  id: string;
  meta?: ParsedMeta;
  pin?: boolean;
}

export async function warmLocalCache(
  targets: WarmTarget[],
  liveMeta?: (type: string, id: string) => Promise<ParsedMeta | null>
): Promise<{ warmed: number; failed: number }> {
  let warmed = 0;
  let failed = 0;
  for (const target of targets) {
    try {
      let meta = target.meta ?? null;
      if (!meta && liveMeta) meta = await liveMeta(target.type, target.id);
      if (meta) {
        await writeCachedMeta(target.type, target.id, meta, 'warm');
        const urls = [meta.poster, meta.background, meta.logo].filter(
          (u): u is string => !!u
        );
        for (const url of urls) {
          await getCachedImage(url, 'poster', target.id).catch(() => null);
        }
      }
      await getCachedReviews(
        {
          mediaType: target.type === 'movie' ? 'movie' : 'show',
          imdbId: target.id.startsWith('tt') ? target.id : undefined,
          tmdbId: /^\d+$/.test(target.id) ? target.id : undefined,
        },
        async () => ({ items: [], page: 1, pageCount: 0, totalCount: 0 })
      ).catch(() => undefined);
      if (target.pin && ready()) {
        await LocalCacheRepository.pinMedia(target.id);
      }
      warmed++;
    } catch {
      failed++;
    }
  }
  void getLocalCacheFetchers();
  return { warmed, failed };
}
