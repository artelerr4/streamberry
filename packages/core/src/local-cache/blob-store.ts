import { createHash, randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { createLogger } from '../logging/logger.js';
import { localCacheDir } from './config.js';

const logger = createLogger('local-cache');

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function urlHash(url: string): string {
  return sha256Hex(url);
}

/** Content-addressed 2-level fanout: blobs/ab/cd/<hash>. */
export function blobPathFor(
  contentHash: string,
  root = localCacheDir()
): string {
  const hash = contentHash.toLowerCase();
  return path.join(root, 'blobs', hash.slice(0, 2), hash.slice(2, 4), hash);
}

export async function ensureCacheDirs(root = localCacheDir()): Promise<void> {
  await fs.mkdir(path.join(root, 'blobs'), { recursive: true });
  await fs.mkdir(path.join(root, 'tmp'), { recursive: true });
}

/**
 * Write bytes atomically: temp file in the same cache root, then rename.
 * Readers never observe a partial blob.
 */
export async function writeBlobAtomic(
  data: Buffer,
  root = localCacheDir()
): Promise<{ contentHash: string; diskPath: string; byteSize: number }> {
  await ensureCacheDirs(root);
  const contentHash = sha256Hex(data);
  const diskPath = blobPathFor(contentHash, root);
  try {
    const existing = await fs.stat(diskPath);
    if (existing.isFile() && existing.size === data.length) {
      return { contentHash, diskPath, byteSize: data.length };
    }
  } catch {
    // missing, write it
  }
  await fs.mkdir(path.dirname(diskPath), { recursive: true });
  const tmp = path.join(
    root,
    'tmp',
    `${contentHash}.${randomBytes(8).toString('hex')}.tmp`
  );
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, diskPath);
  return { contentHash, diskPath, byteSize: data.length };
}

export async function readBlob(diskPath: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(diskPath);
  } catch {
    return null;
  }
}

export async function deleteBlobIfUnused(diskPath: string): Promise<void> {
  try {
    await fs.unlink(diskPath);
  } catch (error) {
    logger.debug(
      { diskPath, err: error instanceof Error ? error.message : String(error) },
      'blob delete skipped'
    );
  }
}

export async function diskUsageBytes(root = localCacheDir()): Promise<number> {
  const blobs = path.join(root, 'blobs');
  let total = 0;
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
        try {
          total += (await fs.stat(full)).size;
        } catch {
          // raced with prune
        }
      }
    }
  }
  await walk(blobs);
  return total;
}
