/**
 * Live TV timeshift: keep a rolling window of the channel on this device so
 * pause, rewind and jump-to-live work without recording on the server.
 *
 * HLS is stored as its segments and played back as an EVENT playlist. MPEG-TS
 * is cut into segments on random-access points and served the same way, so
 * every player that already opens HLS can seek inside the window.
 */

export const TIMESHIFT_TARGET_MS = 45 * 60_000;
export const TIMESHIFT_MAX_BYTES = 1024 * 1024 * 1024;
export const TIMESHIFT_MIN_FREE_BYTES = 512 * 1024 * 1024;
export const LIVE_EDGE_MS = 3_000;
export const LIVE_THRESHOLD_MS = 1_000;
export const TS_PACKET = 188;
export const MIN_SEGMENT_MS = 2_000;
export const MAX_SEGMENT_MS = 6_000;

export interface TimeshiftSegment {
  seq: number;
  durationMs: number;
  bytes: number;
  uri: string;
  discontinuity?: boolean;
}

export interface MediaPlaylist {
  targetDuration: number;
  mediaSequence: number;
  hasSequence: boolean;
  segments: { durationMs: number; uri: string; discontinuity: boolean }[];
  mapUri?: string;
  endList: boolean;
  encrypted: boolean;
}

export interface MasterVariant {
  uri: string;
  bandwidth: number;
  height: number;
}

const ATTR = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;

const unquote = (value: string | undefined) => value?.replace(/^"|"$/g, '');

export function isMasterPlaylist(text: string): boolean {
  return /^#EXT-X-STREAM-INF:/m.test(text);
}

export function looksLikePlaylist(text: string): boolean {
  return text.trimStart().startsWith('#EXTM3U');
}

export function resolveUri(uri: string, base: string): string {
  return new URL(uri, base).href;
}

export function parseMaster(
  text: string,
  base: string
): { variants: MasterVariant[]; audio: string[] } {
  const lines = text.split(/\r?\n/);
  const variants: MasterVariant[] = [];
  const audio: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = new Map(
        [...line.slice(18).matchAll(ATTR)].map((m) => [m[1], m[2]])
      );
      const uri = lines[i + 1]?.trim();
      if (!uri || uri.startsWith('#')) continue;
      variants.push({
        uri: resolveUri(uri, base),
        bandwidth: Number(attrs.get('BANDWIDTH') ?? 0),
        height: Number(unquote(attrs.get('RESOLUTION'))?.split('x')[1] ?? 0),
      });
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = new Map(
        [...line.slice(13).matchAll(ATTR)].map((m) => [m[1], m[2]])
      );
      const uri = unquote(attrs.get('URI'));
      if (attrs.get('TYPE') === 'AUDIO' && uri)
        audio.push(resolveUri(uri, base));
    }
  }
  variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  return { variants, audio };
}

export function parseMediaPlaylist(text: string, base: string): MediaPlaylist {
  const lines = text.split(/\r?\n/);
  const segments: MediaPlaylist['segments'] = [];
  let targetDuration = 6;
  let mediaSequence = 0;
  let hasSequence = false;
  let mapUri: string | undefined;
  let endList = false;
  let pending = 0;
  let discontinuity = false;
  let encrypted = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-TARGETDURATION:'))
      targetDuration = Number(line.slice(22)) || targetDuration;
    else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = Number(line.slice(22)) || 0;
      hasSequence = true;
    }
    else if (line.startsWith('#EXT-X-KEY:') && !/METHOD=NONE\b/.test(line))
      encrypted = true;
    else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = new Map(
        [...line.slice(11).matchAll(ATTR)].map((m) => [m[1], m[2]])
      );
      const uri = unquote(attrs.get('URI'));
      if (uri) mapUri = resolveUri(uri, base);
    } else if (line === '#EXT-X-DISCONTINUITY') discontinuity = true;
    else if (line === '#EXT-X-ENDLIST') endList = true;
    else if (line.startsWith('#EXTINF:'))
      pending = Math.round(Number(line.slice(8).split(',')[0]) * 1000) || 0;
    else if (!line.startsWith('#')) {
      segments.push({
        durationMs: pending,
        uri: resolveUri(line, base),
        discontinuity,
      });
      pending = 0;
      discontinuity = false;
    }
  }
  return {
    targetDuration,
    mediaSequence,
    hasSequence,
    segments,
    mapUri,
    endList,
    encrypted,
  };
}

/** How long a window of `targetMs` may grow before old segments go. */
export function windowMsFor(freeBytes: number | undefined): number {
  if (freeBytes === undefined) return TIMESHIFT_TARGET_MS;
  const spare = Math.max(0, freeBytes - TIMESHIFT_MIN_FREE_BYTES);
  if (spare < 64 * 1024 * 1024) return 10 * 60_000;
  if (spare < 256 * 1024 * 1024) return 20 * 60_000;
  if (spare < 512 * 1024 * 1024) return 30 * 60_000;
  return TIMESHIFT_TARGET_MS;
}

export function playlistDurationMs(
  segments: readonly { durationMs: number }[]
): number {
  return segments.reduce((sum, s) => sum + s.durationMs, 0);
}

