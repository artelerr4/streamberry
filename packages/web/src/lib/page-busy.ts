/** Quiet period after the last scroll, swipe, or touch before the page is idle. */
export const PAGE_BUSY_QUIET_MS = 180;

type Listener = () => void;

let busy = false;
let watching = 0;
let timer = 0;
const listeners = new Set<Listener>();

function announce(): void {
  for (const listener of listeners) listener();
}

function setBusy(next: boolean): void {
  if (busy === next) return;
  busy = next;
  announce();
}

function bump(): void {
  setBusy(true);
  window.clearTimeout(timer);
  timer = window.setTimeout(() => setBusy(false), PAGE_BUSY_QUIET_MS);
}

function onPointerMove(event: Event): void {
  // Hovering with no button held is not a scroll or swipe.
  if (event instanceof PointerEvent && event.buttons === 0) return;
  bump();
}

const EVENTS = [
  'scroll',
  'wheel',
  'touchstart',
  'touchmove',
  'pointerdown',
] as const;

function startWatching(): void {
  for (const type of EVENTS)
    window.addEventListener(type, bump, { capture: true, passive: true });
  window.addEventListener('pointermove', onPointerMove, {
    capture: true,
    passive: true,
  });
}

function stopWatching(): void {
  for (const type of EVENTS)
    window.removeEventListener(type, bump, { capture: true });
  window.removeEventListener('pointermove', onPointerMove, { capture: true });
  window.clearTimeout(timer);
  timer = 0;
  setBusy(false);
}

/** True while a scroll, swipe, or touch is under way, plus a short quiet period. */
export function pageBusy(): boolean {
  return busy;
}

export function onPageBusy(listener: Listener): () => void {
  listeners.add(listener);
  watching++;
  if (watching === 1 && typeof window !== 'undefined') startWatching();
  return () => {
    listeners.delete(listener);
    watching = Math.max(0, watching - 1);
    if (watching === 0 && typeof window !== 'undefined') stopWatching();
  };
}
