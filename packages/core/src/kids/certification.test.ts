import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  KIDS_CAP_MAX_AGE,
  minimumAge,
  regionOf,
  strictestAge,
  strictestKnownAge,
} from './certification.js';

describe('kids certification ages', () => {
  it('maps US film and TV marks, including the G/PG/PG-13 caps', () => {
    assert.equal(minimumAge('G'), 0);
    assert.equal(minimumAge('PG'), 7);
    assert.equal(minimumAge('PG-13'), 13);
    assert.equal(minimumAge('R'), 17);
    assert.equal(minimumAge('TV-Y'), 0);
    assert.equal(minimumAge('TV-Y7'), 7);
    assert.equal(minimumAge('TV-G'), 0);
    assert.equal(minimumAge('TV-PG'), 10);
    assert.equal(minimumAge('TV-14'), 14);
    assert.equal(minimumAge('TV-MA'), 17);
    assert.ok(minimumAge('PG')! <= KIDS_CAP_MAX_AGE.PG);
    assert.ok(minimumAge('TV-PG')! <= KIDS_CAP_MAX_AGE.PG);
    assert.ok(minimumAge('PG-13')! <= KIDS_CAP_MAX_AGE['PG-13']);
    assert.ok(minimumAge('TV-14')! <= KIDS_CAP_MAX_AGE['PG-13']);
    assert.ok(minimumAge('R')! > KIDS_CAP_MAX_AGE['PG-13']);
  });

  it('reads numbered systems and country-specific marks', () => {
    assert.equal(minimumAge('FSK 16'), 16);
    assert.equal(minimumAge('12'), 12);
    assert.equal(minimumAge('MA15+'), 15);
    assert.equal(minimumAge('T', 'IT'), 0);
    assert.equal(minimumAge('Btl', 'SE'), 0);
    assert.equal(minimumAge('A', 'DK'), 0);
    assert.equal(minimumAge('A', 'ES'), 0);
    assert.equal(minimumAge('UA', 'IN'), 12);
    assert.equal(minimumAge('A', 'IN'), 18);
    assert.equal(minimumAge('U', 'GB'), 0);
    assert.equal(minimumAge('12A', 'GB'), 12);
  });

  it('treats unreadable and exempt marks as missing', () => {
    assert.equal(minimumAge('NR'), null);
    assert.equal(minimumAge('E'), null);
    assert.equal(minimumAge(''), null);
    assert.equal(minimumAge('12 16'), null);
  });

  it('takes the stricter of two ages and a region from language', () => {
    assert.equal(strictestAge(7, 13), 13);
    assert.equal(strictestAge(null, 7), 7);
    assert.equal(regionOf('en-GB'), 'GB');
    assert.equal(regionOf('it'), 'IT');
    assert.equal(regionOf(undefined), 'US');
  });

  it('uses the strictest country meaning when the rating country is unknown', () => {
    assert.equal(strictestKnownAge('A', 'ES'), 18);
    assert.equal(strictestKnownAge('A', 'IN'), 18);
    assert.equal(strictestKnownAge('PG', 'US'), 7);
  });
});
