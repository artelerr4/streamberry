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
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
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
    const res = fetchFile
      ? await fetchFile(url, { headers })
      : await fetch(url, { headers });
    if (!res.ok) return null;
    return shrinkPoster(await res.blob());
  } catch {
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
    const { posterUrl } = await import('@/lib/artwork/urls');
    const posters: string[] = [];
    for (const item of items) {
      if (epoch !== posterEpoch) return;
      if (posters.length >= MAX_STARTUP_POSTERS) break;
      const url = posterUrl(client, item, { maxWidth: TILE_W });
      if (!url) continue;
      const poster = await fetchPoster(client, url);
      if (poster) posters.push(poster);
    }
    if (epoch === posterEpoch && posters.length >= MIN_STARTUP_POSTERS)
      writeStartupPosters(posters);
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
  const unsubscribe = queryClient.getQueryCache().subscribe(schedule);
  return () => {
    window.clearTimeout(timer);
    unsubscribe();
  };
}
