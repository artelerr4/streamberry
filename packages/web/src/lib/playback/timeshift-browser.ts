import { liveHeaders } from './engine';
import {
  TIMESHIFT_MAX_BYTES,
  TsSegmenter,
  evictSegments,
  headerRecord,
  isMasterPlaylist,
  looksLikePlaylist,
  parseMaster,
  parseMediaPlaylist,
  renderEventPlaylist,
  windowMsFor,
  type TimeshiftSegment,
} from './timeshift';

const CACHE = 'aiostreams-live-timeshift';
const POLL_MS = 1_000;
const READY_SEGMENTS = 2;
const READY_WAIT_MS = 12_000;
let cacheSeq = 0;

export const TIMESHIFT_PLAYLIST = 'https://timeshift.invalid/live.m3u8';

interface Stored extends TimeshiftSegment {
  key: string;
}

/**
 * Records a live channel in the browser Cache API and serves an EVENT playlist
 * of blob URLs. One fetch of the origin stream; the player reads locally.
 */
export class BrowserTimeshift {
  private cache: Cache | null = null;
  private memory = new Map<string, Uint8Array>();
  private segments: Stored[] = [];
  private blobs = new Map<string, string>();
  private mapBlob: string | null = null;
  private targetDuration = 6;
  private nextSeq = 0;
  private seen = new Set<number>();
  private sequenceHint = 0;
  private lastUris: string[] = [];
  private abort = new AbortController();
  private readonly cacheName = `${CACHE}-${++cacheSeq}`;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private ready: Promise<boolean>;
  private resolveReady: (ok: boolean) => void = () => {};
  private mediaUrl = '';
  private headers: Record<string, string> = {};
  playlist = '';

  constructor(
    private readonly source: string,
    headers?: Record<string, string>
  ) {
    this.headers = browserHeaders(liveHeaders(headerRecord(headers)));
    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
  }

  async start(): Promise<boolean> {
    const timeout = setTimeout(() => {
      if (this.segments.length >= READY_SEGMENTS) {
        this.resolveReady(true);
        return;
      }
      this.abort.abort();
      this.resolveReady(false);
    }, READY_WAIT_MS);
    try {
      this.cache = await caches.open(this.cacheName);
      void caches.delete(CACHE).catch(() => {});
    } catch {
      this.cache = null;
    }
    void this.openSource().then((opened) => {
      if (!opened) this.resolveReady(false);
    });
    const ok = await this.ready;
    clearTimeout(timeout);
    return ok && !this.stopped;
  }

  stop(): void {
    this.stopped = true;
    this.abort.abort();
    clearTimeout(this.timer);
    this.resolveReady(false);
    for (const url of this.blobs.values()) URL.revokeObjectURL(url);
    this.blobs.clear();
    if (this.mapBlob) URL.revokeObjectURL(this.mapBlob);
    this.mapBlob = null;
    this.segments = [];
    this.memory.clear();
    this.playlist = '';
    void caches.delete(this.cacheName).catch(() => {});
  }

  blobFor(uri: string): string | null {
    if (this.mapBlob && (uri === this.mapBlob || uri.endsWith('/map')))
      return this.mapBlob;
    for (const segment of this.segments)
      if (segment.uri === uri) return segment.uri;
    return this.blobs.get(uri) ?? null;
  }

  private async openSource(): Promise<boolean> {
    try {
      const response = await fetch(this.source, {
        headers: this.headers,
        signal: this.abort.signal,
      });
      if (!response.ok) return false;
      const type = response.headers.get('content-type') ?? '';
      const reader = response.body?.getReader();
      if (!reader) return false;
      const first = await reader.read();
      const head = first.value ?? new Uint8Array();
      const text = new TextDecoder().decode(head.subarray(0, 2048));
      if (
        looksLikePlaylist(text) ||
        /mpegurl|m3u8/i.test(type) ||
        /\.m3u8(\?|$)/i.test(this.source)
      ) {
        const rest = await readRest(reader, head);
        return this.openPlaylist(new TextDecoder().decode(rest), response.url);
      }
      void this.recordTs(reader, head);
      return true;
    } catch {
      return false;
    }
  }

  private async openPlaylist(text: string, base: string): Promise<boolean> {
    let media = text;
    let mediaBase = base;
    if (isMasterPlaylist(text)) {
      const { variants } = parseMaster(text, base);
      const pick = variants[0];
      if (!pick) return false;
      const response = await fetch(pick.uri, {
        headers: this.headers,
        signal: this.abort.signal,
      });
      if (!response.ok) return false;
      media = await response.text();
      mediaBase = response.url;
    }
    this.mediaUrl = mediaBase;
    if (isMasterPlaylist(text) && parseMaster(text, base).audio.length)
      return false;
    void this.ingestMedia(media, mediaBase).then(() => this.schedulePoll());
    return true;
  }

