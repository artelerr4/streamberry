import type { QueryClient } from '@tanstack/react-query';
import type { JellyfinClient } from '@/lib/jellyfin/client';
import type { BaseItemDto } from '@/lib/jellyfin/types';

/** Read by `index.html` on the next cold start, before the app loads. */
export const STARTUP_POSTERS_KEY = 'thiatro-startup-posters';

/** Below this the wall would repeat the same few tiles, so the fallback plays. */
export const MIN_STARTUP_POSTERS = 8;

export const MAX_STARTUP_POSTERS = 16;

/** localStorage is a few megabytes; keep this well under that. */
const MAX_STORE_CHARS = 420_000;
const TILE_W = 160;
const TILE_H = 240;
const JPEG_QUALITY = 0.72;
const CREDENTIAL_PARAM =
  /^(api_key|apikey|token|access_token|x-emby-token|authorization)$/i;

type StoredPosters = { posters: string[] };

const HARVEST_MS = 1200;

/** Catalog listings, not resume, next-up, or other watch-history rows. */
export function isCatalogPosterQuery(key: readonly unknown[]): boolean {
  return key[0] === 'jf' && (key[3] === 'head' || key[3] === 'items');
}

export function urlHasCredentials(url: string): boolean {
  try {
    const parsed = new URL(url, 'https://thiatro.local');
    for (const name of parsed.searchParams.keys())
      if (CREDENTIAL_PARAM.test(name)) return true;
    return false;
  } catch {
    return true;
  }
}

function itemsOf(data: unknown): BaseItemDto[] {
  if (!data || typeof data !== 'object') return [];
  const record = data as {
    Items?: BaseItemDto[];
    pages?: { Items?: BaseItemDto[] }[];
  };
  if (Array.isArray(record.pages))
    return record.pages.flatMap((page) => page.Items ?? []);
  return Array.isArray(record.Items) ? record.Items : [];
}

export function catalogPosterItems(
  entries: { key: readonly unknown[]; data: unknown }[]
): BaseItemDto[] {
  const seen = new Set<string>();
  const items: BaseItemDto[] = [];
  for (const entry of entries) {
    if (!isCatalogPosterQuery(entry.key)) continue;
    for (const item of itemsOf(entry.data)) {
      const id =
        item.Type === 'Episode' || item.Type === 'Season'
          ? item.SeriesId
          : item.Id;
      if (!id || seen.has(id)) continue;
      if (
        item.Type !== 'Movie' &&
        item.Type !== 'Series' &&
        item.Type !== 'Episode' &&
        item.Type !== 'Season'
      )
        continue;
      seen.add(id);
      items.push(item);
    }
  }
  return items;
}

