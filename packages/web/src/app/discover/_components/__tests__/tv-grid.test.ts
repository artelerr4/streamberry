import { afterEach, describe, expect, it } from 'vitest';
import {
  clampPage,
  clearDiscoverSpot,
  readDiscoverSpot,
  rememberDiscoverSpot,
  landscapeRowsThatFit,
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
    expect(tvFocusSlot(7, 5, 3)).toBe(4);
    expect(clampPage(4, 3)).toBe(2);
    expect(clampPage(-1, 3)).toBe(0);
  });

  it('fits-landscape-rows', () => {
    // 720×360 leaves room for two 16:9 rows in three columns, not three.
    expect(landscapeRowsThatFit(360, 720)).toBe(2);
    // A taller grid fits a third row once the card height and gaps allow it.
    expect(landscapeRowsThatFit(520, 720)).toBe(3);
    expect(landscapeRowsThatFit(0, 720)).toBe(2);
    // A poster card is taller than 16:9, so the same grid fits fewer rows.
    expect(landscapeRowsThatFit(520, 720, 3, 20, 2 / 3)).toBe(1);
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
