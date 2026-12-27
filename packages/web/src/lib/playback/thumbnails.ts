import { blobAddress, type BlobAddress } from '@/lib/artwork/shrink';
import type { PlayerEngine, Thumbnail } from './engine';

/** The seek bar's picture: the newest answer to the positions it asks for, cleared when it stops asking. */
export interface ThumbnailFeed {
  /** Asks for the keyframe at or before `ms`, or with null, for none. */
  want(ms: number | null): void;
  current(): Thumbnail | null;
  /** Asks for a picture at each of `positions`, nearest `focusMs` first, or with null, for none. */
  wantRow(positions: number[] | null, focusMs?: number): void;
  /** The row's pictures by position, or null when the file has none. */
  row(): ReadonlyMap<number, Thumbnail> | null;
  /** As `wantRow`, but only while nothing else asks, and kept until the feed stops. */
  keep(positions: number[], focusMs?: number): void;
  /** The kept pictures by position, or null when the file has none. */
  kept(): ReadonlyMap<number, Thumbnail> | null;
  /**
   * Queues a coarse grid of seek-bar pictures, nearest `aroundMs` first.
   * Runs only while nothing else asks, and never replaces chapter pictures.
   */
  prefetch(durationMs: number, aroundMs?: number): void;
  subscribe(listener: () => void): () => void;
}

/** Faster pictures don't look smoother, and each costs the app a decode and the page a draw. */
const ASK_MS = 35;
/** How long a row waits on a picture before moving on without it. */
const ROW_WAIT_MS = 5000;
/** Pictures a row keeps for positions it no longer shows, for going back. */
const ROW_KEPT = 16;
/** How long an ask may still be answered, after the app drops it for a newer one. */
const ANSWERABLE_MS = 15_000;
/** Target gap between background seek-bar pictures, inside 90–120 seconds. */
export const PREFETCH_SPACING_MS = 105_000;
export const PREFETCH_MIN = 20;
export const PREFETCH_MAX = 36;
/** A cached picture this close to the hover is the one asked for. */
export const CLOSE_MS = 4_000;
/** A keyframe this far before the hover is still a plausible answer for it. */
const SEEK_SLACK_MS = 30_000;
/** Decoded seek-bar pictures kept in memory, prefetch and hover together. */
const SEEK_CACHE = 64;

export type Open = (
  onThumbnail: (thumbnail: Thumbnail | null) => void
) => ReturnType<NonNullable<PlayerEngine['thumbnails']>>;

interface Ask {
  seek: boolean;
  row: boolean;
  kept: boolean;
  prefetch: boolean;
  at: number;
}

interface Cached {
  askedMs: number;
  thumbnail: Thumbnail;
  prefetch: boolean;
  address?: BlobAddress;
}

export const nearestFirst = (positions: number[], focusMs: number) =>
  [...positions].sort((a, b) => Math.abs(a - focusMs) - Math.abs(b - focusMs));

/** Evenly spaced positions across `durationMs`, nearest `aroundMs` first. */
export function prefetchPositions(durationMs: number, aroundMs = 0): number[] {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return [];
  let count = Math.round(durationMs / PREFETCH_SPACING_MS);
  if (durationMs >= PREFETCH_MIN * 90_000)
    count = Math.max(PREFETCH_MIN, count);
  count = Math.min(PREFETCH_MAX, Math.max(1, count));
  const step = durationMs / count;
  const positions = Array.from({ length: count }, (_, i) =>
    Math.min(durationMs - 1, Math.max(0, Math.round(i * step + step / 2)))
  );
  return nearestFirst(positions, aroundMs);
}

