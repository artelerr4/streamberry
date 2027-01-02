/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onPageBusy, pageBusy, PAGE_BUSY_QUIET_MS } from '../page-busy';

describe('page busy during scroll and swipe', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('marks the page busy on touch and restores idle after the quiet period', () => {
    vi.useFakeTimers();
    const seen: boolean[] = [];
    const stop = onPageBusy(() => seen.push(pageBusy()));
    try {
      expect(pageBusy()).toBe(false);
      window.dispatchEvent(new Event('touchstart'));
      expect(pageBusy()).toBe(true);
      vi.advanceTimersByTime(PAGE_BUSY_QUIET_MS - 1);
      expect(pageBusy()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(pageBusy()).toBe(false);
      expect(seen).toEqual([true, false]);
    } finally {
      stop();
    }
  });

  it('ignores unpressed pointer moves and treats a drag as busy', () => {
    vi.useFakeTimers();
    const stop = onPageBusy(() => {});
    try {
      window.dispatchEvent(
        new PointerEvent('pointermove', { buttons: 0, bubbles: true })
      );
      expect(pageBusy()).toBe(false);
      window.dispatchEvent(
        new PointerEvent('pointermove', { buttons: 1, bubbles: true })
      );
      expect(pageBusy()).toBe(true);
    } finally {
      stop();
    }
  });
});
