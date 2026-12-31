import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MetaPreview } from '../db/schemas.js';
import type { ChannelGuide, Programme } from './livetv.js';
import {
  rememberSportsGuideWindow,
  rememberedSportsGuideWindows,
  resetSportsGuideState,
  deferredSportsGuideSnapshot,
  keepExistingSportsGuide,
  sportsChannelName,
  sportsGuideFresh,
  sportsGuideKey,
  sportsGuideNeedsRefresh,
  sportsGuideWindow,
  sportsTimeZone,
  sportsTimezoneOffset,
  sportsTodayWindow,
  peekSportsGuide,
  refreshSportsGuides,
  slimSportsGuide,
  sportsMatchedChannels,
  sportsProgrammesOf,
  clearSportsGuideSqlForTest,
  storeSportsGuideForTest,
  SPORTS_GUIDE_MAX_SPAN_MS,
  SPORTS_GUIDE_REFRESH_MS,
  SPORTS_GUIDE_TTL,
  type SportsGuideSnapshot,
} from '../index.js';

const now = Date.parse('2026-12-24T18:00:00Z');

const channel = (
  id: string,
  name: string,
  genres: string[] = []
): MetaPreview =>
  ({
    id,
    type: 'tv',
    name,
    genres,
  }) as MetaPreview;

const programme = (
  id: string,
  title: string,
  genres: string[] = []
): Programme => ({
  id,
  title,
  start: now,
  end: now + 3_600_000,
  genres,
  cast: [],
  directors: [],
});

