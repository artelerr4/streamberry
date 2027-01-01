/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { describe, expect, it } from 'vitest';
import {
  failLiveBanner,
  idleLiveBanner,
  noteLiveBannerPosition,
  visiblePlaybackError,
  type LiveBanner,
  type LiveBannerPhase,
} from '../banner';

const RATE_LIMIT = '⚠️ Rate limit exceeded. Wait a few minutes and try again.';

describe('live playback banner', () => {
  it.each([
    {
      name: 'keeps a rate-limit error before playback starts',
      error: RATE_LIMIT,
      started: false,
      live: true,
      playing: false,
      phase: 'idle' as const,
      shown: RATE_LIMIT,
    },
    {
      name: 'clears a rate-limit banner once the live channel is playing',
      error: RATE_LIMIT,
      started: true,
      live: true,
      playing: true,
      phase: 'idle' as const,
      shown: null,
    },
    {
      name: 'clears a rate-limit banner once any playback is playing',
      error: 'the link answered HTTP 429 (too many requests)',
      started: true,
      live: false,
      playing: true,
      phase: 'idle' as const,
      shown: null,
    },
    {
      name: 'keeps a later failure on a title that is not live',
      error: 'the stream stalled',
      started: true,
      live: false,
      playing: true,
      phase: 'idle' as const,
      shown: 'the stream stalled',
    },
    {
      name: 'shows the live failure while the channel is failed',
      error: 'the live stream stopped',
      started: true,
      live: true,
      playing: true,
      phase: 'failed' as const,
      shown: 'the live stream stopped',
    },
    {
      name: 'clears the live failure after playback resumes',
      error: 'the live stream stopped',
      started: true,
      live: true,
      playing: true,
      phase: 'resumed' as const,
      shown: null,
    },
    {
      name: 'keeps a live failure while playback is paused',
      error: 'the live stream stopped',
      started: true,
      live: true,
      playing: false,
      phase: 'idle' as const,
      shown: 'the live stream stopped',
    },
  ])('$name', ({ error, started, live, playing, phase, shown }) => {
    expect(visiblePlaybackError(error, started, live, playing, phase)).toBe(
      shown
    );
  });
});

describe('live banner state', () => {
  const play = (
    banner: LiveBanner,
    positions: Array<number | undefined>,
    playing = true
  ) =>
    positions.reduce(
      (current, positionMs) =>
        noteLiveBannerPosition(current, positionMs, playing),
      banner
    );

  it.each([
    {
      name: 'idle ignores playhead updates',
      start: idleLiveBanner(),
      positions: [1_000, 3_000],
      phase: 'idle' as LiveBannerPhase,
    },
    {
      name: 'a failure stays failed before 2 s of playback',
      start: failLiveBanner(10_000),
      positions: [10_500, 11_000, 11_500, 11_900],
      phase: 'failed' as LiveBannerPhase,
    },
    {
      name: '2 s of forward playback resumes',
      start: failLiveBanner(10_000),
      positions: [10_500, 11_000, 11_500, 12_000],
      phase: 'resumed' as LiveBannerPhase,
    },
    {
      name: 'buffer-only updates do not reset the advance',
      start: failLiveBanner(10_000),
      positions: [10_500, undefined, 11_000, undefined, 11_500, 12_000],
      phase: 'resumed' as LiveBannerPhase,
    },
    {
      name: 'a clock jump does not count as playback',
      start: failLiveBanner(10_000),
      positions: [14_000, 14_500],
      phase: 'failed' as LiveBannerPhase,
    },
    {
      name: 'a stalled playhead does not resume',
      start: failLiveBanner(10_000),
      positions: [10_000, 10_000, 10_000],
      phase: 'failed' as LiveBannerPhase,
    },
    {
      name: 'a new channel press starts idle again',
      start: idleLiveBanner(),
      positions: [20_000, 22_000],
      phase: 'idle' as LiveBannerPhase,
    },
  ])('$name', ({ start, positions, phase }) => {
    expect(play(start, positions).phase).toBe(phase);
  });

  it('does not resume from playhead movement while playback is not running', () => {
    expect(
      play(failLiveBanner(10_000), [10_500, 11_000, 11_500, 12_000], false)
        .phase
    ).toBe('failed');
  });
});
