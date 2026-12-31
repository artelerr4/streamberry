import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pickSportsDbTeam, rasterBadgeType } from './sports-badge.js';

describe('sports badges', () => {
  it('accepts raster signatures and rejects markup', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const gif = Buffer.from('GIF89a');
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from('WEBP'),
    ]);
    assert.equal(rasterBadgeType(png), 'image/png');
    assert.equal(rasterBadgeType(jpeg), 'image/jpeg');
    assert.equal(rasterBadgeType(gif), 'image/gif');
    assert.equal(rasterBadgeType(webp), 'image/webp');
    assert.equal(rasterBadgeType(Buffer.from('<html><script>')), undefined);
    assert.equal(
      rasterBadgeType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')),
      undefined
    );
  });

  it('uses a partial team name only when one team matches', () => {
    const teams = [
      { strTeam: 'Manchester United' },
      { strTeam: 'Manchester City' },
    ];
    assert.equal(pickSportsDbTeam('Manchester', teams), undefined);
    assert.equal(
      pickSportsDbTeam('Manchester United', teams)?.strTeam,
      'Manchester United'
    );
    assert.equal(
      pickSportsDbTeam('United', [{ strTeam: 'Manchester United' }])?.strTeam,
      'Manchester United'
    );
  });
});
