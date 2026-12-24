import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { channelNameMatches, cleanChannelName } from './channel-name.js';

describe('cleanChannelName', () => {
  it('strips a country prefix and a quality tag', () => {
    assert.equal(cleanChannelName('UK: BBC ONE HD'), 'BBC ONE');
    assert.equal(cleanChannelName('|US| ESPN FHD'), 'ESPN');
    assert.equal(cleanChannelName('UK BBC ONE HD'), 'BBC ONE');
    assert.equal(cleanChannelName('[FR] CANAL+ 4K'), 'CANAL+');
  });

  it('strips separators and provider junk without emptying the name', () => {
    assert.equal(
      cleanChannelName('##### SKY SPORTS MAIN EVENT HD #####'),
      'SKY SPORTS MAIN EVENT'
    );
    assert.equal(cleanChannelName('VIP: CNN RAW'), 'CNN');
  });

  it('keeps a name that is only a region or would clean to nothing', () => {
    assert.equal(cleanChannelName('UK'), 'UK');
    assert.equal(cleanChannelName('HD'), 'HD');
    assert.equal(cleanChannelName(''), '');
  });

  it('does not treat a network name as a country prefix', () => {
    assert.equal(cleanChannelName('USA Network'), 'USA Network');
    assert.equal(cleanChannelName('UK Gold'), 'UK Gold');
    assert.equal(cleanChannelName('US OPEN'), 'US OPEN');
    assert.equal(cleanChannelName('US OPEN - Final'), 'US OPEN Final');
  });

  it('leaves the source name available for search', () => {
    const source = 'UK: BBC ONE HD';
    assert.equal(cleanChannelName(source), 'BBC ONE');
    assert.equal(channelNameMatches(source, ['bbc', 'one']), true);
    assert.equal(channelNameMatches(source, ['uk']), true);
    assert.equal(channelNameMatches(source, ['espn']), false);
  });
});
