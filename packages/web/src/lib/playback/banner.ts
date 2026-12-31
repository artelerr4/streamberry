const RATE_LIMIT = /rate limit|too many requests|\b429\b/i;

export function isRateLimitMessage(text: string): boolean {
  return RATE_LIMIT.test(text);
}

/**
 * A live channel that is playing never keeps a failure banner, and a
 * rate-limit message clears as soon as playback starts.
 */
export function visiblePlaybackError(
  error: string | null,
  started: boolean,
  live: boolean
): string | null {
  if (!error) return null;
  if (started && (live || isRateLimitMessage(error))) return null;
  return error;
}
