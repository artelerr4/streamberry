import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchFixture,
  parseMatchup,
  type SportsFixture,
} from './sports-match.js';

const start = Date.parse('2026-12-31T20:00:00Z');

const fixture = (
  sport: SportsFixture['sport'],
  away: string,
  home: string
): SportsFixture => ({
  id: `${away}-${home}`,
  sport,
  start,
  home: { name: home, badge: `https://example.test/${home}.png` },
  away: { name: away, badge: `https://example.test/${away}.png` },
});

describe('sports matchups', () => {
  it('reads both sides of a guide title', () => {
    assert.deepEqual(parseMatchup('Premier League: Arsenal vs Chelsea'), {
      away: 'Arsenal',
      home: 'Chelsea',
    });
    assert.deepEqual(parseMatchup('Baltimore Ravens at Cincinnati Bengals'), {
      away: 'Baltimore Ravens',
      home: 'Cincinnati Bengals',
    });
    assert.equal(parseMatchup('Football Replay Stanford'), null);
  });

  it('matches a fixture on the same day and sport', () => {
    const fixtures = [
      fixture('football', 'Arsenal', 'Chelsea'),
      fixture('american-football', 'Baltimore Ravens', 'Cincinnati Bengals'),
    ];
    const soccer = matchFixture(
      'Premier League: Arsenal vs Chelsea',
      'football',
      start,
      fixtures
    );
    assert.equal(soccer?.home.badge, 'https://example.test/Chelsea.png');
    const nfl = matchFixture(
      'Ravens at Bengals',
      'american-football',
      start,
      fixtures
    );
    assert.equal(nfl?.away.name, 'Baltimore Ravens');
    assert.equal(
      matchFixture('Arsenal vs Chelsea', 'basketball', start, fixtures),
      undefined
    );
    const late = {
      ...fixture('american-football', 'Baltimore Ravens', 'Cincinnati Bengals'),
      start: Date.parse('2027-01-01T01:15:00Z'),
    };
    assert.equal(
      matchFixture(
        'Baltimore Ravens at Cincinnati Bengals',
        'american-football',
        Date.parse('2026-12-31T20:00:00Z'),
        [late]
      )?.away.name,
      'Baltimore Ravens'
    );
  });
});
