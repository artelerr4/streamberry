export const SUBTITLE_DELAY_LIMIT_MS = 600_000;
export const AUTO_SYNC_LIMIT_MS = 15_000;

/** A stored automatic delay past the sync limit is not used. A hand-set delay is. */
export function loadedDelayMs(saved: { ms: number; fixed?: boolean }): number {
  if (!saved.fixed && Math.abs(saved.ms) > AUTO_SYNC_LIMIT_MS) return 0;
  return saved.ms;
}
