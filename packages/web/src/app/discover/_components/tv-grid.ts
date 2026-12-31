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
/** Landscape collection pages use three columns and pack as many rows as fit. */
export const TV_LANDSCAPE_COLS = 3;
export const TV_ROW_GAP = 20;

/**
 * How many rows fit in the grid, using the card height that follows from the
 * column width and the tallest card shape on the page. A third row is included
 * when the leftover space holds it.
 */
export function landscapeRowsThatFit(
  gridHeight: number,
  gridWidth: number,
  cols = TV_LANDSCAPE_COLS,
  gap = TV_ROW_GAP,
  aspect = 16 / 9
): number {
  if (gridHeight <= 0 || gridWidth <= 0 || cols <= 0 || aspect <= 0) return 2;
  const colWidth = (gridWidth - gap * (cols - 1)) / cols;
  const cardHeight = colWidth / aspect;
  if (cardHeight <= 0) return 2;
  return Math.max(1, Math.floor((gridHeight + gap) / (cardHeight + gap)));
}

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
  const row = Math.max(0, Math.floor(slot / cols));
  for (let at = row; at >= 0; at -= 1) {
    const candidate = at * cols + col;
    if (candidate < count) return candidate;
  }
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
