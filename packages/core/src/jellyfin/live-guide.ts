/**
 * A shared Live TV day, prepared once per configuration.
 * Kids filtering reads this slim list instead of walking every channel again.
 * Values are stored in chunks so no cache entry exceeds `cache.maxValueBytes`.
 */

import type { MetaPreview } from '../db/schemas.js';
import type { AIOStreams } from '../main/index.js';
import { Cache } from '../utils/cache.js';
import { createLogger } from '../logging/logger.js';
import { genresFrom, readEnrichment } from './enrichment.js';
import {
  caughtUp,
  listAllChannels,
  programmesFor,
  type ChannelGuide,
  type ListedChannel,
  type Programme,
} from './livetv.js';

const logger = createLogger('jellyfin');

export const LIVE_GUIDE_TTL = 15 * 60;
/** Stay under cache.maxValueBytes (2,000,000) with room for the cache wrapper. */
export const LIVE_GUIDE_CHUNK_BYTES = 1_500_000;
const PROGRAMME_BATCH = 80;
const PROGRAMME_CONCURRENCY = 8;

export interface LiveGuideProgramme {
  channel: MetaPreview;
  channelMeta: MetaPreview;
  programme: Programme;
  catchup: boolean;
}

export interface LiveGuideSnapshot {
  from: number;
  to: number;
  builtAt: number;
  partial: boolean;
  channels: ListedChannel[];
  programmes: LiveGuideProgramme[];
}

interface LiveGuideMeta {
  chunks: number;
  channelChunks: number;
  total: number;
  generation: string;
  from: number;
  to: number;
  builtAt: number;
  partial: boolean;
}

const metaCache = Cache.getInstance<string, LiveGuideMeta>(
  'jellyfin-live-guide-meta',
  200,
  'sql'
);
const chunkCache = Cache.getInstance<string, LiveGuideProgramme[]>(
  'jellyfin-live-guide',
  4_000,
  'sql'
);
const channelCache = Cache.getInstance<string, ListedChannel[]>(
  'jellyfin-live-guide-channels',
  2_000,
  'sql'
);
const memory = new Map<string, LiveGuideSnapshot>();
const storedBytes = new Map<string, number>();
const building = new Map<string, Promise<LiveGuideSnapshot>>();
/** A partial guide is reused briefly, then rebuilt so failed channels can return. */
const PARTIAL_RETRY_MS = 60_000;

export const liveGuideKey = (scope: string, from: number, to: number) =>
  `${scope}|${from}|${to}`;

function slimMeta(meta: MetaPreview): MetaPreview {
  const originalTitle = readEnrichment(meta).originalTitle;
  return {
    id: meta.id,
    type: meta.type,
    name: meta.name,
    poster: meta.poster,
    logo: meta.logo,
    background: meta.background,
    genres: genresFrom(meta),
    ...(originalTitle ? { originalTitle } : {}),
    ...(typeof meta.certification === 'string' && meta.certification
      ? { certification: meta.certification }
      : {}),
    ...(meta.behaviorHints ? { behaviorHints: meta.behaviorHints } : {}),
  } as MetaPreview;
}

function slimProgramme(programme: Programme): Programme {
  return {
    id: programme.id,
    title: programme.title,
    start: programme.start,
    end: programme.end,
    overview: programme.overview,
    image: programme.image,
    background: programme.background,
    genres: programme.genres,
    cast: [],
    directors: [],
    season: programme.season,
    episode: programme.episode,
    imdbId: programme.imdbId,
    ...(programme.certification
      ? { certification: programme.certification }
      : {}),
  };
}

export function slimLiveGuide(snapshot: LiveGuideSnapshot): LiveGuideSnapshot {
  return {
    from: snapshot.from,
    to: snapshot.to,
    builtAt: snapshot.builtAt,
    partial: snapshot.partial,
    channels: snapshot.channels.map((listed) => ({
      number: listed.number,
      meta: slimMeta(listed.meta),
    })),
    programmes: snapshot.programmes.map((entry) => ({
      channel: slimMeta(entry.channel),
      channelMeta: slimMeta(entry.channelMeta),
      catchup: entry.catchup,
      programme: slimProgramme(entry.programme),
    })),
  };
}

