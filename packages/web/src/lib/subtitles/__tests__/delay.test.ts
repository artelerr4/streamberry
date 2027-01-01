/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { describe, expect, it } from 'vitest';
import { alignSubtitles, type Span } from '../align';
import { restoredDelayMs } from '../delay-limit';

/** Dialogue spread over more than a minute, which an alignment needs. */
function lines(offsetMs: number): Span[] {
  return Array.from({ length: 40 }, (_, i) => {
    const startMs = 1_000 + i * 1_700 + (i % 5) * 400 + offsetMs;
    return { startMs, endMs: startMs + 800 };
  });
}

describe('automatic subtitle alignment', () => {
  it('finds a small delay inside the automatic limit', () => {
    const found = alignSubtitles(lines(0), lines(-2_000), 15_000);
    expect(found?.delayMs).toBe(2_000);
  });

  it('does not report a 51.8s delay when the search is capped at 15s', () => {
    const found = alignSubtitles(lines(0), lines(-51_800), 15_000);
    expect(found?.confident ?? false).toBe(false);
    expect(Math.abs(found?.delayMs ?? 0)).toBeLessThanOrEqual(15_000);
  });

  it('drops a saved automatic delay past the sync limit and keeps a hand-set one', () => {
    expect(restoredDelayMs({ ms: 51_800 })).toBe(0);
    expect(restoredDelayMs({ ms: 51_800, fixed: true })).toBe(51_800);
    expect(restoredDelayMs({ ms: 2_000 })).toBe(2_000);
    // A version delay is inherited, not set by hand, and is kept.
    expect(restoredDelayMs({ ms: 40_000, inherited: true })).toBe(40_000);
  });
});
