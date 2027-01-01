/**
 * A day's Sports guide, prepared once per configuration and kept ready.
 * The Sports page reads this list instead of walking every channel itself.
 * Every channel is still checked, so a sports programme on a news channel
 * and a favourite channel used by My Sports stay in the result.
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
import {
  isSportsChannel,
  isSportsProgramme,
  type SportsChannelHint,
  type SportsProgrammeHint,
} from './sports.js';

const logger = createLogger('jellyfin');

/** Addon catalog and meta default to 300s; refresh before that expires. */
export const SPORTS_GUIDE_REFRESH_MS = 180_000;
/** Keep a prepared day long enough to serve it while a refresh runs. */
export const SPORTS_GUIDE_TTL = 15 * 60;
/** Drop a remembered window after this long without a Sports request. */
export const SPORTS_GUIDE_KEEP_MS = 6 * 60 * 60_000;
/**
 * One local day can span two UTC days, and a DST day can last 25 hours.
 * Two days is enough for the Sports page and keeps a request from walking
 * an unbounded guide window.
 */
export const SPORTS_GUIDE_MAX_SPAN_MS = 2 * 86_400_000;

/** `Date#getTimezoneOffset` is minutes west of UTC, and stays within ±14 hours. */
export function sportsTimezoneOffset(value: unknown): number | undefined {
  const offset = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(offset) || Math.abs(offset) > 14 * 60) return undefined;
  return offset;
}

/** An IANA zone the Sports page can send, such as `America/New_York`. */
export function sportsTimeZone(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const timeZone = value.trim();
  if (!timeZone || timeZone.length > 64) return undefined;
  try {
    Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return timeZone;
  } catch {
    return undefined;
  }
}

function zonedParts(now: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  };
}

function utcFromZoned(
  year: number,
  month: number,
  day: number,
  timeZone: string
): number {
  const wanted = Date.UTC(year, month - 1, day, 0, 0, 0);
  let utc = wanted;
  for (let i = 0; i < 4; i++) {
    const parts = zonedParts(utc, timeZone);
    const seen = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    utc += wanted - seen;
  }
  return utc;
}

function sportsDayInZone(
  now: number,
  timeZone: string
): { from: number; to: number } {
  const local = zonedParts(now, timeZone);
  const from = utcFromZoned(local.year, local.month, local.day, timeZone);
  const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
  const to = utcFromZoned(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    timeZone
  );
  return { from, to };
}

function sportsDayInOffset(
  now: number,
  timezoneOffsetMinutes: number
): { from: number; to: number } {
  const offsetMs = timezoneOffsetMinutes * 60_000;
  const local = new Date(now - offsetMs);
  const from =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) +
    offsetMs;
  const next = new Date(from - offsetMs);
  next.setUTCDate(next.getUTCDate() + 1);
  const to =
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate()) +
    offsetMs;
  return { from, to };
}

/**
 * Local midnight through the next local midnight, including a 23-hour or 25-hour day.
 * A viewer offset prepares the same day the Sports page asks for.
 */
export function sportsTodayWindow(
  now = Date.now(),
  timezoneOffsetMinutes?: number,
  timeZone?: string
): {
  from: number;
  to: number;
} {
  const zone = sportsTimeZone(timeZone);
  if (zone) return sportsDayInZone(now, zone);
  const offset = sportsTimezoneOffset(timezoneOffsetMinutes);
  if (offset != null) return sportsDayInOffset(now, offset);
  const from = new Date(now).setHours(0, 0, 0, 0);
  const next = new Date(from);
  next.setDate(next.getDate() + 1);
  next.setHours(0, 0, 0, 0);
  return { from, to: next.getTime() };
}

/**
 * A Sports request that names no window gets today's stable day bounds.
 * Using the current millisecond as the start makes every repeat request miss.
 */
export function sportsGuideRequestWindow(
  from: number | undefined,
  to: number | undefined,
  now = Date.now(),
  timezoneOffsetMinutes?: number,
  timeZone?: string
): { from: number; to: number } | null {
  const today = sportsTodayWindow(now, timezoneOffsetMinutes, timeZone);
  // Only a request that names neither bound is the Sports day. An end alone
  // still starts at the current time, as it did before the day snap.
  const start = from ?? (to == null ? today.from : now);
  const end = to ?? (from == null ? today.to : start + 86_400_000);
  return sportsGuideWindow(start, end);
}

