let deckTurn: ((dir: -1 | 1) => void) | null = null;
let deckSelect: (() => void) | null = null;

export function setDeckTurn(next: ((dir: -1 | 1) => void) | null): void {
  deckTurn = next;
}

export function turnDiscoverDeck(dir: -1 | 1): void {
  deckTurn?.(dir);
}

export function setDeckSelect(next: (() => void) | null): void {
  deckSelect = next;
}

export function selectDiscoverDeck(): void {
  deckSelect?.();
}
