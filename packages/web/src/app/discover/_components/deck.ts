/** Phone card-deck swipe: distance or a flick commits the turn. */
export const DECK_COMMIT_RATIO = 0.22;
export const DECK_FLICK_PX_PER_MS = 0.45;
export const DECK_TAP_SLOP = 8;
export const DECK_FLY_MS = 280;
export const DECK_VELOCITY_MS = 90;

export function deckCommit(dx: number, vx: number, width: number): -1 | 0 | 1 {
  const span = Math.max(width, 1);
  if (Math.abs(dx) >= span * DECK_COMMIT_RATIO) return dx < 0 ? 1 : -1;
  if (Math.abs(vx) >= DECK_FLICK_PX_PER_MS && Math.abs(dx) > DECK_TAP_SLOP)
    return vx < 0 || dx < 0 ? 1 : -1;
  return 0;
}

/** A cancelled pointer is a swipe only when horizontal travel clearly wins. */
export function deckCancelCommit(
  dx: number,
  dy: number,
  width: number
): -1 | 0 | 1 {
  if (Math.abs(dy) >= Math.abs(dx)) return 0;
  return deckCommit(dx, 0, width);
}

export function deckDragTransform(dx: number): string {
  const tilt = Math.max(-14, Math.min(14, dx / 22));
  return `translate3d(${dx}px, 0, 0) rotate(${tilt}deg)`;
}

/** Continue off-screen in the same direction the finger was moving. */
export function deckExitTransform(dx: number): string {
  const dir = dx < 0 ? -1 : 1;
  return `translate3d(${dir * 120}%, 0, 0) rotate(${dir * 14}deg)`;
}

export function deckPeekTransform(depth: number): string {
  return depth === 1
    ? 'translate3d(14px, -10px, 0) rotate(6deg) scale(0.96)'
    : 'translate3d(-16px, -16px, 0) rotate(-7deg) scale(0.92)';
}

export function deckPrevTransform(): string {
  return 'translate3d(-22%, 0, 0) rotate(-6deg) scale(0.94)';
}

export function deckNextRiseTransform(progress: number): string {
  const t = Math.max(0, Math.min(1, progress));
  return `translate3d(${14 * (1 - t)}px, ${-10 * (1 - t)}px, 0) rotate(${6 * (1 - t)}deg) scale(${0.96 + 0.04 * t})`;
}

export function deckPrevRiseTransform(progress: number): string {
  const t = Math.max(0, Math.min(1, progress));
  return `translate3d(${-22 * (1 - t)}%, 0, 0) rotate(${-6 * (1 - t)}deg) scale(${0.94 + 0.06 * t})`;
}

export function deckRiseProgress(dx: number, width: number): number {
  return Math.max(0, Math.min(1, Math.abs(dx) / Math.max(width * 0.45, 1)));
}

export function deckVelocity(
  samples: { x: number; t: number }[],
  x: number,
  t: number,
  windowMs = DECK_VELOCITY_MS
): number {
  if (!samples.length) return 0;
  let start = samples[0]!;
  for (const sample of samples) {
    if (t - sample.t <= windowMs) {
      start = sample;
      break;
    }
    start = sample;
  }
  return (x - start.x) / Math.max(1, t - start.t);
}

/** A stale drag frame must not repaint after release, snap-back, or fly. */
export function deckPaintAllowed(flying: boolean, dragging: boolean): boolean {
  return dragging && !flying;
}
