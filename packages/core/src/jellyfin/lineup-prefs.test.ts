import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLineup,
  displayChannelName,
  lineupScopeKey,
  moveChannel,
  parseLineupPrefs,
  serializeLineupPrefs,
} from './lineup-prefs.js';
import { cleanChannelName } from './channel-name.js';

const channels = [
  { id: 'a', name: 'UK: BBC ONE HD' },
  { id: 'b', name: 'ESPN' },
  { id: 'c', name: 'CNN' },
];

describe('lineup prefs', () => {
  it('parses and serializes a profile document', () => {
    const prefs = parseLineupPrefs({
      hidden: ['c', 'c', ''],
      order: ['b', 'a'],
      names: { a: 'BBC One', b: '  ' },
      groups: [{ id: 'news', name: 'News', channels: ['c', 'a'] }],
    });
    assert.deepEqual(prefs.hidden, ['c']);
    assert.deepEqual(prefs.order, ['b', 'a']);
    assert.deepEqual(prefs.names, { a: 'BBC One' });
    assert.equal(prefs.groups[0]?.name, 'News');
    assert.deepEqual(parseLineupPrefs(serializeLineupPrefs(prefs)), prefs);
  });

  it('hides, reorders and groups without changing another list', () => {
    const prefs = parseLineupPrefs({
      hidden: ['c'],
      order: ['b', 'a', 'c'],
      groups: [{ id: 'sport', name: 'Sport', channels: ['b'] }],
    });
    assert.deepEqual(
      applyLineup(channels, prefs).map((c) => c.id),
      ['b', 'a']
    );
    assert.deepEqual(
      applyLineup(channels, prefs, { includeHidden: true }).map((c) => c.id),
      ['b', 'a', 'c']
    );
    assert.deepEqual(
      applyLineup(channels, prefs, { groupId: 'sport' }).map((c) => c.id),
      ['b']
    );
    assert.deepEqual(
      channels.map((c) => c.id),
      ['a', 'b', 'c']
    );
  });

  it('keeps two profiles apart', () => {
    const alex = parseLineupPrefs({ hidden: ['a'], names: { b: 'Alex ESPN' } });
    const sam = parseLineupPrefs({ hidden: ['b'], names: { a: 'Sam BBC' } });
    assert.deepEqual(
      applyLineup(channels, alex).map((c) => c.id),
      ['b', 'c']
    );
    assert.deepEqual(
      applyLineup(channels, sam).map((c) => c.id),
      ['a', 'c']
    );
    assert.equal(
      displayChannelName(channels[1], alex, true, cleanChannelName),
      'Alex ESPN'
    );
    assert.equal(
      displayChannelName(channels[1], sam, true, cleanChannelName),
      'ESPN'
    );
    assert.notEqual(
      lineupScopeKey('cfg', 'alex'),
      lineupScopeKey('cfg', 'sam')
    );
  });

  it('moves a channel in the visible order', () => {
    assert.deepEqual(moveChannel([], ['a', 'b', 'c'], 'c', -1), [
      'a',
      'c',
      'b',
    ]);
    assert.deepEqual(moveChannel([], ['a', 'b', 'c'], 'a', -1), [
      'a',
      'b',
      'c',
    ]);
  });

  it('moves a filtered channel without dropping the rest of the lineup', () => {
    assert.deepEqual(moveChannel(['a', 'b', 'c', 'd'], ['b', 'd'], 'd', -1), [
      'a',
      'd',
      'c',
      'b',
    ]);
  });

  it('keeps an order longer than a short playlist page', () => {
    const order = Array.from({ length: 9000 }, (_, i) =>
      i.toString(16).padStart(32, '0')
    );
    assert.equal(parseLineupPrefs({ order }).order.length, 9000);
  });

  it('uses a custom name ahead of cleanup, and cleanup ahead of the source', () => {
    const prefs = parseLineupPrefs({ names: { a: 'BBC One' } });
    assert.equal(
      displayChannelName(channels[0], prefs, true, cleanChannelName),
      'BBC One'
    );
    assert.equal(
      displayChannelName(
        channels[0],
        parseLineupPrefs({}),
        true,
        cleanChannelName
      ),
      'BBC ONE'
    );
    assert.equal(
      displayChannelName(
        channels[0],
        parseLineupPrefs({}),
        false,
        cleanChannelName
      ),
      'UK: BBC ONE HD'
    );
  });
});
