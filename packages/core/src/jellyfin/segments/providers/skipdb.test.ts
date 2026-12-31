import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSkipDb, SKIPDB_MIN_MOVIE_MS } from './skipdb-parse.js';

const durationMs = 120 * 60 * 1000;

describe('SkipDB movie segments', () => {
  it('keeps exact and shifted times and stops credits at a mid-credits scene', () => {
    const segments = parseSkipDb(
      {
        segments: {
          intro: { start_ms: 12_000, end_ms: 90_000, match: 'exact' },
          recap: { start_ms: 0, end_ms: 20_000, match: 'agnostic' },
          outro: { start_ms: 6_600_000, end_ms: 7_200_000, match: 'shifted' },
          preview: { start_ms: 6_900_000, end_ms: 6_960_000, match: 'exact' },
        },
      },
      durationMs
    );
    assert.deepEqual(
      segments.map((s) => [s.type, s.startMs, s.endMs, s.provider]),
      [
        ['Intro', 12_000, 90_000, 'skipdb'],
        ['Outro', 6_600_000, 6_900_000, 'skipdb'],
      ]
    );
  });

  it('drops out-of-range matches, short files and credits in the first half', () => {
    assert.deepEqual(
      parseSkipDb(
        {
          segments: {
            intro: { start_ms: 10_000, end_ms: 40_000, match: 'out-of-range' },
            outro: { start_ms: 1_000_000, end_ms: 1_200_000, match: 'exact' },
          },
        },
        durationMs
      ),
      []
    );
    assert.equal(10 * 60 * 1000 < SKIPDB_MIN_MOVIE_MS, true);
  });

  it('treats a missing or malformed body as no markers', () => {
    assert.deepEqual(parseSkipDb(null, durationMs), []);
    assert.deepEqual(parseSkipDb({ segments: null }, durationMs), []);
    assert.deepEqual(parseSkipDb('nope', durationMs), []);
  });
});