/** A Sports request may ask for one day, not an open-ended guide range. */
export function sportsGuideWindow(
  from: number,
  to: number
): { from: number; to: number } | null {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  if (to - from > SPORTS_GUIDE_MAX_SPAN_MS) return null;
  return { from, to };
}
const PROGRAMME_BATCH = 80;
/** Background prepare: a few guide batches at a time, still below a burst of Live TV pages. */
const PROGRAMME_CONCURRENCY = 8;
/** Stay well under the default 2 MB cache value limit. */
const SPORTS_GUIDE_CHUNK_BYTES = 1_200_000;
const MAX_REFRESH_PER_RUN = 2;

export interface SportsGuideProgramme {
  channel: MetaPreview;
  channelMeta: MetaPreview;
  programme: Programme;
  catchup: boolean;
}

export interface SportsGuideSnapshot {
  from: number;
  to: number;
  builtAt: number;
  partial: boolean;
  channels: ListedChannel[];
  programmes: SportsGuideProgramme[];
}

export interface SportsGuideWindow {
  scope: string;
  from: number;
  to: number;
  lastAccess: number;
}

const snapshots = Cache.getInstance<
  string,
  | SportsGuideSnapshot
  | CompactSportsGuide
  | SportsGuideChunk<ListedChannel>
  | SportsGuideChunk<CompactSportsProgramme>
>('jellyfin-sports-guide', 2_000, 'sql', { clone: false });

/** Same-process copy. The SQL cache refuses a value over `cache.maxValueBytes`. */
const memory = new Map<string, SportsGuideSnapshot>();
const building = new Map<string, Promise<SportsGuideSnapshot>>();

/** Largest cache value written for a key, for tests and logs. */
const storedBytes = new Map<string, number>();
const storedTotals = new Map<string, number>();
const windows = new Map<string, SportsGuideWindow>();

export const sportsGuideKey = (scope: string, from: number, to: number) =>
  `${scope}|${from}|${to}`;

const windowKey = (scope: string, from: number, to: number) =>
  sportsGuideKey(scope, from, to);

export function sportsGuideFresh(
  snapshot: SportsGuideSnapshot | undefined,
  now = Date.now()
): boolean {
  return !!snapshot && now - snapshot.builtAt < SPORTS_GUIDE_REFRESH_MS;
}

export function sportsGuideNeedsRefresh(
  snapshot: SportsGuideSnapshot | undefined,
  now = Date.now()
): boolean {
  return !snapshot || now - snapshot.builtAt >= SPORTS_GUIDE_REFRESH_MS;
}

export function rememberSportsGuideWindow(
  scope: string,
  from: number,
  to: number,
  now = Date.now()
): void {
  windows.set(windowKey(scope, from, to), {
    scope,
    from,
    to,
    lastAccess: now,
  });
}

export function rememberedSportsGuideWindows(
  now = Date.now()
): SportsGuideWindow[] {
  const kept: SportsGuideWindow[] = [];
  for (const [key, window] of windows) {
    if (now - window.lastAccess > SPORTS_GUIDE_KEEP_MS) {
      windows.delete(key);
      continue;
    }
    kept.push(window);
  }
  return kept.sort((a, b) => a.lastAccess - b.lastAccess);
}

function pruneSportsGuideMemory(now = Date.now()): void {
  const ttlMs = SPORTS_GUIDE_TTL * 1000;
  for (const [key, snapshot] of memory) {
    if (now - snapshot.builtAt <= ttlMs) continue;
    memory.delete(key);
    storedBytes.delete(key);
    storedTotals.delete(key);
  }
}

export async function peekSportsGuide(
  scope: string,
  from: number,
  to: number,
  now = Date.now()
): Promise<SportsGuideSnapshot | undefined> {
  pruneSportsGuideMemory(now);
  const key = sportsGuideKey(scope, from, to);
  const local = memory.get(key);
  if (local) return local;
  const cached = await snapshots.get(key).catch(() => undefined);
  const snapshot =
    cached && 'programmes' in cached
      ? await expandStoredSportsGuide(key, cached)
      : undefined;
  if (snapshot) memory.set(key, snapshot);
  return snapshot;
}

