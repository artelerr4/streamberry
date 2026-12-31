import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseIntroHater } from './introhater-parse.js';

describe('IntroHater episode segments', () => {
  it('maps community labels and drops the 90-second default intro', () => {
    const segments = parseIntroHater([
      { start: 10, end: 40, label: 'intro', votes: 3 },
      { start: 0, end: 90, label: 'op', votes: 8 },
      { start: 100, end: 130, label: 'recap', votes: 1 },
      { start: 1200, end: 1260, label: 'credits', votes: 2 },
      { start: 5, end: 6, label: 'intro', votes: 1 },
      { start: 1, end: 20, label: 'unknown', votes: 1 },
    ]);
    assert.deepEqual(
      segments.map((s) => [s.type, s.startMs, s.endMs, s.provider]),
      [
        ['Intro', 10_000, 40_000, 'introhater'],
        ['Recap', 100_000, 130_000, 'introhater'],
        ['Outro', 1_200_000, 1_260_000, 'introhater'],
      ]
    );
  });

  it('treats a bad body as no markers', () => {
    assert.deepEqual(parseIntroHater(null), []);
    assert.deepEqual(parseIntroHater({}), []);
  });
});