export function readStartupPosters(): string[] {
  try {
    const raw = localStorage.getItem(STARTUP_POSTERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredPosters;
    if (!parsed || !Array.isArray(parsed.posters)) return [];
    return parsed.posters.filter(
      (poster) => typeof poster === 'string' && poster.startsWith('data:image/')
    );
  } catch {
    return [];
  }
}

/** MIME from a data URL, without the payload. */
export function posterMime(src: string): string {
  const comma = src.indexOf(',');
  const head = comma < 0 ? src.slice(0, 48) : src.slice(5, comma);
  return (head.split(';')[0] || 'unknown').toLowerCase();
}

/** Decoded payload size in bytes, without reading the image. */
export function posterPayloadBytes(src: string): number {
  const comma = src.indexOf(',');
  if (comma < 0) return 0;
  const payload = src.slice(comma + 1);
  if (/;base64/i.test(src.slice(0, comma)))
    return Math.floor((payload.length * 3) / 4);
  return payload.length;
}

/** Counts, MIME prefixes and byte sizes only; never the poster data. */
export function summarizePosters(posters: string[]): string {
  if (!posters.length) return 'n=0';
  const mimes = new Map<string, number>();
  let min = Infinity;
  let max = 0;
  for (const poster of posters) {
    const mime = posterMime(poster);
    mimes.set(mime, (mimes.get(mime) ?? 0) + 1);
    const bytes = posterPayloadBytes(poster);
    if (bytes < min) min = bytes;
    if (bytes > max) max = bytes;
  }
  const mimeText = [...mimes.entries()]
    .map(([mime, count]) => `${mime}:${count}`)
    .join(',');
  return `n=${posters.length} mime=${mimeText} bytes=${min}-${max}`;
}

function startupWallLog(level: 'info' | 'warn', message: string): void {
  const line = message.startsWith('startup-wall')
    ? message
    : `startup-wall ${message}`;
  try {
    const app = window.aiostreamsApp;
    if (app) {
      app.send({
        type: 'log',
        level,
        tag: 'startup-wall',
        message: line,
      });
      return;
    }
  } catch {}
  console[level](line);
}

export function clearStartupPosters(): void {
  posterEpoch++;
  try {
    localStorage.removeItem(STARTUP_POSTERS_KEY);
  } catch {}
}

function writeStartupPosters(posters: string[]): void {
  const kept: string[] = [];
  let size = 2;
  for (const poster of posters) {
    if (!poster.startsWith('data:image/')) continue;
    if (kept.length >= MAX_STARTUP_POSTERS) break;
    if (size + poster.length > MAX_STORE_CHARS) break;
    kept.push(poster);
    size += poster.length + 3;
  }
  try {
    if (kept.length < MIN_STARTUP_POSTERS)
      localStorage.removeItem(STARTUP_POSTERS_KEY);
    else
      localStorage.setItem(
        STARTUP_POSTERS_KEY,
        JSON.stringify({ posters: kept } satisfies StoredPosters)
      );
  } catch {}
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('poster'));
    image.src = src;
  });
}

/** True when the bytes decode to an image with a real size. */
export async function decodePoster(src: string): Promise<boolean> {
  if (!src.startsWith('data:image/')) return false;
  try {
    if (typeof createImageBitmap === 'function') {
      const blob = await (await fetch(src)).blob();
      const bitmap = await createImageBitmap(blob);
      const ok = bitmap.width > 0 && bitmap.height > 0;
      bitmap.close();
      if (ok) return true;
    }
  } catch {}
  try {
    const image = await loadImage(src);
    return image.naturalWidth > 0 && image.naturalHeight > 0;
  } catch {
    return false;
  }
}

/** Drops entries that do not decode, so a later start can harvest again. */
export async function keepDecodedPosters(posters: string[]): Promise<string[]> {
  const kept: string[] = [];
  for (const poster of posters) {
    if (kept.length >= MAX_STARTUP_POSTERS) break;
    if (await decodePoster(poster)) kept.push(poster);
  }
  return kept;
}

/** Re-reads storage, evicts entries that fail to decode, and writes the rest. */
export async function evictInvalidStartupPosters(): Promise<string[]> {
  const stored = readStartupPosters();
  const valid = await keepDecodedPosters(stored);
  if (valid.length !== stored.length) writeStartupPosters(valid);
  if (stored.length)
    startupWallLog(
      'info',
      `evict stored=${stored.length} decoded=${valid.length} ${summarizePosters(stored)}`
    );
  return valid;
}

async function asImageBlob(blob: Blob): Promise<Blob | null> {
  const { sniffImageType } = await import('@/lib/image-bytes');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const sniffed = sniffImageType(bytes);
  if (!sniffed) return null;
  return blob.type === sniffed ? blob : new Blob([bytes], { type: sniffed });
}

function readBlobDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

async function shrinkPoster(blob: Blob): Promise<string | null> {
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = TILE_W;
    canvas.height = TILE_H;
    const ctx = canvas.getContext('2d');
    if (!ctx || !image.naturalWidth || !image.naturalHeight) return null;
    const scale = Math.max(
      TILE_W / image.naturalWidth,
      TILE_H / image.naturalHeight
    );
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (TILE_W - w) / 2, (TILE_H - h) / 2, w, h);
    const data = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    return (await decodePoster(data)) ? data : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function posterFromBlob(blob: Blob): Promise<string | null> {
  const typed = await asImageBlob(blob);
  if (!typed) return null;
  const shrunk = await shrinkPoster(typed);
  if (shrunk) return shrunk;
  const raw = await readBlobDataUrl(typed);
  if (
    raw &&
    raw.startsWith('data:image/') &&
    raw.length <= MAX_STORE_CHARS &&
    (await decodePoster(raw))
  )
    return raw;
  return null;
}

