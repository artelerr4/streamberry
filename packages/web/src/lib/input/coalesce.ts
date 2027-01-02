import { currentHost } from '@/lib/hosts';
import type { Direction } from './focus';

/** Rows (or columns) a coalesced burst may travel in one frame. */
export const MAX_ROWS_PER_FRAME = 3;
export const MAX_COLS_PER_FRAME = 4;

const DELTA: Record<Direction, { x: number; y: number }> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Net movement of a burst: opposing presses cancel. */
export function netMove(dirs: readonly Direction[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const dir of dirs) {
    x += DELTA[dir].x;
    y += DELTA[dir].y;
  }
  return { x, y };
}

/** Caps a net move so one frame never jumps more than a few rows or columns. */
export function capMove(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(-MAX_COLS_PER_FRAME, Math.min(MAX_COLS_PER_FRAME, x)),
    y: Math.max(-MAX_ROWS_PER_FRAME, Math.min(MAX_ROWS_PER_FRAME, y)),
  };
}

export function cappedNet(dirs: readonly Direction[]): {
  x: number;
  y: number;
  burst: boolean;
} {
  const net = netMove(dirs);
  const capped = capMove(net.x, net.y);
  return {
    ...capped,
    burst: dirs.length > 1,
  };
}

/**
 * The Android TV renderer drains every queued key before it draws. Coalescing
 * there keeps a burst to one navigation step a frame. Phone and desktop keep
 * applying each press as it arrives.
 */
export function coalesceTvMoves(): boolean {
  const host = currentHost();
  return host.name === 'android-app' && host.tv === true;
}

type Apply = (dir: Direction, steps: number, burst: boolean) => boolean;

let pending: Direction[] = [];
let frame = 0;
let apply: Apply | null = null;
let lastBurst = false;

export const lastMoveWasBurst = () => lastBurst;

function flush(): void {
  frame = 0;
  const dirs = pending;
  pending = [];
  const run = apply;
  apply = null;
  if (!dirs.length || !run) return;
  const { x, y, burst } = cappedNet(dirs);
  lastBurst = burst;
  if (y) run(y > 0 ? 'down' : 'up', Math.abs(y), burst);
  if (x) run(x > 0 ? 'right' : 'left', Math.abs(x), burst);
}

/** Queues a directional press; the net, capped move runs once before the next frame. */
export function queueTvMove(dir: Direction, run: Apply): boolean {
  apply = run;
  pending.push(dir);
  lastBurst = pending.length > 1;
  if (!frame) frame = requestAnimationFrame(flush);
  return true;
}

/** Applies any queued burst now, so Select or Back sees the landed focus. */
export function flushTvMoves(): void {
  if (!pending.length && !frame) return;
  if (frame) cancelAnimationFrame(frame);
  flush();
}

/** Drops a queued burst, as when leaving the page. */
export function resetTvMoves(): void {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  pending = [];
  apply = null;
  lastBurst = false;
}
