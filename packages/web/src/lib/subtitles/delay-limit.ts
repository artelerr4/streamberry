export const SUBTITLE_DELAY_LIMIT_MS = 600_000;
/** An automatic sync further off than this is treated as a mismatch, not a delay. */
export const AUTO_SYNC_LIMIT_MS = 15_000;

/** `fixed` when the user set it for the subtitle, which an automatic sync leaves alone. */
export interface SavedDelay {
  ms: number;
  fixed?: boolean;
}

/**
 * The delay to put back on the next playback. A hand-set delay stays.
 * An automatic one past the sync limit is dropped, including one saved
 * before that limit existed.
 */
export function restoredDelayMs(saved: SavedDelay | undefined): number {
  if (!saved) return 0;
  if (!saved.fixed && Math.abs(saved.ms) > AUTO_SYNC_LIMIT_MS) return 0;
  return Math.max(
    -SUBTITLE_DELAY_LIMIT_MS,
    Math.min(SUBTITLE_DELAY_LIMIT_MS, Math.round(saved.ms))
  );
}
