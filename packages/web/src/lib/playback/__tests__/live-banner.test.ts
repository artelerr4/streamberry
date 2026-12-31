/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { describe, expect, it } from 'vitest';
import {
  noteLivePause,
  noteLivePosition,
  startLiveStop,
  visiblePlaybackError,
} from '../banner';

const RATE_LIMIT = '⚠️ Rate limit exceeded. Wait a few minutes and try again.';

describe('live playback banner', () => {
  it('keeps a rate-limit error while the channel has not started', () => {
    expect(visiblePlaybackError(RATE_LIMIT, false, true, false)).toBe(
      RATE_LIMIT
    );
  });

  it('clears a rate-limit banner once the live channel is playing', () => {
    expect(visiblePlaybackError(RATE_LIMIT, true, true, true)).toBeNull();
  });

  it('clears a rate-limit banner once any playback has started', () => {
    expect(
      visiblePlaybackError(
        'the link answered HTTP 429 (too many requests)',
        true,
        false,
        true
      )
    ).toBeNull();
  });

  it('keeps a later failure on a title that is not live', () => {
    expect(visiblePlaybackError('the stream stalled', true, false, true)).toBe(
      'the stream stalled'
    );
  });

  it('shows the live failure after recovery gives up', () => {
    expect(
      visiblePlaybackError('the live stream stopped', true, true, false)
    ).toBe('the live stream stopped');
  });

  it('keeps a live failure while playback is paused or waiting', () => {
    expect(
      visiblePlaybackError('the live stream stopped', true, true, false)
    ).toBe('the live stream stopped');
  });

  it('does not clear a terminal failure before the pause is observed', () => {
    let resume = startLiveStop();
    resume = noteLivePause(resume, false);
    let step = noteLivePosition(resume, 1_000, 500, false);
    step = noteLivePosition(step.resume, 2_000, 500, false);
    expect(step.cleared).toBe(false);
  });

  it('keeps counting advances across buffer-only position events', () => {
    let resume = noteLivePause(startLiveStop(), true);
    resume = noteLivePause(resume, false);
    let step = noteLivePosition(resume, 1_000, 500, false);
    step = noteLivePosition(step.resume, undefined, 500, false);
    step = noteLivePosition(step.resume, 2_000, 500, false);
    expect(step.cleared).toBe(true);
  });
});