export function sportsGuideStoredBytes(
  scope: string,
  from: number,
  to: number
): number | undefined {
  return storedBytes.get(sportsGuideKey(scope, from, to));
}

export function sportsGuideStoredTotal(
  scope: string,
  from: number,
  to: number
): number | undefined {
  return storedTotals.get(sportsGuideKey(scope, from, to));
}

/** Keep only the channels and programme fields the Sports page reads. */
export function slimSportsGuide(
  snapshot: SportsGuideSnapshot
): SportsGuideSnapshot {
  const keys = new Set(
    snapshot.programmes.map(
      (entry) => `${entry.channel.type}|${entry.channel.id}`
    )
  );
  return {
    from: snapshot.from,
    to: snapshot.to,
    builtAt: snapshot.builtAt,
    partial: snapshot.partial,
    channels: snapshot.channels
      .filter((listed) => keys.has(`${listed.meta.type}|${listed.meta.id}`))
      .map((listed) => ({
        number: listed.number,
        meta: slimMeta(listed.meta),
      })),
    programmes: snapshot.programmes.map((entry) => ({
      channel: slimMeta(entry.channel),
      channelMeta: slimMeta(entry.channelMeta),
      catchup: entry.catchup,
      programme: {
        id: entry.programme.id,
        title: entry.programme.title,
        start: entry.programme.start,
        end: entry.programme.end,
        overview: entry.programme.overview,
        image: entry.programme.image,
        genres: entry.programme.genres,
        cast: [],
        directors: [],
        ...(entry.programme.certification
          ? { certification: entry.programme.certification }
          : {}),
      },
    })),
  };
}

interface CompactSportsProgramme {
  channel: string;
  catchup: boolean;
  programme: Programme;
}

interface CompactSportsGuide {
  v: 2;
  gen: number;
  from: number;
  to: number;
  builtAt: number;
  partial: boolean;
  channels: ListedChannel[];
  programmes: CompactSportsProgramme[];
  channelChunks?: number;
  chunks?: number;
}

interface SportsGuideChunk<T> {
  gen: number;
  items: T[];
}

const channelKeyOf = (meta: { type: string; id: string }) =>
  `${meta.type}|${meta.id}`;

/** Store each channel once. Repeating its artwork on every programme made a production day about 8 MB. */
export function compactSportsGuide(
  snapshot: SportsGuideSnapshot
): CompactSportsGuide {
  const slim = slimSportsGuide(snapshot);
  return {
    v: 2,
    gen: slim.builtAt,
    from: slim.from,
    to: slim.to,
    builtAt: slim.builtAt,
    partial: slim.partial,
    channels: slim.channels,
    programmes: slim.programmes.map((entry) => ({
      channel: channelKeyOf(entry.channel),
      catchup: entry.catchup,
      programme: entry.programme,
    })),
  };
}

export function expandSportsGuide(
  stored: CompactSportsGuide
): SportsGuideSnapshot {
  const byKey = new Map(
    stored.channels.map((listed) => [channelKeyOf(listed.meta), listed.meta])
  );
  return {
    from: stored.from,
    to: stored.to,
    builtAt: stored.builtAt,
    partial: stored.partial,
    channels: stored.channels,
    programmes: stored.programmes.flatMap((entry) => {
      const meta = byKey.get(entry.channel);
      if (!meta) return [];
      return [
        {
          channel: meta,
          channelMeta: meta,
          catchup: entry.catchup,
          programme: entry.programme,
        },
      ];
    }),
  };
}

function chunkItems<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let bytes = 2;
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
    if (current.length && bytes + size > SPORTS_GUIDE_CHUNK_BYTES) {
      chunks.push(current);
      current = [];
      bytes = 2;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length || chunks.length === 0) chunks.push(current);
  return chunks;
}

const chunkKey = (key: string, gen: number, kind: 'c' | 'p', index: number) =>
  `${key}|${gen}|${kind}|${index}`;

