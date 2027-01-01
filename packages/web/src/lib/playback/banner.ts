const RATE_LIMIT = /rate limit|too many requests|\b429\b/i;

/** Playhead advance that counts as real playback after a live failure. */
export const LIVE_RESUME_MS = 2_000;

/** A larger step is a seek or a clock jump, not playback. */
const LIVE_STEP_MS = 1_500;

export type LiveBannerPhase = 'idle' | 'failed' | 'resumed';

export interface LiveBanner {
  phase: LiveBannerPhase;
  failedAtMs: number;
  advancedMs: number;
  lastMs: number | undefined;
}

export function isRateLimitMessage(text: string): boolean {
  return RATE_LIMIT.test(text);
}

export function idleLiveBanner(): LiveBanner {
  return {
    phase: 'idle',
    failedAtMs: 0,
    advancedMs: 0,
    lastMs: undefined,
  };
}

/** Recovery gave up. The failure stays until playback moves on. */
export function failLiveBanner(atMs: number): LiveBanner {
  return {
    phase: 'failed',
    failedAtMs: atMs,
    advancedMs: 0,
    lastMs: atMs,
  };
}

/**
 * A rate-limit banner clears once playback has started and is still playing.
 * A live channel that is playing never keeps a stale failure. After live
 * recovery gives up, the failure stays until the playhead has advanced.
 */
export function visiblePlaybackError(
  error: string | null,
  started: boolean,
  live: boolean,
  playing: boolean,
  phase: LiveBannerPhase = 'idle'
): string | null {
  if (!error) return null;
  if (live && phase === 'failed') return error;
  if (!started || !playing) return error;
  if (live || isRateLimitMessage(error)) return null;
  return error;
}

/**
 * Count forward playhead steps after a failure. Buffer-only updates have no
 * timestamp and leave the count alone. Steps while paused, waiting, or not
 * started are not playback. Resume needs 2 s of real playback.
 */
export function noteLiveBannerPosition(
  banner: LiveBanner,
  positionMs: number | undefined,
  playing: boolean
): LiveBanner {
  if (banner.phase !== 'failed' || positionMs === undefined) return banner;
  if (!playing) return { ...banner, lastMs: positionMs };
  const lastMs = banner.lastMs ?? banner.failedAtMs;
  const step = positionMs - lastMs;
  const advancedMs =
    step > 0 && step <= LIVE_STEP_MS
      ? banner.advancedMs + step
      : banner.advancedMs;
  return {
    ...banner,
    lastMs: positionMs,
    advancedMs,
    phase: advancedMs >= LIVE_RESUME_MS ? 'resumed' : 'failed',
  };
}