describe('prepared sports guide', () => {
  it('keeps a sports programme that airs on a channel that is not a sports channel', () => {
    const bbc = channel('bbc', 'BBC One', ['News']);
    const espn = channel('espn', 'ESPN', ['Sports']);
    const guide = new Map<string, ChannelGuide>([
      [
        'tv|bbc',
        {
          programmes: [
            programme('news', 'Evening News', ['News']),
            programme('match', 'Premier League Football', ['Sports']),
          ],
        },
      ],
      [
        'tv|espn',
        { programmes: [programme('studio', 'SportsCenter', ['Sports'])] },
      ],
    ]);
    const kept = sportsProgrammesOf([{ meta: bbc }, { meta: espn }], guide);
    assert.deepEqual(kept.map((item) => item.programme.id).sort(), [
      'match',
      'studio',
    ]);
    assert.equal(
      kept.find((item) => item.programme.id === 'match')?.channel.id,
      'bbc'
    );
  });

  it('classifies a match from the same source name the Sports page uses', () => {
    const listed = {
      id: 'ch1',
      type: 'tv',
      name: 'Channel 1',
      originalTitle: 'ESPN',
    } as MetaPreview;
    assert.equal(sportsChannelName(listed), 'ESPN');
    const unnamed = { id: 'espn-2', type: 'tv' } as MetaPreview;
    assert.equal(sportsChannelName(unnamed), 'espn-2');
    const kept = sportsProgrammesOf(
      [{ meta: listed }],
      new Map([
        ['tv|ch1', { programmes: [programme('game', 'W Michigan at Texas')] }],
      ])
    );
    assert.deepEqual(
      kept.map((item) => item.programme.id),
      ['game']
    );
  });

  it('keeps a complete prepared day when a rebuild comes back partial', () => {
    const complete = {
      from: now,
      to: now + 1,
      builtAt: now,
      partial: false,
      channels: [],
      programmes: [
        {
          channel: channel('espn', 'ESPN'),
          channelMeta: channel('espn', 'ESPN'),
          programme: programme('studio', 'SportsCenter', ['Sports']),
          catchup: false,
        },
      ],
    } satisfies SportsGuideSnapshot;
    const partial = {
      ...complete,
      builtAt: now + 1,
      partial: true,
      programmes: [],
    } satisfies SportsGuideSnapshot;
    assert.equal(keepExistingSportsGuide(complete, partial), true);
    assert.equal(keepExistingSportsGuide(partial, complete), false);
    assert.equal(keepExistingSportsGuide(undefined, partial), false);
    const deferred = deferredSportsGuideSnapshot(
      complete,
      now + SPORTS_GUIDE_REFRESH_MS
    );
    assert.equal(
      sportsGuideNeedsRefresh(deferred, now + SPORTS_GUIDE_REFRESH_MS),
      false
    );
  });

  it('treats a prepared day as fresh until the refresh window, then due', () => {
    const snapshot = {
      from: now,
      to: now + 1,
      builtAt: now,
      partial: false,
      channels: [],
      programmes: [],
    } satisfies SportsGuideSnapshot;
    assert.equal(sportsGuideFresh(snapshot, now + 60_000), true);
    assert.equal(
      sportsGuideNeedsRefresh(snapshot, now + SPORTS_GUIDE_REFRESH_MS - 1),
      false
    );
    assert.equal(
      sportsGuideNeedsRefresh(snapshot, now + SPORTS_GUIDE_REFRESH_MS),
      true
    );
    assert.equal(sportsGuideNeedsRefresh(undefined, now), true);
    assert.equal(SPORTS_GUIDE_REFRESH_MS < 300_000, true);
  });

  it('prepares the local Sports day from midnight to the next midnight', () => {
    const window = sportsTodayWindow(now);
    assert.equal(window.from, new Date(now).setHours(0, 0, 0, 0));
    assert.equal(window.to > window.from, true);
    assert.equal(window.to - window.from <= SPORTS_GUIDE_MAX_SPAN_MS, true);
  });

  it('prepares the viewer Sports day when the server clock is in another zone', () => {
    const eastern = sportsTodayWindow(now, 300);
    assert.equal(eastern.from, Date.parse('2026-12-24T05:00:00Z'));
    assert.equal(eastern.to, Date.parse('2026-12-25T05:00:00Z'));
    const japan = sportsTodayWindow(now, -540);
    assert.equal(japan.from, Date.parse('2026-12-24T15:00:00Z'));
    assert.equal(japan.to, Date.parse('2026-12-25T15:00:00Z'));
    assert.equal(sportsTimezoneOffset(300), 300);
    assert.equal(sportsTimezoneOffset(15 * 60), undefined);
  });

  it('prepares a 23-hour Sports day when the viewer zone changes clocks', () => {
    const spring = Date.parse('2026-03-08T16:00:00Z');
    const window = sportsTodayWindow(spring, 300, 'America/New_York');
    assert.equal(window.from, Date.parse('2026-03-08T05:00:00Z'));
    assert.equal(window.to, Date.parse('2026-03-09T04:00:00Z'));
    assert.equal(window.to - window.from, 23 * 60 * 60_000);
    assert.equal(sportsTimeZone('America/New_York'), 'America/New_York');
    assert.equal(sportsTimeZone('Not/AZone'), undefined);
  });

  it('accepts one Sports day and rejects an unbounded guide window', () => {
    assert.deepEqual(sportsGuideWindow(now, now + 86_400_000), {
      from: now,
      to: now + 86_400_000,
    });
    assert.equal(sportsGuideWindow(now, now), null);
    assert.equal(
      sportsGuideWindow(now, now + SPORTS_GUIDE_MAX_SPAN_MS + 1),
      null
    );
  });

  it('keeps only the channels that carry a sports programme', () => {
    const snapshot = {
      from: now,
      to: now + 1,
      builtAt: now,
      partial: false,
      channels: [
        { meta: channel('sky', 'Sky Sports') },
        { meta: channel('news', 'BBC News') },
      ],
      programmes: [
        {
          channel: channel('sky', 'Sky Sports'),
          channelMeta: channel('sky', 'Sky Sports'),
          programme: programme('ars', 'Arsenal vs Chelsea', ['Football']),
          catchup: false,
        },
      ],
    } satisfies SportsGuideSnapshot;
    assert.deepEqual(
      sportsMatchedChannels(snapshot).map((listed) => listed.meta.id),
      ['sky']
    );
  });

  it('stores only matched channels, well under the cache value limit', () => {
    const channels = [
      { meta: channel('sky', 'Sky Sports', ['Sports']) },
      ...Array.from({ length: 8_000 }, (_, i) => ({
        meta: {
          ...channel(`ch${i}`, `Channel ${i}`, ['Entertainment']),
          description: 'x'.repeat(400),
        },
      })),
    ];
    const fat = {
      from: now,
      to: now + 86_400_000,
      builtAt: now,
      partial: false,
      channels,
      programmes: [
        {
          channel: channel('sky', 'Sky Sports', ['Sports']),
          channelMeta: channel('sky', 'Sky Sports', ['Sports']),
          programme: programme('ars', 'Arsenal vs Chelsea', ['Football']),
          catchup: false,
        },
      ],
    } satisfies SportsGuideSnapshot;
    const raw = Buffer.byteLength(JSON.stringify(fat), 'utf8');
    const slim = slimSportsGuide(fat);
    const bytes = Buffer.byteLength(JSON.stringify(slim), 'utf8');
    assert.equal(raw > 2_000_000, true);
    assert.equal(slim.channels.length, 1);
    assert.equal(bytes < 2_000_000, true);
  });

  it('keeps a 50 MB guide small enough to cache', () => {
    const channels = Array.from({ length: 8_000 }, (_, i) => ({
      meta: {
        ...channel(`ch${i}`, `Channel ${i}`, ['Entertainment']),
        description: 'x'.repeat(6_500),
      },
    }));
    channels[0] = { meta: channel('sky', 'Sky Sports', ['Sports']) };
    const fat = {
      from: now,
      to: now + 86_400_000,
      builtAt: now,
      partial: false,
      channels,
      programmes: [
        {
          channel: channel('sky', 'Sky Sports', ['Sports']),
          channelMeta: channel('sky', 'Sky Sports', ['Sports']),
          programme: programme('ars', 'Arsenal vs Chelsea', ['Football']),
          catchup: false,
        },
      ],
    } satisfies SportsGuideSnapshot;
    const raw = Buffer.byteLength(JSON.stringify(fat), 'utf8');
    const slim = slimSportsGuide(fat);
    const bytes = Buffer.byteLength(JSON.stringify(slim), 'utf8');
    assert.equal(raw >= 50_000_000, true);
    assert.equal(slim.channels.length, 1);
    assert.equal(bytes < 2_000_000, true);
  });

  it('does not rebuild a prepared day that is still fresh', async () => {
    await resetSportsGuideState();
    const builtAt = Date.now();
    const snapshot = {
      from: now,
      to: now + 1,
      builtAt,
      partial: false,
      channels: [],
      programmes: [],
    } satisfies SportsGuideSnapshot;
    await storeSportsGuideForTest('scope', snapshot);
    rememberSportsGuideWindow('scope', now, now + 1, builtAt);
    let rebuilds = 0;
    const result = await refreshSportsGuides(async () => {
      rebuilds += 1;
      return null;
    }, builtAt);
    assert.equal(rebuilds, 0);
    assert.equal(result.refreshed, 0);
    assert.equal(result.skipped, 1);
    await resetSportsGuideState();
  });

  it('keeps the source name and genre links the Sports page classifies with', () => {
    const listed = {
      id: 'ch1',
      type: 'tv',
      name: 'Channel 1',
      originalTitle: 'ESPN',
      links: [
        {
          name: 'Sports',
          category: 'Genres',
          url: 'stremio:///discover/tv/sports',
        },
      ],
    } as MetaPreview;
    const slim = slimSportsGuide({
      from: now,
      to: now + 1,
      builtAt: now,
      partial: false,
      channels: [{ meta: listed }],
      programmes: [
        {
          channel: listed,
          channelMeta: listed,
          programme: {
            ...programme('game', 'W Michigan at Texas'),
            certification: 'PG',
          },
          catchup: false,
        },
      ],
    });
    assert.equal(slim.channels[0]?.meta.originalTitle, 'ESPN');
    assert.deepEqual(slim.channels[0]?.meta.genres, ['Sports']);
    assert.equal(slim.programmes[0]?.channelMeta.originalTitle, 'ESPN');
    assert.equal(slim.programmes[0]?.programme.certification, 'PG');
  });

  it('drops a prepared day from memory after the cache lifetime', async () => {
    await resetSportsGuideState();
    const snapshot = {
      from: now,
      to: now + 1,
      builtAt: now,
      partial: false,
      channels: [],
      programmes: [],
    } satisfies SportsGuideSnapshot;
    await storeSportsGuideForTest('scope', snapshot);
    await clearSportsGuideSqlForTest();
    assert.equal(
      (await peekSportsGuide('scope', now, now + 1, now))?.builtAt,
      now
    );
    assert.equal(
      await peekSportsGuide(
        'scope',
        now,
        now + 1,
        now + SPORTS_GUIDE_TTL * 1000 + 1
      ),
      undefined
    );
    await resetSportsGuideState();
  });

  it('keys a prepared day by configuration scope and the requested window', () => {
    assert.equal(
      sportsGuideKey('user-a', 10, 20),
      sportsGuideKey('user-a', 10, 20)
    );
    assert.notEqual(
      sportsGuideKey('user-a', 10, 20),
      sportsGuideKey('user-b', 10, 20)
    );
    assert.notEqual(
      sportsGuideKey('user-a', 10, 20),
      sportsGuideKey('user-a', 20, 30)
    );
  });

  it('remembers a requested window and forgets one nobody has opened', async () => {
    await resetSportsGuideState();
    rememberSportsGuideWindow('scope', 1, 2, now);
    rememberSportsGuideWindow('scope', 3, 4, now - 7 * 60 * 60_000);
    const kept = rememberedSportsGuideWindows(now);
    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.from, 1);
    await resetSportsGuideState();
  });
});
