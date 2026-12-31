import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runtimeForLookup } from './index.js';

describe('segment lookup runtime', () => {
  it('uses the playing file length before the catalog runtime', () => {
    const memo = {
      runtimeMs: 7_200_000,
      sources: [
        {
          msid: 'file-a',
          durationMs: 6_900_000,
          live: false,
        },
        {
          msid: 'file-b',
          durationMs: 7_050_000,
          live: false,
        },
      ],
    };
    assert.equal(runtimeForLookup(memo), 7_200_000);
    assert.equal(runtimeForLookup(memo, 'file-b'), 7_050_000);
    assert.equal(
      runtimeForLookup({
        runtimeMs: 7_200_000,
        sources: [
          { msid: 'file-a', durationMs: 6_900_000, live: false },
          { msid: 'file-b', durationMs: 6_900_000, live: false },
        ],
      }),
      6_900_000
    );
  });

  it('falls back to the catalog runtime when the file length is missing', () => {
    assert.equal(
      runtimeForLookup({
        runtimeMs: 7_200_000,
        sources: [{ msid: 'file-a', live: false }],
      }),
      7_200_000
    );
    assert.equal(runtimeForLookup(null), undefined);
  });
});