export function liveGuideChunksOf<T>(
  items: T[],
  limit = LIVE_GUIDE_CHUNK_BYTES
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let bytes = 2;
  for (const item of items) {
    const size = estimateBytes(item) + 1;
    if (current.length && bytes + size > limit) {
      chunks.push(current);
      current = [];
      bytes = 2;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length) chunks.push(current);
  return chunks.flatMap((chunk) => {
    const bytes = Buffer.byteLength(JSON.stringify(chunk), 'utf8');
    if (bytes <= limit || chunk.length < 2) return [chunk];
    const mid = Math.ceil(chunk.length / 2);
    return [
      ...liveGuideChunksOf(chunk.slice(0, mid), limit),
      ...liveGuideChunksOf(chunk.slice(mid), limit),
    ];
  });
}

function estimateBytes(value: unknown): number {
  if (value == null) return 4;
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8') + 2;
  if (typeof value === 'number' || typeof value === 'boolean') return 8;
  if (Array.isArray(value))
    return 2 + value.reduce((sum, item) => sum + estimateBytes(item) + 1, 0);
  if (typeof value === 'object') {
    let bytes = 2;
    for (const [key, item] of Object.entries(value as Record<string, unknown>))
      bytes += key.length + 3 + estimateBytes(item) + 1;
    return bytes;
  }
  return 8;
}

export function liveGuideStoredBytes(
  scope: string,
  from: number,
  to: number
): number | undefined {
  return storedBytes.get(liveGuideKey(scope, from, to));
}

function prune(now = Date.now()): void {
  const ttlMs = LIVE_GUIDE_TTL * 1000;
  for (const [key, snapshot] of memory) {
    if (now - snapshot.builtAt <= ttlMs) continue;
    memory.delete(key);
    storedBytes.delete(key);
  }
}

export async function peekLiveGuide(
  scope: string,
  from: number,
  to: number,
  now = Date.now()
): Promise<LiveGuideSnapshot | undefined> {
  prune(now);
  const key = liveGuideKey(scope, from, to);
  const local = memory.get(key);
  if (local) return local;
  const meta = await metaCache.get(key).catch(() => undefined);
  if (!meta) return undefined;
  const programmes: LiveGuideProgramme[] = [];
  for (let i = 0; i < meta.chunks; i++) {
    const chunk = await chunkCache
      .get(`${key}|${meta.generation}|${i}`)
      .catch(() => undefined);
    if (!chunk) return undefined;
    programmes.push(...chunk);
  }
  const channels: ListedChannel[] = [];
  for (let i = 0; i < meta.channelChunks; i++) {
    const chunk = await channelCache
      .get(`${key}|${meta.generation}|c${i}`)
      .catch(() => undefined);
    if (!chunk) return undefined;
    channels.push(...chunk);
  }
  const snapshot: LiveGuideSnapshot = {
    from: meta.from,
    to: meta.to,
    builtAt: meta.builtAt,
    partial: meta.partial,
    channels,
    programmes,
  };
  memory.set(key, snapshot);
  return snapshot;
}

/** A prepared guide whose window already covers the request. */
export async function peekCoveringLiveGuide(
  scope: string,
  from: number,
  to: number,
  now = Date.now()
): Promise<LiveGuideSnapshot | undefined> {
  prune(now);
  let best: LiveGuideSnapshot | undefined;
  for (const [key, snapshot] of memory) {
    if (!key.startsWith(`${scope}|`)) continue;
    if (snapshot.from > from || snapshot.to < to) continue;
    if (!best || snapshot.to - snapshot.from < best.to - best.from)
      best = snapshot;
  }
  if (best) return best;
  const day = 86_400_000;
  const start = Math.floor(from / day) * day;
  const end = Math.max(Math.ceil(to / day) * day, start + 2 * day);
  return (
    (await peekLiveGuide(scope, start, end, now)) ??
    (await peekLiveGuide(scope, start - day, end, now))
  );
}

async function writeLiveGuide(
  scope: string,
  snapshot: LiveGuideSnapshot
): Promise<void> {
  const slim = slimLiveGuide(snapshot);
  const key = liveGuideKey(scope, slim.from, slim.to);
  const chunks = liveGuideChunksOf(slim.programmes);
  const channelChunks = liveGuideChunksOf(slim.channels);
  const generation = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2)}`;
  let maxChunk = 0;
  const remember = (value: unknown) => {
    const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    if (bytes > maxChunk) maxChunk = bytes;
    if (bytes >= 2_000_000) {
      logger.warn({ scope, bytes }, 'live guide chunk exceeds 2 MB');
    }
  };
  await Promise.all([
    ...chunks.map((chunk, i) => {
      remember(chunk);
      return chunkCache
        .set(`${key}|${generation}|${i}`, chunk, LIVE_GUIDE_TTL)
        .catch(() => undefined);
    }),
    ...channelChunks.map((chunk, i) => {
      remember(chunk);
      return channelCache
        .set(`${key}|${generation}|c${i}`, chunk, LIVE_GUIDE_TTL)
        .catch(() => undefined);
    }),
  ]);
  const meta = {
    chunks: chunks.length,
    channelChunks: channelChunks.length,
    total: slim.programmes.length,
    generation,
    from: slim.from,
    to: slim.to,
    builtAt: slim.builtAt,
    partial: slim.partial,
  };
  remember(meta);
  await metaCache.set(key, meta, LIVE_GUIDE_TTL).catch(() => undefined);
  prune();
  storedBytes.set(key, maxChunk);
  memory.set(key, slim);
  logger.info(
    {
      scope,
      channels: slim.channels.length,
      programmes: slim.programmes.length,
      chunks: chunks.length,
      bytes: maxChunk,
    },
    'stored live guide'
  );
}

async function readProgrammes(
  engine: AIOStreams,
  scope: string,
  channels: ListedChannel[],
  from: number,
  to: number
): Promise<{ guide: Map<string, ChannelGuide>; partial: boolean }> {
  const guide = new Map<string, ChannelGuide>();
  const batches: ListedChannel[][] = [];
  for (let i = 0; i < channels.length; i += PROGRAMME_BATCH)
    batches.push(channels.slice(i, i + PROGRAMME_BATCH));
  let failed = 0;
  for (let i = 0; i < batches.length; i += PROGRAMME_CONCURRENCY) {
    const slice = batches.slice(i, i + PROGRAMME_CONCURRENCY);
    const pages = await Promise.all(
      slice.map((batch) => {
        let readFailed = false;
        return programmesFor(
          engine,
          scope,
          batch.map((c) => c.meta),
          from,
          to,
          {
            onFailure: () => {
              readFailed = true;
            },
          }
        )
          .then((page) => {
            if (readFailed) failed += 1;
            return page;
          })
          .catch(() => {
            failed += 1;
            return new Map<string, ChannelGuide>();
          });
      })
    );
    for (const page of pages)
      for (const [key, value] of page) guide.set(key, value);
  }
  return { guide, partial: failed > 0 };
}

export async function buildLiveGuide(
  engine: AIOStreams,
  scope: string,
  from: number,
  to: number
): Promise<LiveGuideSnapshot> {
  const started = Date.now();
  const channels = await listAllChannels(engine, scope);
  const listedAt = Date.now();
  const { guide, partial } = await readProgrammes(
    engine,
    scope,
    channels,
    from,
    to
  );
  const readAt = Date.now();
  const programmes: LiveGuideProgramme[] = [];
  for (const { meta } of channels) {
    const found = guide.get(`${meta.type}|${meta.id}`);
    const channelMeta = { ...meta, ...found?.meta };
    for (const programme of found?.programmes ?? []) {
      programmes.push({
        channel: meta,
        channelMeta,
        programme,
        catchup: caughtUp(channelMeta, programme.start),
      });
    }
  }
  const snapshot = slimLiveGuide({
    from,
    to,
    builtAt: Date.now(),
    partial,
    channels,
    programmes,
  });
  logger.info(
    {
      scope,
      channels: channels.length,
      programmes: snapshot.programmes.length,
      ms: snapshot.builtAt - started,
      listMs: listedAt - started,
      readMs: readAt - listedAt,
      slimMs: snapshot.builtAt - readAt,
      partial,
    },
    'prepared live guide'
  );
  return snapshot;
}

export async function loadLiveGuide(
  engine: AIOStreams,
  scope: string,
  from: number,
  to: number
): Promise<LiveGuideSnapshot> {
  const key = liveGuideKey(scope, from, to);
  const cached = await peekLiveGuide(scope, from, to);
  if (cached && !cached.partial) return cached;
  if (
    cached?.partial &&
    Date.now() - cached.builtAt < PARTIAL_RETRY_MS &&
    !building.has(key)
  ) {
    return cached;
  }
  let pending = building.get(key);
  if (!pending) {
    pending = buildLiveGuide(engine, scope, from, to)
      .then(async (snapshot) => {
        const current = memory.get(key);
        // A failed rebuild must not replace a complete guide already in memory.
        if (current && !current.partial && snapshot.partial) return current;
        memory.set(liveGuideKey(scope, snapshot.from, snapshot.to), snapshot);
        // Chunking the day is CPU work. Let the request that built it answer first.
        setImmediate(() => void writeLiveGuide(scope, snapshot));
        return snapshot;
      })
      .finally(() => building.delete(key));
    building.set(key, pending);
  }
  // Keep serving the partial guide while the rebuild runs.
  if (cached?.partial) {
    void pending.catch(() => undefined);
    return cached;
  }
  return pending;
}

/** Keep a certification filled after the response on the guide later requests read. */
export function rememberLiveGuideCertification(
  scope: string,
  channelType: string,
  channelId: string,
  start: number,
  certification: string
): void {
  if (!certification) return;
  for (const [key, snapshot] of memory) {
    if (!key.startsWith(`${scope}|`)) continue;
    for (const entry of snapshot.programmes) {
      if (
        entry.programme.start === start &&
        (entry.channel.id === channelId ||
          entry.channelMeta.id === channelId) &&
        (entry.channel.type === channelType ||
          entry.channelMeta.type === channelType)
      ) {
        entry.programme.certification = certification;
      }
    }
  }
}

export function warmLiveGuide(
  engine: AIOStreams,
  scope: string,
  from: number,
  to: number
): void {
  void loadLiveGuide(engine, scope, from, to).catch(() => undefined);
}

/** Test helper: drop stored lists. */
export async function resetLiveGuideState(): Promise<void> {
  building.clear();
  memory.clear();
  storedBytes.clear();
  await metaCache.clear().catch(() => undefined);
  await chunkCache.clear().catch(() => undefined);
  await channelCache.clear().catch(() => undefined);
}