async function readChunks<T>(
  key: string,
  gen: number,
  kind: 'c' | 'p',
  count: number
): Promise<T[] | undefined> {
  const parts = await snapshots
    .getMany(
      Array.from({ length: count }, (_, i) => chunkKey(key, gen, kind, i))
    )
    .catch(() => []);
  if (parts.length !== count || parts.some((part) => !part)) return undefined;
  const items: T[] = [];
  for (const part of parts) {
    const chunk = part as unknown as SportsGuideChunk<T>;
    if (!chunk || chunk.gen !== gen || !Array.isArray(chunk.items))
      return undefined;
    items.push(...chunk.items);
  }
  return items;
}

async function expandStoredSportsGuide(
  key: string,
  cached: SportsGuideSnapshot | CompactSportsGuide
): Promise<SportsGuideSnapshot | undefined> {
  if (!('v' in cached) || cached.v !== 2) return cached as SportsGuideSnapshot;
  const compact = cached as CompactSportsGuide;
  if (!compact.gen) return undefined;
  const channels = compact.channelChunks
    ? await readChunks<ListedChannel>(
        key,
        compact.gen,
        'c',
        compact.channelChunks
      )
    : compact.channels;
  const programmes = compact.chunks
    ? await readChunks<CompactSportsProgramme>(
        key,
        compact.gen,
        'p',
        compact.chunks
      )
    : compact.programmes;
  if (!channels || !programmes) return undefined;
  return expandSportsGuide({ ...compact, channels, programmes });
}

function slimMeta(meta: MetaPreview): MetaPreview {
  const originalTitle = readEnrichment(meta).originalTitle;
  return {
    id: meta.id,
    type: meta.type,
    name: meta.name,
    poster: meta.poster,
    logo: meta.logo,
    background: meta.background,
    // Resolve genre links before they are dropped, so the Sports page sees
    // the same genres the server used to classify the channel.
    genres: genresFrom(meta),
    ...(originalTitle ? { originalTitle } : {}),
    ...(typeof meta.certification === 'string' && meta.certification
      ? { certification: meta.certification }
      : {}),
  } as MetaPreview;
}

/** Same source name the Sports page classifies: OriginalTitle, then Name, then id. */
export function sportsChannelName(meta: MetaPreview): string {
  return readEnrichment(meta).originalTitle || meta.name || meta.id;
}

const channelHint = (meta: MetaPreview): SportsChannelHint => ({
  id: `${meta.type}|${meta.id}`,
  name: sportsChannelName(meta),
  genres: genresFrom(meta),
});

const programmeHint = (
  programme: Programme,
  channel: MetaPreview,
  channelMeta: MetaPreview
): SportsProgrammeHint => ({
  id: programme.id,
  title: programme.title,
  start: programme.start,
  end: programme.end,
  genres: programme.genres,
  overview: programme.overview,
  channelId: `${channel.type}|${channel.id}`,
  channelName: sportsChannelName(channelMeta),
  sportsFlag: programme.genres.some((g) => /\bsports?\b/i.test(g)),
});

/** Channels that actually carry a sports programme in this prepared day. */
export function sportsMatchedChannels(
  snapshot: SportsGuideSnapshot
): ListedChannel[] {
  const keys = new Set(
    snapshot.programmes.map(
      (entry) => `${entry.channel.type}|${entry.channel.id}`
    )
  );
  return snapshot.channels.filter((listed) =>
    keys.has(`${listed.meta.type}|${listed.meta.id}`)
  );
}

/** Sports programmes from every channel's guide, including non-sports channels. */
export function sportsProgrammesOf(
  channels: ListedChannel[],
  guide: Map<string, ChannelGuide>
): SportsGuideProgramme[] {
  const out: SportsGuideProgramme[] = [];
  for (const { meta } of channels) {
    const found = guide.get(`${meta.type}|${meta.id}`);
    const channelMeta = { ...meta, ...found?.meta };
    const hint = channelHint(meta);
    for (const programme of found?.programmes ?? []) {
      if (!isSportsProgramme(programmeHint(programme, meta, channelMeta), hint))
        continue;
      out.push({
        channel: meta,
        channelMeta,
        programme,
        catchup: caughtUp(channelMeta, programme.start),
      });
    }
  }
  return out;
}

