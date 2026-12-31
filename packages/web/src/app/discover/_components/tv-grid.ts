/** Poster cards that belong to one Discover stage, not a hidden page behind it. */
export function stageCards(root: ParentNode | null): HTMLElement[] {
  if (!root) return [];
  return [
    ...root.querySelectorAll<HTMLElement>(
      '[data-ui="discover-tv-grid"] [data-ui="poster-card"]'
    ),
  ];
}

/** TV Discover shows a 4×2 poster page and pages with the D-pad. */
export const TV_PAGE = 8;
export const TV_COLS = 4;

const SPOT_KEY = 'aiostreams-discover-tv-spot';

export interface DiscoverSpot {
  viewId: string;
  page: number;
  itemId?: string;
  index?: number;
}

export function tvPageCount(total: number, pageSize = TV_PAGE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}

export function tvPageOf(index: number, pageSize = TV_PAGE): number {
  return Math.max(0, Math.floor(index / pageSize));
}

export function tvSlotOnPage(index: number, pageSize = TV_PAGE): number {
  return ((index % pageSize) + pageSize) % pageSize;
}

export function tvPageSlice<T>(
  items: T[],
  page: number,
  pageSize = TV_PAGE
): T[] {
  const start = Math.max(0, page) * pageSize;
  return items.slice(start, start + pageSize);
}

export function clampPage(page: number, pages: number): number {
  if (pages <= 0) return 0;
  return Math.min(Math.max(0, page), pages - 1);
}

/** Keep the same column when a page turn lands on a short last page. */
export function tvFocusSlot(
  slot: number,
  count: number,
  cols = TV_COLS
): number {
  if (count <= 0) return 0;
  const col = ((slot % cols) + cols) % cols;
  const rowStart = slot >= cols ? cols : 0;
  if (rowStart + col < count) return rowStart + col;
  if (col < count) return col;
  return count - 1;
}

export function rememberDiscoverSpot(spot: DiscoverSpot): void {
  try {
    sessionStorage.setItem(SPOT_KEY, JSON.stringify(spot));
  } catch {
    /* private mode */
  }
}

export function readDiscoverSpot(viewId: string): DiscoverSpot | null {
  try {
    const raw = sessionStorage.getItem(SPOT_KEY);
    if (!raw) return null;
    const spot = JSON.parse(raw) as DiscoverSpot;
    if (!spot || spot.viewId !== viewId) return null;
    return {
      viewId,
      page: Math.max(0, Number(spot.page) || 0),
      itemId: spot.itemId,
      index: spot.index,
    };
  } catch {
    return null;
  }
}

export function clearDiscoverSpot(viewId?: string): void {
  try {
    if (!viewId) {
      sessionStorage.removeItem(SPOT_KEY);
      return;
    }
    const spot = readDiscoverSpot(viewId);
    if (spot) sessionStorage.removeItem(SPOT_KEY);
  } catch {
    /* private mode */
  }
}
