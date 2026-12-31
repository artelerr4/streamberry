const RATE_LIMIT = /rate limit|too many requests|\b429\b/i;

export function isRateLimitMessage(text: string): boolean {
  return RATE_LIMIT.test(text);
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

/** Tracks whether a stopped live channel has paused and then started again. */
export interface LiveResume {
  sawPaused: boolean;
  armed: boolean;
  checks: number;
  lastMs: number | undefined;
}

export function startLiveStop(): LiveResume {
  return { sawPaused: false, armed: false, checks: 0, lastMs: undefined };
}

/** Resume counts only after the pause from the terminal failure is observed. */
export function noteLivePause(
  resume: LiveResume,
  paused: boolean | undefined
): LiveResume {
  if (paused === true)
    return { ...resume, sawPaused: true, armed: false, checks: 0 };
  if (paused === false && resume.sawPaused) return { ...resume, armed: true };
  return resume;
}

/**
 * A buffer-only position event has no timestamp and does not reset progress.
 * Two advancing timestamps after playback is armed clear the failure.
 */
export function noteLivePosition(
  resume: LiveResume,
  positionMs: number | undefined,
  stoppedAt: number,
  waiting: boolean
): { resume: LiveResume; cleared: boolean } {
  if (positionMs === undefined) return { resume, cleared: false };
  if (!resume.armed || waiting)
    return {
      resume: { ...resume, checks: 0, lastMs: positionMs },
      cleared: false,
    };
  const advanced =
    positionMs > stoppedAt &&
    (resume.lastMs === undefined || positionMs > resume.lastMs);
  const checks = advanced ? resume.checks + 1 : 0;
  const next = { ...resume, checks, lastMs: positionMs };
  if (checks < 2) return { resume: next, cleared: false };
  return { resume: { ...next, checks: 0 }, cleared: true };
}
