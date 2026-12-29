/** Phone card-deck swipe: distance or a flick commits the turn. */
export const DECK_COMMIT_RATIO = 0.22;
export const DECK_FLICK_PX_PER_MS = 0.45;
export const DECK_TAP_SLOP = 8;

export function deckCommit(dx: number, vx: number, width: number): -1 | 0 | 1 {
  const span = Math.max(width, 1);
  if (Math.abs(dx) >= span * DECK_COMMIT_RATIO) return dx < 0 ? 1 : -1;
  if (Math.abs(vx) >= DECK_FLICK_PX_PER_MS && Math.abs(dx) > DECK_TAP_SLOP)
    return vx < 0 || dx < 0 ? 1 : -1;
  return 0;
}

export function deckDragTransform(dx: number): string {
  const tilt = Math.max(-14, Math.min(14, dx / 22));
  return `translate3d(${dx}px, 0, 0) rotate(${tilt}deg)`;
}

export function deckFlyTransform(dir: -1 | 1): string {
  return `translate3d(${dir * 120}%, 0, 0) rotate(${dir * 14}deg)`;
}