/** Drop oldest segments until the window and byte cap both hold. */
export function evictSegments(
  segments: TimeshiftSegment[],
  maxMs: number,
  maxBytes: number
): TimeshiftSegment[] {
  const kept = segments.slice();
  const bytes = () => kept.reduce((sum, s) => sum + s.bytes, 0);
  while (
    kept.length > 2 &&
    (playlistDurationMs(kept) > maxMs || bytes() > maxBytes)
  )
    kept.shift();
  return kept;
}

export function behindLiveMs(durationMs: number, positionMs: number): number {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return 0;
  return Math.max(0, durationMs - Math.max(0, positionMs));
}

export function atLiveEdge(durationMs: number, positionMs: number): boolean {
  return behindLiveMs(durationMs, positionMs) < LIVE_THRESHOLD_MS;
}

export function liveSeekMs(durationMs: number): number {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return 0;
  return Math.max(0, durationMs - LIVE_EDGE_MS);
}

export function clampTimeshiftSeek(ms: number, durationMs: number): number {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return 0;
  return Math.min(liveSeekMs(durationMs) || durationMs, Math.max(0, ms));
}

export function renderEventPlaylist(
  segments: readonly TimeshiftSegment[],
  targetDuration: number,
  mapUri?: string
): string {
  const target = Math.max(
    targetDuration,
    Math.ceil(Math.max(0, ...segments.map((s) => s.durationMs / 1000))) || 6
  );
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    `#EXT-X-TARGETDURATION:${target}`,
    `#EXT-X-MEDIA-SEQUENCE:${segments[0]?.seq ?? 0}`,
    '#EXT-X-PLAYLIST-TYPE:EVENT',
    '#EXT-X-INDEPENDENT-SEGMENTS',
  ];
  if (mapUri) lines.push(`#EXT-X-MAP:URI="${mapUri}"`);
  for (const segment of segments) {
    if (segment.discontinuity) lines.push('#EXT-X-DISCONTINUITY');
    lines.push(
      `#EXTINF:${(segment.durationMs / 1000).toFixed(3)},`,
      segment.uri
    );
  }
  return lines.join('\n') + '\n';
}

export function tsSyncOffset(bytes: Uint8Array): number {
  const limit = Math.min(bytes.length, TS_PACKET * 3);
  for (let i = 0; i < limit; i++) {
    if (bytes[i] !== 0x47) continue;
    if (i + TS_PACKET < bytes.length && bytes[i + TS_PACKET] !== 0x47) continue;
    return i;
  }
  return -1;
}

export function tsRandomAccess(packet: Uint8Array): boolean {
  if (packet.length < TS_PACKET || packet[0] !== 0x47) return false;
  const adaptation = (packet[3] >> 4) & 0x3;
  if (adaptation < 2) return false;
  const length = packet[4];
  if (length < 1) return false;
  return (packet[5] & 0x40) !== 0;
}

/** Split a growing MPEG-TS byte stream into HLS-sized segments. */
export class TsSegmenter {
  private pending = new Uint8Array(0);
  private current: number[] = [];
  private startedAt: number | null = null;
  private synced = false;

  constructor(private readonly now: () => number = () => Date.now()) {}

  push(chunk: Uint8Array): { bytes: Uint8Array; durationMs: number }[] {
    const merged = new Uint8Array(this.pending.length + chunk.length);
    merged.set(this.pending);
    merged.set(chunk, this.pending.length);
    let offset = 0;
    if (!this.synced) {
      const sync = tsSyncOffset(merged);
      if (sync < 0) {
        this.pending = merged;
        return [];
      }
      offset = sync;
      this.synced = true;
    }
    const out: { bytes: Uint8Array; durationMs: number }[] = [];
    while (offset + TS_PACKET <= merged.length) {
      const packet = merged.subarray(offset, offset + TS_PACKET);
      offset += TS_PACKET;
      if (packet[0] !== 0x47) {
        this.synced = false;
        this.pending = merged.subarray(offset - TS_PACKET);
        return out;
      }
      const elapsed = this.startedAt === null ? 0 : this.now() - this.startedAt;
      if (
        this.current.length &&
        tsRandomAccess(packet) &&
        (elapsed >= MIN_SEGMENT_MS || this.current.length >= 512 * 1024)
      ) {
        out.push(this.take(elapsed || MIN_SEGMENT_MS));
      }
      if (this.startedAt === null) this.startedAt = this.now();
      for (let i = 0; i < TS_PACKET; i++) this.current.push(packet[i]);
      if (
        this.startedAt !== null &&
        this.now() - this.startedAt >= MAX_SEGMENT_MS
      )
        out.push(this.take(this.now() - this.startedAt));
    }
    this.pending = merged.subarray(offset);
    return out;
  }

  flush(): { bytes: Uint8Array; durationMs: number } | null {
    if (!this.current.length) return null;
    const elapsed =
      this.startedAt === null ? MIN_SEGMENT_MS : this.now() - this.startedAt;
    return this.take(Math.max(MIN_SEGMENT_MS, elapsed));
  }

  private take(durationMs: number) {
    const bytes = Uint8Array.from(this.current);
    this.current = [];
    this.startedAt = this.now();
    return { bytes, durationMs };
  }
}

export function headerRecord(
  headers?: Record<string, string>
): Record<string, string> {
  return headers ? { ...headers } : {};
}