async function readProgrammes(
  engine: AIOStreams,
  scope: string,
  channels: ListedChannel[],
  from: number,
  to: number
): Promise<{
  guide: Map<string, ChannelGuide>;
  partial: boolean;
  incomplete: Set<string>;
}> {
  const guide = new Map<string, ChannelGuide>();
  const incomplete = new Set<string>();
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
            incomplete,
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
            for (const channel of batch)
              incomplete.add(`${channel.meta.type}|${channel.meta.id}`);
            return new Map<string, ChannelGuide>();
          });
      })
    );
    for (const page of pages)
      for (const [key, value] of page) guide.set(key, value);
  }
  if (batches.length && failed === batches.length && guide.size === 0)
    throw new Error('guide');
  return { guide, partial: failed > 0, incomplete };
}

/** Fresh programmes first, then stored ones the fresh read did not already include. */
export function mergeSportsProgrammes(
  fresh: SportsGuideProgramme[],
  kept: SportsGuideProgramme[]
): SportsGuideProgramme[] {
  const seen = new Set<string>();
  const out: SportsGuideProgramme[] = [];
  for (const entry of [...fresh, ...kept]) {
    const key = `${entry.channel.type}|${entry.channel.id}|${entry.programme.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

/** Stored programmes a refresh must keep: channels not re-read, and channels whose read did not finish. */
export function keptSportsProgrammes(
  previous: SportsGuideProgramme[] | undefined,
  readingKeys: Set<string>,
  incomplete: Set<string>
): SportsGuideProgramme[] {
  return (
    previous?.filter((entry) => {
      const key = `${entry.channel.type}|${entry.channel.id}`;
      return !readingKeys.has(key) || incomplete.has(key);
    }) ?? []
  );
}

/** Channels a refresh has to re-read: sports channels, and channels that already carried a sports programme. */
export function sportsRefreshChannels(
  channels: ListedChannel[],
  previous: SportsGuideSnapshot
): ListedChannel[] {
  const matched = new Set(
    previous.programmes.map(
      (entry) => `${entry.channel.type}|${entry.channel.id}`
    )
  );
  return channels.filter((listed) => {
    const key = `${listed.meta.type}|${listed.meta.id}`;
    if (matched.has(key)) return true;
    return isSportsChannel({
      id: key,
      name: sportsChannelName(listed.meta),
      genres: genresFrom(listed.meta),
    });
  });
}

export async function buildSportsGuide(
  engine: AIOStreams,
  scope: string,
  from: number,
  to: number,
  previous?: SportsGuideSnapshot
): Promise<SportsGuideSnapshot> {
  const started = Date.now();
  const channels = await listAllChannels(engine, scope);
  // A partial day is not complete knowledge: re-read every channel.
  const reading =
    previous && !previous.partial
      ? sportsRefreshChannels(channels, previous)
      : channels;
  const { guide, partial, incomplete } = await readProgrammes(
    engine,
    scope,
    reading,
    from,
    to
  );
  const readingKeys = new Set(
    reading.map((listed) => `${listed.meta.type}|${listed.meta.id}`)
  );
  const kept = keptSportsProgrammes(
    previous?.programmes,
    readingKeys,
    incomplete
  );
  // Keep programmes a partial read did fetch. A cold build has nothing stored
  // to put back, and a refresh still restores anything the failed part missed.
  const programmes = mergeSportsProgrammes(
    sportsProgrammesOf(reading, guide),
    kept
  );
  const snapshot = slimSportsGuide({
    from,
    to,
    builtAt: Date.now(),
    partial:
      partial ||
      incomplete.size > 0 ||
      (!!previous?.partial && reading.length < channels.length),
    channels,
    programmes,
  });
  logger.info(
    {
      scope,
      channels: channels.length,
      read: reading.length,
      programmes: snapshot.programmes.length,
      ms: snapshot.builtAt - started,
      partial: snapshot.partial,
    },
    'prepared sports guide'
  );
  return snapshot;
}

/** A partial rebuild must not replace a complete list the page is already serving. */
export function keepExistingSportsGuide(
  existing: SportsGuideSnapshot | undefined,
  next: SportsGuideSnapshot
): boolean {
  if (!existing) return false;
  if (!existing.partial && next.partial) return true;
  return (
    existing.partial &&
    next.partial &&
    next.programmes.length < existing.programmes.length
  );
}

/** Keep serving the stored day, and wait the normal interval before trying again. */
export function deferredSportsGuideSnapshot(
  snapshot: SportsGuideSnapshot,
  now = Date.now()
): SportsGuideSnapshot {
  return { ...snapshot, builtAt: now };
}

async function deferSportsGuideRefresh(
  existing: SportsGuideSnapshot,
  scope: string
): Promise<SportsGuideSnapshot> {
  const kept = deferredSportsGuideSnapshot(existing);
  await writeSportsGuide(scope, kept);
  return kept;
}

async function writeSportsGuide(
  scope: string,
  snapshot: SportsGuideSnapshot
): Promise<void> {
  const slim = slimSportsGuide(snapshot);
  const key = sportsGuideKey(scope, slim.from, slim.to);
  const compact = compactSportsGuide(slim);
  const channelChunks = chunkItems(compact.channels);
  const programmeChunks = chunkItems(compact.programmes);
  const header: CompactSportsGuide = {
    ...compact,
    channels: [],
    programmes: [],
    channelChunks: channelChunks.length,
    chunks: programmeChunks.length,
  };
  const headerBytes = Buffer.byteLength(JSON.stringify(header), 'utf8');
  const payloads = [
    ...channelChunks.map((items) => ({ gen: compact.gen, items })),
    ...programmeChunks.map((items) => ({ gen: compact.gen, items })),
  ];
  const chunkBytes = payloads.map((chunk) =>
    Buffer.byteLength(JSON.stringify(chunk), 'utf8')
  );
  const largest = Math.max(headerBytes, ...chunkBytes);
  const total = headerBytes + chunkBytes.reduce((sum, n) => sum + n, 0);
  pruneSportsGuideMemory();
  storedBytes.set(key, largest);
  storedTotals.set(key, total);
  memory.set(key, slim);
  logger.info(
    {
      scope,
      bytes: largest,
      total,
      chunks: channelChunks.length + programmeChunks.length,
      programmes: slim.programmes.length,
    },
    'stored sports guide'
  );
  // Chunks first, then the header. A reader that sees the new header can
  // only join chunks from this generation.
  await Promise.all([
    ...channelChunks.map((items, index) =>
      snapshots
        .set(
          chunkKey(key, compact.gen, 'c', index),
          { gen: compact.gen, items } as unknown as SportsGuideSnapshot,
          SPORTS_GUIDE_TTL
        )
        .catch(() => undefined)
    ),
    ...programmeChunks.map((items, index) =>
      snapshots
        .set(
          chunkKey(key, compact.gen, 'p', index),
          { gen: compact.gen, items } as unknown as SportsGuideSnapshot,
          SPORTS_GUIDE_TTL
        )
        .catch(() => undefined)
    ),
  ]);
  await snapshots
    .set(key, header as unknown as SportsGuideSnapshot, SPORTS_GUIDE_TTL)
    .catch(() => undefined);
  // SQL writes sit in a buffer for up to 2 seconds. Flush so a restart
  // right after a build can read the prepared day.
  await snapshots.flush().catch(() => undefined);
}

async function storeSportsGuide(
  snapshot: SportsGuideSnapshot,
  scope: string
): Promise<SportsGuideSnapshot> {
  const existing = await peekSportsGuide(scope, snapshot.from, snapshot.to);
  if (keepExistingSportsGuide(existing, snapshot) && existing)
    return deferSportsGuideRefresh(existing, scope);
  const slim = slimSportsGuide(snapshot);
  await writeSportsGuide(scope, slim);
  return slim;
}

async function deferFailedSportsGuideRefresh(
  scope: string,
  from: number,
  to: number
): Promise<void> {
  const existing = await peekSportsGuide(scope, from, to);
  if (existing) await deferSportsGuideRefresh(existing, scope);
}

/**
 * The prepared day, building it when none is stored. A stale list is returned
 * as-is; the caller refreshes it in the background.
 */
export async function loadSportsGuide(
  engine: AIOStreams,
  scope: string,
  from: number,
  to: number,
  opts: { refresh?: boolean } = {}
): Promise<SportsGuideSnapshot> {
  rememberSportsGuideWindow(scope, from, to);
  const key = sportsGuideKey(scope, from, to);
  const cached = await peekSportsGuide(scope, from, to);
  if (cached && !opts.refresh) return cached;

  let pending = building.get(key);
  if (!pending) {
    pending = buildSportsGuide(engine, scope, from, to, cached)
      .then((snapshot) => storeSportsGuide(snapshot, scope))
      .catch(async (error) => {
        await deferFailedSportsGuideRefresh(scope, from, to);
        throw error;
      })
      .finally(() => building.delete(key));
    building.set(key, pending);
  }
  if (cached && opts.refresh) {
    void pending.catch((error) =>
      logger.warn(
        {
          scope,
          err: error instanceof Error ? error.message : String(error),
        },
        'sports guide refresh failed'
      )
    );
    return cached;
  }
  return pending;
}

/** Rebuild a remembered day and wait for the new list. */
export async function rebuildSportsGuide(
  engine: AIOStreams,
  scope: string,
  from: number,
  to: number
): Promise<SportsGuideSnapshot> {
  const key = sportsGuideKey(scope, from, to);
  let pending = building.get(key);
  if (!pending) {
    pending = peekSportsGuide(scope, from, to)
      .then((previous) => buildSportsGuide(engine, scope, from, to, previous))
      .then((snapshot) => storeSportsGuide(snapshot, scope))
      .catch(async (error) => {
        await deferFailedSportsGuideRefresh(scope, from, to);
        throw error;
      })
      .finally(() => building.delete(key));
    building.set(key, pending);
  }
  return pending;
}

export function sportsGuideBuildInFlight(
  scope: string,
  from: number,
  to: number
): boolean {
  return building.has(sportsGuideKey(scope, from, to));
}

/**
 * Rebuild remembered windows that are due, a couple at a time, so the
 * background pass stays modest.
 */
export async function refreshSportsGuides(
  engineFor: (
    window: SportsGuideWindow
  ) => Promise<{ engine: AIOStreams; scope: string } | null>,
  now = Date.now()
): Promise<{ refreshed: number; skipped: number }> {
  let refreshed = 0;
  let skipped = 0;
  for (const window of rememberedSportsGuideWindows(now)) {
    if (refreshed >= MAX_REFRESH_PER_RUN) {
      skipped += 1;
      continue;
    }
    const cached = await peekSportsGuide(window.scope, window.from, window.to);
    if (!sportsGuideNeedsRefresh(cached, now)) {
      skipped += 1;
      continue;
    }
    if (sportsGuideBuildInFlight(window.scope, window.from, window.to)) {
      skipped += 1;
      continue;
    }
    const ready = await engineFor(window).catch(() => null);
    if (!ready) {
      skipped += 1;
      continue;
    }
    try {
      await rebuildSportsGuide(
        ready.engine,
        ready.scope,
        window.from,
        window.to
      );
      refreshed += 1;
    } catch (error) {
      skipped += 1;
      logger.warn(
        {
          scope: window.scope,
          err: error instanceof Error ? error.message : String(error),
        },
        'sports guide refresh failed'
      );
    }
  }
  return { refreshed, skipped };
}

/** Test helper: store a prepared day the same way a rebuild does. */
export async function storeSportsGuideForTest(
  scope: string,
  snapshot: SportsGuideSnapshot
): Promise<void> {
  await writeSportsGuide(scope, snapshot);
}

/** Test helper: drop the in-process copy and read the SQL chunks again. */
export function dropSportsGuideMemoryForTest(): void {
  memory.clear();
}

/** Test helper: drop the SQL copy and leave the in-process copy. */
export async function clearSportsGuideSqlForTest(): Promise<void> {
  await snapshots.clear().catch(() => undefined);
}

/** Test helper: drop stored lists and remembered windows. */
export async function resetSportsGuideState(): Promise<void> {
  windows.clear();
  building.clear();
  memory.clear();
  storedBytes.clear();
  storedTotals.clear();
  await snapshots.clear().catch(() => undefined);
}