async function fetchPoster(
  client: JellyfinClient,
  url: string
): Promise<string | null> {
  if (urlHasCredentials(url)) return null;
  try {
    const headers: Record<string, string> = { Accept: 'image/*' };
    if (client.token) headers.Authorization = client.authorization;
    // Thiatro: Android harvests through the app when it can, because a
    // WebView fetch of a redirected poster fails CORS and the wall stays
    // empty. Keep this when merging upstream startup-posters.ts.
    const { currentHost } = await import('@/lib/hosts');
    const fetchFile = currentHost().fetchFile;
    let res: Response | null = null;
    if (fetchFile) {
      try {
        res = await fetchFile(url, { headers });
      } catch (error) {
        startupWallLog(
          'warn',
          `harvest fetchFile ${error instanceof Error ? error.name : 'error'}`
        );
      }
      if (!res?.ok) {
        try {
          res = await fetch(url, { headers });
        } catch {
          res = null;
        }
      }
    } else {
      res = await fetch(url, { headers });
    }
    if (!res?.ok) {
      startupWallLog(
        'warn',
        `harvest miss status=${res?.status ?? 0} type=${res?.headers.get('Content-Type') ?? '-'}`
      );
      return null;
    }
    const blob = await res.blob();
    const poster = await posterFromBlob(blob);
    if (!poster)
      startupWallLog(
        'warn',
        `harvest undecoded status=${res.status} type=${blob.type || '-'} bytes=${blob.size}`
      );
    return poster;
  } catch (error) {
    startupWallLog(
      'warn',
      `harvest error ${error instanceof Error ? error.name : 'error'}`
    );
    return null;
  }
}

let harvesting = false;
/** Bumped on sign-out or account switch so a harvest already in flight cannot write the old posters back. */
let posterEpoch = 0;

async function harvest(
  client: JellyfinClient,
  items: BaseItemDto[]
): Promise<void> {
  if (harvesting || items.length < MIN_STARTUP_POSTERS) return;
  harvesting = true;
  const epoch = posterEpoch;
  try {
    const stored = await evictInvalidStartupPosters();
    startupWallLog(
      'info',
      `harvest start items=${items.length} valid=${stored.length}`
    );
    const { posterUrl } = await import('@/lib/artwork/urls');
    const posters: string[] = [];
    let failed = 0;
    for (const item of items) {
      if (epoch !== posterEpoch) return;
      if (posters.length >= MAX_STARTUP_POSTERS) break;
      const url = posterUrl(client, item, { maxWidth: TILE_W });
      if (!url) continue;
      const poster = await fetchPoster(client, url);
      if (poster) posters.push(poster);
      else failed++;
    }
    const wrote =
      epoch === posterEpoch && posters.length >= MIN_STARTUP_POSTERS;
    if (wrote) writeStartupPosters(posters);
    startupWallLog(
      wrote ? 'info' : 'warn',
      `harvest done ok=${posters.length} fail=${failed} wrote=${wrote ? 1 : 0} ${summarizePosters(posters)}`
    );
  } finally {
    harvesting = false;
  }
}

function snapshot(queryClient: QueryClient) {
  return queryClient
    .getQueryCache()
    .getAll()
    .map((query) => ({ key: query.queryKey, data: query.state.data }));
}

/** Saves catalog posters for the next cold start. Never blocks the current one. */
export function rememberCatalogPosters(
  queryClient: QueryClient,
  client: JellyfinClient
): () => void {
  let timer = 0;
  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      void harvest(client, catalogPosterItems(snapshot(queryClient)));
    }, HARVEST_MS);
  };
  schedule();
  void evictInvalidStartupPosters();
  const unsubscribe = queryClient.getQueryCache().subscribe(schedule);
  return () => {
    window.clearTimeout(timer);
    unsubscribe();
  };
}
