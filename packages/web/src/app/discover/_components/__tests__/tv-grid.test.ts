import { afterEach, describe, expect, it } from 'vitest';
import {
  clampPage,
  clearDiscoverSpot,
  readDiscoverSpot,
  rememberDiscoverSpot,
  tvFocusSlot,
  tvPageCount,
  tvPageOf,
  tvPageSlice,
  tvSlotOnPage,
} from '../tv-grid';

afterEach(() => {
  sessionStorage.clear();
});

describe('TV Discover paging', () => {
  it('counts 4×2 pages and slices the current page', () => {
    expect(tvPageCount(0)).toBe(1);
    expect(tvPageCount(8)).toBe(1);
    expect(tvPageCount(9)).toBe(2);
    expect(tvPageCount(24)).toBe(3);
    expect(
      tvPageSlice(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], 1)
    ).toEqual(['i']);
    expect(tvPageOf(8)).toBe(1);
    expect(tvSlotOnPage(9)).toBe(1);
    expect(tvPageOf(10, 8)).toBe(1);
    expect(tvSlotOnPage(10, 8)).toBe(2);
    expect(tvPageOf(10, 6)).toBe(1);
    expect(tvSlotOnPage(10, 6)).toBe(4);
    expect(tvPageOf(6, 6)).toBe(1);
    expect(tvSlotOnPage(6, 6)).toBe(0);
  });

  it('keeps the column when the last page is short', () => {
    expect(tvFocusSlot(5, 8)).toBe(5);
    expect(tvFocusSlot(7, 3)).toBe(2);
    expect(tvFocusSlot(6, 3)).toBe(2);
    expect(tvFocusSlot(4, 5)).toBe(4);
    expect(clampPage(4, 3)).toBe(2);
    expect(clampPage(-1, 3)).toBe(0);
  });

  it('remembers the page and title so Back from details can restore them', () => {
    rememberDiscoverSpot({
      viewId: 'movies',
      page: 1,
      itemId: 'interstellar',
      index: 4,
    });
    expect(readDiscoverSpot('movies')).toEqual({
      viewId: 'movies',
      page: 1,
      itemId: 'interstellar',
      index: 4,
    });
    expect(readDiscoverSpot('shows')).toBeNull();
    clearDiscoverSpot('movies');
    expect(readDiscoverSpot('movies')).toBeNull();
  });
});