export function thumbnailFeed(
  open: Open
): ThumbnailFeed & { prepare(): void; stop(): void } {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  let current: Thumbnail | null = null;
  let wanted: number | null = null;
  let hoverExact = false;
  let none = false;
  let stopped = false;
  let asked = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /*
   * Answers name their keyframe, not the position asked. The smallest open ask
   * at or after it always has that keyframe, whichever ask it answers.
   */
  const asks = new Map<number, Ask>();
  // Rows ask one position at a time, since the app answers only the newest.
  let rowWanted: number[] = [];
  let row = new Map<number, Thumbnail>();
  const rowSkipped = new Set<number>();
  let keptWanted: number[] = [];
  let kept = new Map<number, Thumbnail>();
  const keptDone = new Set<number>();
  const keptSkipped = new Set<number>();
  const addresses: BlobAddress[] = [];
  let asking: { ms: number; kind: 'row' | 'kept' | 'prefetch' } | null = null;
  let askTimer: ReturnType<typeof setTimeout> | undefined;
  let prefetchWanted: number[] = [];
  let prefetchForMs = 0;
  const prefetchDone = new Set<number>();
  const prefetchSkipped = new Set<number>();
  /** Prefetch positions still waiting on an answer, including timed-out ones. */
  const prefetchAsked = new Set<number>();
  let prefetchSpacing = PREFETCH_SPACING_MS;
  const seekCache = new Map<number, Cached>();
  const seekHolds = new Map<number, number>();
  const retired = new Map<string, BlobAddress>();
  let inflight: 'seek' | 'row' | 'kept' | 'prefetch' | null = null;

  const flushRetired = () => {
    for (const [src, address] of retired) {
      if (src === current?.src) continue;
      address.revoke();
      retired.delete(src);
    }
  };
  const show = (next: Thumbnail | null) => {
    if (next === current) return;
    current = next;
    if (next === null) hoverExact = false;
    flushRetired();
    notify();
  };
  const showExact = (next: Thumbnail) => {
    hoverExact = true;
    show(next);
  };
  const showPreview = (next: Thumbnail) => {
    hoverExact = false;
    show(next);
  };
  const note = (ms: number, by: keyof Omit<Ask, 'at'>) => {
    const now = performance.now();
    for (const [p, ask] of asks)
      if (now - ask.at > ANSWERABLE_MS) asks.delete(p);
    const ask = asks.get(ms) ?? {
      seek: false,
      row: false,
      kept: false,
      prefetch: false,
      at: 0,
    };
    ask[by] = true;
    ask.at = now;
    asks.set(ms, ask);
  };
  const abandonPrefetchAsk = (ms: number) => {
    const ask = asks.get(ms);
    if (!ask?.prefetch) return;
    ask.prefetch = false;
    if (!ask.seek && !ask.row && !ask.kept) asks.delete(ms);
  };
  const ownerOf = (keyframeMs: number) => {
    let owner: number | undefined;
    let last: number | undefined;
    let prefetchOwner: number | undefined;
    let prefetchLast: number | undefined;
    for (const [p, ask] of asks) {
      const live = ask.seek || ask.row || ask.kept;
      if (live) {
        if (p >= keyframeMs && (owner === undefined || p < owner)) owner = p;
        if (last === undefined || p > last) last = p;
      } else if (ask.prefetch) {
        if (
          p >= keyframeMs &&
          (prefetchOwner === undefined || p < prefetchOwner)
        )
          prefetchOwner = p;
        if (prefetchLast === undefined || p > prefetchLast) prefetchLast = p;
      }
    }
    // Before the first keyframe, positions are answered with it.
    return owner ?? last ?? prefetchOwner ?? prefetchLast;
  };
  const drop = () => {
    clearTimeout(askTimer);
    if (asking?.kind === 'prefetch') {
      abandonPrefetchAsk(asking.ms);
      if (inflight === 'prefetch') inflight = null;
    }
    asking = null;
  };
  const distance = (thumbnail: Thumbnail, ms: number, askedMs?: number) =>
    Math.min(
      Math.abs(thumbnail.positionMs - ms),
      askedMs === undefined ? Infinity : Math.abs(askedMs - ms)
    );
  const closest = (ms: number, windowMs: number, prefetchOnly = false) => {
    let best: Cached | undefined;
    let bestDist = windowMs;
    for (const entry of seekCache.values()) {
      if (prefetchOnly && !entry.prefetch) continue;
      const dist = distance(entry.thumbnail, ms, entry.askedMs);
      if (dist <= bestDist) {
        best = entry;
        bestDist = dist;
      }
    }
    return best;
  };
  const showingExact = () => wanted !== null && current !== null && hoverExact;
  const touch = (askedMs: number) => {
    const entry = seekCache.get(askedMs);
    if (!entry) return;
    seekCache.delete(askedMs);
    seekCache.set(askedMs, entry);
  };
  const retireOrRevoke = (address: BlobAddress | undefined) => {
    if (!address) return;
    if (address.src === current?.src) {
      retired.set(address.src, address);
      return;
    }
    if (retired.delete(address.src)) {
      address.revoke();
      return;
    }
    address.revoke();
  };
  const evict = () => {
    while (seekCache.size > SEEK_CACHE) {
      let victim: number | undefined;
      for (const [ms, entry] of seekCache) {
        if (entry.thumbnail.src === current?.src) continue;
        if (!entry.prefetch) {
          victim = ms;
          break;
        }
        if (victim === undefined) victim = ms;
      }
      if (victim === undefined) break;
      const entry = seekCache.get(victim);
      seekCache.delete(victim);
      retireOrRevoke(entry?.address);
    }
  };
  const remember = (
    askedMs: number,
    thumbnail: Thumbnail,
    prefetch: boolean
  ) => {
    const previous = seekCache.get(askedMs);
    if (previous?.address && previous.thumbnail.src !== thumbnail.src)
      retireOrRevoke(previous.address);
    seekCache.delete(askedMs);
    seekCache.set(askedMs, {
      askedMs,
      thumbnail,
      prefetch: prefetch || !!previous?.prefetch,
    });
    seekHolds.set(askedMs, (seekHolds.get(askedMs) ?? 0) + 1);
    evict();
  };
  // The app's server copy may be gone by the time a list shows it.
  const hold = async (
    ms: number,
    thumbnail: Thumbnail,
    into: 'kept' | 'seek',
    prefetch = false,
    gen?: number
  ) => {
    try {
      const res = await fetch(thumbnail.src);
      if (!res.ok) throw new Error(String(res.status));
      const address = await blobAddress(await res.blob());
      if (stopped) return address.revoke();
      if (into === 'kept') {
        addresses.push(address);
        kept = new Map(kept).set(ms, { ...thumbnail, src: address.src });
        notify();
        return;
      }
      const previous = seekCache.get(ms);
      if (
        gen !== seekHolds.get(ms) ||
        !previous ||
        previous.thumbnail.src !== thumbnail.src
      )
        return address.revoke();
      const held = { ...thumbnail, src: address.src };
      seekCache.delete(ms);
      seekCache.set(ms, {
        askedMs: ms,
        thumbnail: held,
        prefetch: prefetch || !!previous.prefetch,
        address,
      });
      evict();
      if (
        current &&
        ((current.positionMs === thumbnail.positionMs &&
          current.src === thumbnail.src) ||
          current.src === previous.address?.src)
      )
        show(held);
      else notify();
      if (previous.address && previous.address.src !== address.src)
        retireOrRevoke(previous.address);
    } catch {
      if (into === 'kept') {
        keptDone.delete(ms);
        keptSkipped.add(ms);
      }
    }
  };
  const cacheSeek = (
    askedMs: number,
    thumbnail: Thumbnail,
    prefetch: boolean
  ) => {
    remember(askedMs, thumbnail, prefetch);
    void hold(askedMs, thumbnail, 'seek', prefetch, seekHolds.get(askedMs));
  };
  const finishPrefetch = (askedMs: number) => {
    prefetchAsked.delete(askedMs);
    prefetchDone.add(askedMs);
    abandonPrefetchAsk(askedMs);
  };
  const matchesPrefetch = (thumbnail: Thumbnail) => {
    for (const p of prefetchAsked)
      if (Math.abs(p - thumbnail.positionMs) <= prefetchSpacing) return true;
    return false;
  };
  const prefetchSlotFor = (thumbnail: Thumbnail) => {
    let best: number | undefined;
    let bestDist = Infinity;
    const consider = (p: number) => {
      if (prefetchDone.has(p)) return;
      const dist = Math.abs(p - thumbnail.positionMs);
      if (dist < bestDist) {
        best = p;
        bestDist = dist;
      }
    };
    for (const p of prefetchAsked) consider(p);
    if (asking?.kind === 'prefetch') consider(asking.ms);
    if (best !== undefined && bestDist <= prefetchSpacing) return best;
  };
  const consumePrefetch = (thumbnail: Thumbnail) => {
    const slot = prefetchSlotFor(thumbnail);
    if (
      slot !== undefined &&
      Math.abs(thumbnail.positionMs - slot) <= SEEK_SLACK_MS
    )
      finishPrefetch(slot);
  };
  const plausible = (thumbnail: Thumbnail, at: number) =>
    thumbnail.positionMs <= at + 1_000 &&
    at - thumbnail.positionMs <= SEEK_SLACK_MS;
  const latePrefetch = (thumbnail: Thumbnail) => {
    if (inflight === 'prefetch') return true;
    if (inflight === 'seek' && wanted !== null) {
      if (plausible(thumbnail, wanted)) return false;
      return matchesPrefetch(thumbnail);
    }
    if ((inflight === 'kept' || inflight === 'row') && asking) {
      if (plausible(thumbnail, asking.ms)) return false;
      return matchesPrefetch(thumbnail);
    }
    if (wanted !== null) {
      if (plausible(thumbnail, wanted)) return false;
      return matchesPrefetch(thumbnail);
    }
    return matchesPrefetch(thumbnail);
  };
  const ask = (ms: number, kind: 'row' | 'kept' | 'prefetch') => {
    asking = { ms, kind };
    askTimer = setTimeout(() => {
      (kind === 'kept'
        ? keptSkipped
        : kind === 'row'
          ? rowSkipped
          : prefetchSkipped
      ).add(ms);
      if (kind === 'prefetch') abandonPrefetchAsk(ms);
      asking = null;
      if (inflight === kind) inflight = null;
      askNext();
    }, ROW_WAIT_MS);
    note(ms, kind);
    inflight = kind;
    if (kind === 'prefetch') prefetchAsked.add(ms);
    requests.want(ms);
  };
  const rowLacks = () =>
    rowWanted.find((p) => !row.has(p) && !rowSkipped.has(p));
  const prefetchLacks = () =>
    prefetchWanted.find(
      (p) =>
        !prefetchDone.has(p) && !prefetchSkipped.has(p) && !closest(p, CLOSE_MS)
    );
  const askNext = () => {
    if (asking || none || stopped) return;
    const forRow = rowLacks();
    if (forRow !== undefined) return ask(forRow, 'row');
    // Kept pictures wait, so they never slow down the ones being looked at.
    if (wanted !== null) return;
    const toKeep = keptWanted.find(
      (p) => !keptDone.has(p) && !keptSkipped.has(p)
    );
    if (toKeep !== undefined) return ask(toKeep, 'kept');
    const toPrefetch = prefetchLacks();
    if (toPrefetch !== undefined) ask(toPrefetch, 'prefetch');
  };
  const clearPrefetchGrid = () => {
    if (asking?.kind === 'prefetch') drop();
    clearTimeout(askTimer);
    if (inflight === 'prefetch') inflight = null;
    prefetchDone.clear();
    prefetchSkipped.clear();
    prefetchAsked.clear();
    for (const ms of [...asks.keys()]) abandonPrefetchAsk(ms);
  };

  const requests = open((thumbnail) => {
    if (!thumbnail) {
      none = true;
      drop();
      current = null;
      hoverExact = false;
      prefetchWanted = [];
      flushRetired();
      return notify();
    }
    if (latePrefetch(thumbnail)) {
      const askedMs = prefetchSlotFor(thumbnail) ?? thumbnail.positionMs;
      finishPrefetch(askedMs);
      cacheSeek(askedMs, thumbnail, true);
      if (
        wanted !== null &&
        !showingExact() &&
        distance(thumbnail, wanted) <= prefetchSpacing
      )
        showPreview(thumbnail);
      if (asking?.kind === 'prefetch' && asking.ms === askedMs) {
        drop();
        inflight = null;
        askNext();
      } else if (inflight === 'prefetch' && asking?.kind !== 'prefetch')
        inflight = null;
      return;
    }
    const ms = ownerOf(thumbnail.positionMs);
    const owner = ms === undefined ? undefined : asks.get(ms);
    if (ms === undefined || !owner) {
      inflight = null;
      consumePrefetch(thumbnail);
      if (showingExact()) return;
      return show(wanted === null ? null : thumbnail);
    }
    asks.delete(ms);
    consumePrefetch(thumbnail);
    if (owner.seek) {
      if (wanted === null) show(null);
      else showExact(thumbnail);
      cacheSeek(ms, thumbnail, false);
    }
    if (owner.row && rowWanted.length) {
      row = new Map(row).set(ms, thumbnail);
      notify();
    }
    if (owner.kept && !keptDone.has(ms)) {
      keptDone.add(ms);
      void hold(ms, thumbnail, 'kept');
    }
    if (owner.prefetch) {
      finishPrefetch(ms);
      cacheSeek(ms, thumbnail, true);
    }
    inflight = null;
    if (asking?.ms === ms) {
      drop();
      askNext();
    }
  });
  return {
    want(ms) {
      wanted = ms;
      if (ms === null) {
        hoverExact = false;
        show(null);
        return askNext();
      }
      // The app drops it for newer asks, so it's asked again once these stop.
      if (asking?.kind === 'kept' || asking?.kind === 'prefetch') drop();
      const exact = closest(ms, CLOSE_MS);
      if (exact) {
        clearTimeout(timer);
        timer = undefined;
        touch(exact.askedMs);
        showExact(exact.thumbnail);
        if (inflight === 'prefetch') inflight = null;
        return;
      }
      hoverExact = false;
      const nearby = closest(ms, prefetchSpacing, true);
      if (nearby) {
        touch(nearby.askedMs);
        showPreview(nearby.thumbnail);
      }
      if (none || timer) return;
      const send = () => {
        timer = undefined;
        asked = performance.now();
        if (wanted === null) return;
        const hit = closest(wanted, CLOSE_MS);
        if (hit) {
          touch(hit.askedMs);
          showExact(hit.thumbnail);
          if (inflight === 'prefetch') inflight = null;
          return;
        }
        note(wanted, 'seek');
        inflight = 'seek';
        requests.want(wanted, current?.positionMs);
      };
      const wait = asked + ASK_MS - performance.now();
      if (wait <= 0) send();
      else timer = setTimeout(send, wait);
    },
    wantRow(positions, focusMs = 0) {
      if (!positions) {
        rowWanted = [];
        rowSkipped.clear();
        if (row.size) row = new Map();
        return askNext();
      }
      rowWanted = nearestFirst(positions, focusMs);
      const stale = [...row.keys()].filter((p) => !positions.includes(p));
      if (stale.length > ROW_KEPT) {
        row = new Map(row);
        for (const p of stale.slice(0, stale.length - ROW_KEPT)) row.delete(p);
      }
      if (
        (asking?.kind === 'kept' || asking?.kind === 'prefetch') &&
        rowLacks() !== undefined
      )
        drop();
      askNext();
    },
    row: () => (none ? null : row),
    keep(positions, focusMs = 0) {
      keptWanted = nearestFirst(positions, focusMs);
      keptSkipped.clear();
      if (asking?.kind === 'prefetch') drop();
      askNext();
    },
    kept: () => (none ? null : kept),
    prefetch(durationMs, aroundMs = 0) {
      if (none || stopped) return;
      if (prefetchWanted.length && prefetchForMs === durationMs) return;
      const positions = prefetchPositions(durationMs, aroundMs);
      if (!positions.length) return;
      if (prefetchWanted.length) clearPrefetchGrid();
      prefetchForMs = durationMs;
      prefetchSpacing = Math.max(
        PREFETCH_SPACING_MS,
        durationMs / positions.length
      );
      prefetchWanted = positions;
      askNext();
    },
    prepare() {
      if (!none) requests.prepare();
    },
    current: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      drop();
      requests.stop();
      for (const address of addresses) address.revoke();
      for (const entry of seekCache.values()) entry.address?.revoke();
      for (const address of retired.values()) address.revoke();
      retired.clear();
      seekCache.clear();
    },
  };
}
