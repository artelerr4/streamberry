type DiscoverNav = (e: KeyboardEvent) => boolean;

let handler: DiscoverNav | null = null;
let deckTurn: ((dir: -1 | 1) => void) | null = null;

export function setDeckTurn(next: ((dir: -1 | 1) => void) | null): void {
  deckTurn = next;
}

export function turnDiscoverDeck(dir: -1 | 1): void {
  deckTurn?.(dir);
}

/** Discover takes D-pad keys the page's own spatial search would miss. */
export function setDiscoverNav(next: DiscoverNav | null): void {
  handler = next;
}

export function runDiscoverNav(e: KeyboardEvent): boolean {
  return handler?.(e) ?? false;
}
