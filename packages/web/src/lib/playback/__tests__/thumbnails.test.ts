/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Thumbnail } from '../engine';
import {
  CLOSE_MS,
  PREFETCH_MAX,
  PREFETCH_MIN,
  prefetchPositions,
  thumbnailFeed,
} from '../thumbnails';

vi.mock('@/lib/artwork/shrink', () => ({
  blobAddress: async (blob: Blob) => {
    const src = URL.createObjectURL(blob);
    return { src, revoke: () => URL.revokeObjectURL(src) };
  },
}));

const ASK_MS = 35;
const FILM_MS = 90 * 60_000;

function picture(positionMs: number, src = `/thumbnail/${positionMs}.jpg`) {
  return { positionMs, src } satisfies Thumbnail;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function harness() {
  const wants: { ms: number; showingMs?: number }[] = [];
  let onThumbnail: (thumbnail: Thumbnail | null) => void = () => {};
  let prepared = 0;
  let stopped = 0;
  const feed = thumbnailFeed((callback) => {
    onThumbnail = callback;
    return {
      want(ms, showingMs) {
        wants.push({ ms, showingMs });
      },
      prepare() {
        prepared += 1;
      },
      stop() {
        stopped += 1;
      },
    };
  });
  return {
    feed,
    wants,
    deliver: (thumbnail: Thumbnail | null) => onThumbnail(thumbnail),
    prepared: () => prepared,
    stopped: () => stopped,
  };
}

describe('prefetchPositions', () => {
  it('spaces a feature-length title across 20–36 pictures, nearest first', () => {
    const around = 20 * 60_000;
    const positions = prefetchPositions(FILM_MS, around);
    expect(positions.length).toBeGreaterThanOrEqual(PREFETCH_MIN);
    expect(positions.length).toBeLessThanOrEqual(PREFETCH_MAX);
    const ordered = [...positions].sort((a, b) => a - b);
    const gaps = ordered.slice(1).map((ms, i) => ms - ordered[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(90_000);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(160_000);
    expect(Math.abs(positions[0] - around)).toBeLessThanOrEqual(
      Math.abs(positions.at(-1)! - around)
    );
  });

  it('returns nothing without a duration', () => {
    expect(prefetchPositions(0)).toEqual([]);
  });
});

describe('thumbnailFeed prefetch and cache', () => {
  const revoked: string[] = [];
  let created = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    revoked.length = 0;
    created = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob(['jpeg'], { type: 'image/jpeg' }),
      }))
    );
    vi.spyOn(URL, 'createObjectURL').mockImplementation(
      () => `blob:thumb-${++created}`
    );
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((src) => {
      revoked.push(String(src));
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lets an active want(ms) preempt background prefetch', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(FILM_MS, FILM_MS);
    expect(wants).toHaveLength(1);
    const prefetchMs = wants[0].ms;

    feed.want(12_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect(wants.at(-1)?.ms).toBe(12_000);

    deliver(picture(prefetchMs - 200, '/prefetch.jpg'));
    expect(feed.current()?.src).not.toBe('/prefetch.jpg');

    deliver(picture(11_500, '/seek.jpg'));
    expect(feed.current()).toEqual(picture(11_500, '/seek.jpg'));

    feed.want(null);
    await flush();
    expect(wants.at(-1)?.ms).not.toBe(12_000);
    feed.stop();
  });

  it('returns a cached thumbnail immediately and skips a redundant request', async () => {
    const { feed, wants, deliver } = harness();
    feed.want(10_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect(wants).toEqual([{ ms: 10_000, showingMs: undefined }]);
    deliver(picture(9_200, '/exact.jpg'));
    await flush();
    const cached = feed.current();
    expect(cached?.positionMs).toBe(9_200);

    feed.want(null);
    const asked = wants.length;
    feed.want(10_000 + CLOSE_MS - 500);
    expect(feed.current()?.positionMs).toBe(9_200);
    expect(wants).toHaveLength(asked);
    feed.stop();
  });

  it('shows a nearby prefetch immediately while the exact keyframe is fetched', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(FILM_MS, 0);
    const gridMs = wants[0].ms;
    deliver(picture(gridMs, '/grid.jpg'));
    await flush();
    expect(feed.current()).toBeNull();

    const hover = gridMs + 20_000;
    feed.want(hover);
    expect(feed.current()?.positionMs).toBe(gridMs);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect(wants.at(-1)?.ms).toBe(hover);

    deliver(picture(hover - 400, '/exact.jpg'));
    expect(feed.current()?.positionMs).toBe(hover - 400);
    feed.stop();
  });

  it('keeps chapter keep() and wantRow() ahead of prefetch and intact', async () => {
    const { feed, wants, deliver } = harness();
    feed.keep([30_000, 90_000], 0);
    feed.prefetch(FILM_MS, 0);
    expect(wants.map((w) => w.ms)).toEqual([30_000]);

    deliver(picture(29_500, '/chapter-a.jpg'));
    await flush();
    expect(feed.kept()?.get(30_000)?.positionMs).toBe(29_500);
    expect(wants.at(-1)?.ms).toBe(90_000);

    deliver(picture(89_000, '/chapter-b.jpg'));
    await flush();
    expect(feed.kept()?.get(90_000)?.positionMs).toBe(89_000);
    expect(feed.kept()?.size).toBe(2);

    feed.wantRow([12_000, 18_000], 12_000);
    expect(wants.at(-1)?.ms).toBe(12_000);
    deliver(picture(11_800, '/row.jpg'));
    expect(feed.row()?.get(12_000)?.positionMs).toBe(11_800);

    feed.wantRow(null);
    await flush();
    expect(feed.kept()?.get(30_000)?.positionMs).toBe(29_500);
    expect(feed.kept()?.get(90_000)?.positionMs).toBe(89_000);
    feed.stop();
  });

  it('revokes every held blob URL on stop()', async () => {
    const { feed, wants, deliver } = harness();
    feed.want(8_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(7_500, '/seek.jpg'));
    await flush();

    feed.want(null);
    feed.keep([45_000], 0);
    deliver(picture(44_000, '/chapter.jpg'));
    await flush();

    feed.prefetch(FILM_MS, 0);
    deliver(picture(wants.at(-1)!.ms, '/grid.jpg'));
    await flush();

    const held = created;
    expect(held).toBeGreaterThan(0);
    feed.stop();
    expect(revoked).toHaveLength(held);
    expect(new Set(revoked).size).toBe(held);
  });

  it('does not let a preempted prefetch ask steal a hover keyframe', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(FILM_MS, 0);
    const prefetchMs = wants[0].ms;
    const hover = prefetchMs + 8_000;
    feed.want(hover);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect(wants.at(-1)?.ms).toBe(hover);

    const keyframe = prefetchMs - 500;
    deliver(picture(keyframe, '/hover.jpg'));
    expect(feed.current()).toEqual(picture(keyframe, '/hover.jpg'));
    feed.stop();
  });

  it('does not let a late prefetch replace an exact hover thumbnail', async () => {
    const { feed, wants, deliver } = harness();
    feed.want(10_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(9_500, '/exact.jpg'));
    await flush();
    const exact = feed.current();
    expect(exact?.positionMs).toBe(9_500);

    feed.want(null);
    feed.prefetch(FILM_MS, 0);
    const gridMs = wants.at(-1)!.ms;
    feed.want(10_000);
    expect(feed.current()?.positionMs).toBe(9_500);

    deliver(picture(gridMs, '/late-prefetch.jpg'));
    expect(feed.current()?.src).toBe(exact?.src);
    expect(feed.current()?.positionMs).toBe(9_500);
    feed.stop();
  });

  it('does not treat completed prefetch asks as matches for later pictures', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(FILM_MS, 0);
    const grid = prefetchPositions(FILM_MS, 0);
    for (const position of grid) {
      expect(wants.at(-1)?.ms).toBe(position);
      deliver(picture(position, `/grid-${position}.jpg`));
      await flush();
    }

    const hover = 200_000;
    feed.want(hover);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect(wants.at(-1)?.ms).toBe(hover);

    deliver(picture(160_000, '/far-hover.jpg'));
    expect(feed.current()).toEqual(picture(160_000, '/far-hover.jpg'));
    feed.stop();
  });

  it('stores a late prefetch answer under the timed-out grid slot', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(FILM_MS, 0);
    const first = wants[0].ms;
    await vi.advanceTimersByTimeAsync(5_000);
    const second = wants.at(-1)!.ms;
    expect(second).not.toBe(first);

    deliver(picture(first, '/first-grid.jpg'));
    await flush();
    feed.want(first);
    expect(feed.current()?.positionMs).toBe(first);

    feed.want(null);
    deliver(picture(second, '/second-grid.jpg'));
    await flush();
    feed.want(second);
    expect(feed.current()?.positionMs).toBe(second);
    feed.stop();
  });

  it('does not let a stale hold overwrite a newer cached thumbnail', async () => {
    let releaseOld: (() => void) | undefined;
    const oldReady = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (src: string) => {
        if (String(src).includes('/old.jpg')) await oldReady;
        return {
          ok: true,
          blob: async () => new Blob(['jpeg'], { type: 'image/jpeg' }),
        };
      })
    );

    const { feed, deliver } = harness();
    feed.want(1_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(800, '/old.jpg'));
    expect(feed.current()?.src).toBe('/old.jpg');

    for (let i = 0; i < 70; i++) {
      const at = 20_000 + i * 5_000;
      feed.want(at);
      await vi.advanceTimersByTimeAsync(ASK_MS);
      deliver(picture(at - 200, `/fill-${i}.jpg`));
      await flush();
    }

    feed.want(1_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(900, '/new.jpg'));
    await flush();
    const shown = feed.current();
    expect(shown?.positionMs).toBe(900);
    expect(shown?.src).not.toBe('/old.jpg');
    expect(revoked).not.toContain(shown?.src);

    releaseOld?.();
    await flush();
    expect(feed.current()?.positionMs).toBe(900);
    expect(feed.current()?.src).toBe(shown?.src);
    expect(revoked).not.toContain(shown?.src);

    feed.want(null);
    feed.want(1_000);
    expect(feed.current()?.positionMs).toBe(900);
    expect(feed.current()?.src).toBe(shown?.src);
    feed.stop();
  });

  it('rebuilds the prefetch grid when duration changes', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(60_000, 0);
    expect(wants).toHaveLength(1);
    const shortGrid = wants[0].ms;

    feed.prefetch(FILM_MS, 0);
    const filmGrid = prefetchPositions(FILM_MS, 0);
    expect(wants.at(-1)?.ms).toBe(filmGrid[0]);
    expect(wants.at(-1)?.ms).not.toBe(shortGrid);

    feed.want(12_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(11_500, '/seek.jpg'));
    expect(feed.current()).toEqual(picture(11_500, '/seek.jpg'));
    feed.stop();
  });

  it('keeps an exact hover picture whose keyframe is farther than CLOSE_MS', async () => {
    const { feed, wants, deliver } = harness();
    feed.want(20_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(5_000, '/distant.jpg'));
    await flush();
    const exact = feed.current();
    expect(exact?.positionMs).toBe(5_000);

    feed.want(null);
    feed.prefetch(FILM_MS, 0);
    const gridMs = wants.at(-1)!.ms;
    feed.want(20_000);
    expect(feed.current()?.positionMs).toBe(5_000);

    deliver(picture(gridMs, '/late-prefetch.jpg'));
    expect(feed.current()?.src).toBe(exact?.src);
    expect(feed.current()?.positionMs).toBe(5_000);
    feed.stop();
  });

  it('does not let a plausible late prefetch replace an exact cache hit', async () => {
    const { feed, wants, deliver } = harness();
    feed.want(10_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(9_500, '/exact.jpg'));
    await flush();
    const exact = feed.current();

    feed.want(null);
    feed.prefetch(FILM_MS, 0);
    expect(wants.at(-1)?.ms).toBeGreaterThan(0);
    feed.want(10_000);
    expect(feed.current()?.src).toBe(exact?.src);

    deliver(picture(9_000, '/plausible-prefetch.jpg'));
    expect(feed.current()?.src).toBe(exact?.src);
    expect(feed.current()?.positionMs).toBe(9_500);
    feed.stop();
  });

  it('stops matching a prefetch slot after its frame is used for hover', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(FILM_MS, 0);
    const prefetchMs = wants[0].ms;
    const hover = prefetchMs + 5_000;
    feed.want(hover);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(prefetchMs, '/consumed.jpg'));
    expect(feed.current()?.positionMs).toBe(prefetchMs);

    feed.want(null);
    feed.want(200_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(160_000, '/later-hover.jpg'));
    expect(feed.current()).toEqual(picture(160_000, '/later-hover.jpg'));
    feed.stop();
  });

  it('clears stale prefetch slots when duration rebuilds the grid', async () => {
    const { feed, wants, deliver } = harness();
    feed.prefetch(60_000, 0);
    expect(wants).toHaveLength(1);

    feed.prefetch(FILM_MS, 0);
    feed.want(200_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(100_000, '/rebuilt-hover.jpg'));
    expect(feed.current()).toEqual(picture(100_000, '/rebuilt-hover.jpg'));
    feed.stop();
  });

  it('revokes a displayed blob URL after its cache entry is replaced', async () => {
    const { feed, deliver } = harness();
    feed.want(10_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    deliver(picture(9_500, '/exact.jpg'));
    await flush();
    const shown = feed.current();
    expect(shown?.src.startsWith('blob:')).toBe(true);
    expect(revoked).not.toContain(shown?.src);

    feed.want(50_000);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect(feed.current()?.src).toBe(shown?.src);
    expect(revoked).not.toContain(shown?.src);

    deliver(picture(49_500, '/next.jpg'));
    await flush();
    expect(feed.current()?.src).not.toBe(shown?.src);
    expect(revoked).not.toContain(feed.current()?.src);

    feed.want(null);
    const held = created;
    feed.stop();
    expect(revoked).toContain(shown?.src);
    expect(new Set(revoked).size).toBe(held);
    expect(revoked).toHaveLength(held);
  });
});
/* eslint-enable lingui/no-unlocalized-strings */
