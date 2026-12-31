const RATE_LIMIT = /rate limit|too many requests|\b429\b/i;

export function isRateLimitMessage(text: string): boolean {
  return RATE_LIMIT.test(text);
}

/** Healthy playback: started, not waiting, and not paused. */
export function playbackHealthy(
  started: boolean,
  waiting: boolean,
  paused: boolean
): boolean {
  return started && !waiting && !paused;
}

/**
 * A rate-limit banner clears once playback has started and is still playing.
 * A live channel that is playing never keeps a stale failure. After live
 * recovery gives up, the channel is no longer playing and the failure stays.
 */
export function visiblePlaybackError(
  error: string | null,
  started: boolean,
  live: boolean,
  playing: boolean
): string | null {
  if (!error) return null;
  if (!started || !playing) return error;
  if (live || isRateLimitMessage(error)) return null;
  return error;
}
