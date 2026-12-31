/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { describe, expect, it } from 'vitest';
import { playbackHealthy, visiblePlaybackError } from '../banner';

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

  it('treats a started live channel that is waiting or paused as not playing', () => {
    expect(playbackHealthy(true, true, false)).toBe(false);
    expect(playbackHealthy(true, false, true)).toBe(false);
    expect(playbackHealthy(true, false, false)).toBe(true);
  });
});
