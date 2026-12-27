import fs from 'fs';
import path from 'path';
import { getCacheFolder } from '../utils/general.js';

export let UPSTREAM_TIMEOUT_MS = 3500;

export function setUpstreamTimeoutForTests(ms: number | undefined): void {
  UPSTREAM_TIMEOUT_MS = ms ?? 3500;
}
export const METADATA_FRESH_MS = 6 * 60 * 60 * 1000;
export const REVIEWS_FRESH_MS = 6 * 60 * 60 * 1000;
export const ASSET_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_CACHE_MAX_GB = 50;

let dirOverride: string | undefined;
let maxGbOverride: number | undefined;

export function setLocalCacheDirForTests(dir: string | undefined): void {
  dirOverride = dir;
}

export function setLocalCacheMaxGbForTests(gb: number | undefined): void {
  maxGbOverride = gb;
}

export function localCacheMaxBytes(): number {
  const gb =
    maxGbOverride ??
    Number(process.env.STREAMBERRY_CACHE_MAX_GB ?? DEFAULT_CACHE_MAX_GB);
  const safe = Number.isFinite(gb) && gb > 0 ? gb : DEFAULT_CACHE_MAX_GB;
  return Math.floor(safe * 1024 * 1024 * 1024);
}

export function localCacheDir(): string {
  if (dirOverride) return path.resolve(dirOverride);
  const fromEnv =
    process.env.STREAMBERRY_CACHE_DIR?.trim() ||
    process.env.THIATRO_CACHE_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  if (fs.existsSync('/app/data')) return '/app/data/cache';
  try {
    return path.join(getCacheFolder(), 'local');
  } catch {
    return path.join(process.cwd(), 'data', 'cache', 'local');
  }
}