  private schedulePoll(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.poll(), POLL_MS);
  }

  private async poll(): Promise<void> {
    if (this.stopped) return;
    try {
      const response = await fetch(this.mediaUrl, {
        headers: this.headers,
        signal: this.abort.signal,
      });
      if (response.ok)
        await this.ingestMedia(await response.text(), response.url);
    } catch {
      if (this.stopped) return;
    }
    this.schedulePoll();
  }

  private async ingestMedia(text: string, base: string): Promise<void> {
    const parsed = parseMediaPlaylist(text, base);
    if (parsed.encrypted) {
      this.resolveReady(false);
      this.stop();
      return;
    }
    this.targetDuration = parsed.targetDuration;
    if (parsed.mapUri && !this.mapBlob) {
      const bytes = await this.download(parsed.mapUri);
      if (bytes) {
        await this.store('map', bytes);
        this.mapBlob = await this.blobUrl('map', 'video/mp4');
      }
    }
    const sequence = this.sequenceOf(parsed);
    for (const [index, segment] of parsed.segments.entries()) {
      const id = sequence + index;
      if (this.seen.has(id)) continue;
      const bytes = await this.download(segment.uri);
      if (!bytes) continue;
      this.seen.add(id);
      await this.addSegment(bytes, segment.durationMs, segment.discontinuity);
    }
  }

  private async recordTs(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    first: Uint8Array
  ): Promise<void> {
    let current = reader;
    let head = first;
    let reconnect = false;
    while (!this.stopped) {
      const segmenter = new TsSegmenter();
      let gap = reconnect;
      const take = async (
        parts: { bytes: Uint8Array; durationMs: number }[]
      ) => {
        for (const part of parts) {
          await this.addSegment(part.bytes, part.durationMs, gap);
          gap = false;
        }
      };
      await take(segmenter.push(head));
      try {
        while (!this.stopped) {
          const { done, value } = await current.read();
          if (done) break;
          if (value) await take(segmenter.push(value));
        }
      } catch {
        /* aborted or the live link dropped */
      }
      const last = segmenter.flush();
      if (last) await this.addSegment(last.bytes, last.durationMs, gap);
      reconnect = true;
      if (this.stopped) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      if (this.stopped) return;
      try {
        const response = await fetch(this.source, {
          headers: this.headers,
          signal: this.abort.signal,
        });
        const next = response.body?.getReader();
        if (!response.ok || !next) continue;
        current = next;
        head = new Uint8Array();
      } catch {
        if (this.stopped) return;
      }
    }
  }

  /** A live playlist may omit MEDIA-SEQUENCE; infer the slide from the first URI. */
  private sequenceOf(parsed: {
    mediaSequence: number;
    hasSequence: boolean;
    segments: { uri: string }[];
  }): number {
    if (parsed.hasSequence) {
      this.sequenceHint = parsed.mediaSequence;
    } else if (this.lastUris.length && parsed.segments.length) {
      const first = parsed.segments[0].uri.split('?')[0];
      const at = this.lastUris.indexOf(first);
      if (at > 0) this.sequenceHint += at;
      else if (at < 0) this.sequenceHint += this.lastUris.length;
    }
    this.lastUris = parsed.segments.map((segment) => segment.uri.split('?')[0]);
    return parsed.hasSequence ? parsed.mediaSequence : this.sequenceHint;
  }

  private async addSegment(
    bytes: Uint8Array,
    durationMs: number,
    discontinuity: boolean
  ): Promise<void> {
    const seq = this.nextSeq++;
    const key = `seg-${seq}`;
    await this.store(key, bytes);
    const uri = (await this.blobUrl(key, 'video/mp2t')) ?? '';
    if (!uri) return;
    this.segments.push({
      seq,
      durationMs: durationMs || 2_000,
      bytes: bytes.byteLength,
      uri,
      discontinuity,
      key,
    });
    await this.trim();
    this.publish();
  }

  private async trim(): Promise<void> {
    let free: number | undefined;
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.quota && estimate.usage !== undefined)
        free = estimate.quota - estimate.usage;
    } catch {
      free = undefined;
    }
    const kept = evictSegments(
      this.segments,
      windowMsFor(free),
      TIMESHIFT_MAX_BYTES
    );
    const keep = new Set(kept.map((s) => s.seq));
    for (const segment of this.segments) {
      if (keep.has(segment.seq)) continue;
      const blob = this.blobs.get(segment.key);
      if (blob) URL.revokeObjectURL(blob);
      this.blobs.delete(segment.key);
      this.memory.delete(segment.key);
      await this.cache?.delete(segment.key).catch(() => {});
    }
    this.segments = kept as Stored[];
  }

  private publish(): void {
    this.playlist = renderEventPlaylist(
      this.segments,
      this.targetDuration,
      this.mapBlob ?? undefined
    );
    if (this.segments.length >= READY_SEGMENTS) this.resolveReady(true);
  }

  private async download(url: string): Promise<Uint8Array | null> {
    try {
      const response = await fetch(url, {
        headers: this.headers,
        signal: this.abort.signal,
      });
      if (!response.ok) return null;
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      return null;
    }
  }

  private async store(key: string, bytes: Uint8Array): Promise<void> {
    if (!this.cache) {
      this.memory.set(key, bytes);
      return;
    }
    const copy = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    await this.cache.put(
      key,
      new Response(copy, {
        headers: { 'Content-Type': 'application/octet-stream' },
      })
    );
  }

  private async blobUrl(key: string, type: string): Promise<string | null> {
    const held = this.blobs.get(key);
    if (held) return held;
    let bytes = this.memory.get(key) ?? null;
    if (!bytes && this.cache) {
      const hit = await this.cache.match(key);
      if (hit) bytes = new Uint8Array(await hit.arrayBuffer());
    }
    if (!bytes) return null;
    const copy = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([copy], { type }));
    this.blobs.set(key, url);
    return url;
  }
}

async function readRest(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  first: Uint8Array
): Promise<Uint8Array> {
  const chunks = [first];
  let size = first.length;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      size += value.length;
    }
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Browsers refuse to set these on fetch; the engine still sends them natively. */
function browserHeaders(
  headers: Record<string, string>
): Record<string, string> {
  const blocked = /^(user-agent|referer|origin|cookie|host)$/i;
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !blocked.test(name))
  );
}

export async function openBrowserTimeshift(
  url: string,
  headers?: Record<string, string>
): Promise<BrowserTimeshift | null> {
  if (typeof fetch === 'undefined') return null;
  const shift = new BrowserTimeshift(url, headers);
  const ok = await shift.start();
  if (!ok) {
    shift.stop();
    return null;
  }
  return shift;
}
