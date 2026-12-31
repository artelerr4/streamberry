import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { programmesOf } from '../index.js';

describe('programme certification', () => {
  it('keeps the certification a guide puts on the programme', () => {
    const [programme] = programmesOf({
      videos: [
        {
          id: 'ch-1:now',
          title: 'Kids Show',
          startTime: '2026-12-31T21:00:00.000Z',
          endTime: '2026-12-31T22:00:00.000Z',
          certification: 'PG',
        },
      ],
    });
    assert.equal(programme?.certification, 'PG');
  });
});
