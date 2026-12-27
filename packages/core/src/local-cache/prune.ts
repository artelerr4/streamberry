import { LocalCacheRepository } from '../db/repositories/local-cache.js';
import { getDb } from '../db/db.js';
import { createLogger } from '../logging/logger.js';
import { localCacheMaxBytes } from './config.js';
import { deleteBlobIfUnused, diskUsageBytes } from './blob-store.js';

const logger = createLogger('local-cache');

function ready(): boolean {
  try {
    getDb();
    return true;
  } catch {
    return false;
  }
}

function protectedId(
  mediaId: string | null,
  pinned: boolean,
  watched: Set<string>
): boolean {
  if (pinned) return true;
  if (!mediaId) return false;
  if (watched.has(mediaId)) return true;
  const bare = mediaId.replace(/^(tt)/, '');
  return watched.has(bare) || watched.has(`tt${bare}`);
}

export async function pruneLocalCache(): Promise<{
  removed: number;
  bytes: number;
  kept: number;
}> {
  if (!ready()) return { removed: 0, bytes: 0, kept: 0 };
  const maxBytes = localCacheMaxBytes();
  let usage = await diskUsageBytes();
  if (usage <= maxBytes) {
    return { removed: 0, bytes: usage, kept: 0 };
  }

  const watched = await LocalCacheRepository.watchedMediaIds();
  let removed = 0;
  let kept = 0;

  const assets = await LocalCacheRepository.listAssetsByAccess();
  for (const asset of assets) {
    if (usage <= maxBytes) break;
    if (protectedId(asset.mediaId, asset.pinned, watched)) {
      kept++;
      continue;
    }
    if (!asset.diskPath || !asset.contentHash) {
      await LocalCacheRepository.deleteAsset(asset.urlHash);
      continue;
    }
    await LocalCacheRepository.deleteAsset(asset.urlHash);
    const stillUsed = await LocalCacheRepository.contentHashStillUsed(
      asset.contentHash
    );
    if (!stillUsed) {
      await deleteBlobIfUnused(asset.diskPath);
      usage = Math.max(0, usage - asset.byteSize);
      removed++;
    }
  }

  const subs = await LocalCacheRepository.listSubtitlesByAccess();
  for (const sub of subs) {
    if (usage <= maxBytes) break;
    if (protectedId(sub.mediaId, sub.pinned, watched)) {
      kept++;
      continue;
    }
    await LocalCacheRepository.deleteSubtitle(sub.cacheKey);
    if (sub.contentHash && sub.diskPath) {
      const stillUsed = await LocalCacheRepository.contentHashStillUsed(
        sub.contentHash
      );
      if (!stillUsed) {
        await deleteBlobIfUnused(sub.diskPath);
        usage = Math.max(0, usage - sub.byteSize);
        removed++;
      }
    }
  }

  usage = await diskUsageBytes();
  logger.info({ removed, usage, maxBytes, kept }, 'local cache pruned');
  return { removed, bytes: usage, kept };
}

export async function purgeLocalCache(): Promise<void> {
  if (!ready()) return;
  const assets = await LocalCacheRepository.listAssetsByAccess();
  const subs = await LocalCacheRepository.listSubtitlesByAccess();
  await LocalCacheRepository.purgeAll();
  for (const asset of assets) {
    if (asset.diskPath) await deleteBlobIfUnused(asset.diskPath);
  }
  for (const sub of subs) {
    if (sub.diskPath) await deleteBlobIfUnused(sub.diskPath);
  }
}
