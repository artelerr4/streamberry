import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../index.js';
import type { MetaPreview } from '../db/schemas.js';
import type { AIOStreams } from '../main/index.js';
import { initDb } from '../db/index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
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
  sportsGuideRequestWindow,
  sportsGuideWindow,
  sportsTimeZone,
  sportsTimezoneOffset,
  sportsTodayWindow,
  peekSportsGuide,
  refreshSportsGuides,
  slimSportsGuide,
  compactSportsGuide,
  expandSportsGuide,
  buildSportsGuide,
  listAllChannels,
  dropSportsGuideMemoryForTest,
  sportsGuideStoredTotal,
  sportsGuideStoredBytes,
  sportsMatchedChannels,
  sportsProgrammesOf,
  sportsRefreshChannels,
  keptSportsProgrammes,
  mergeSportsProgrammes,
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

  it('refreshes sports channels and channels that already had a sports programme', () => {
    const news = channel('bbc', 'BBC One', ['News']);
    const espn = channel('espn', 'ESPN', ['Sports']);
    const shop = channel('shop', 'Shopping', ['Entertainment']);
    const previous = {
      from: now,
      to: now + 1,
      builtAt: now,
      partial: false,
      channels: [{ meta: news }, { meta: espn }, { meta: shop }],
      programmes: [
        {
          channel: news,
          channelMeta: news,
          programme: programme('match', 'Premier League Football', ['Sports']),
          catchup: false,
        },
      ],
    } satisfies SportsGuideSnapshot;
    const refresh = sportsRefreshChannels(previous.channels, previous);
    assert.deepEqual(
      refresh.map((listed) => listed.meta.id),
      ['bbc', 'espn']
    );
  });

  it('keeps stored programmes for a channel whose guide read did not finish', () => {
    const news = channel('bbc', 'BBC One', ['News']);
    const stored = {
      channel: news,
      channelMeta: news,
      programme: programme('match', 'Premier League Football', ['Sports']),
      catchup: false,
    };
    const kept = keptSportsProgrammes(
      [stored],
      new Set(['tv|bbc']),
      new Set(['tv|bbc'])
    );
    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.programme.id, 'match');
  });

  it('keeps a programme a partial read fetched and one only the stored day had', () => {
    const news = channel('bbc', 'BBC One', ['News']);
    const fetched = {
      channel: news,
      channelMeta: news,
      programme: programme('evening', 'Evening Football', ['Sports']),
      catchup: false,
    };
    const stored = {
      channel: news,
      channelMeta: news,
      programme: programme('match', 'Premier League Football', ['Sports']),
      catchup: false,
    };
    const merged = mergeSportsProgrammes([fetched], [stored, fetched]);
    assert.deepEqual(
      merged.map((entry) => entry.programme.id),
      ['evening', 'match']
    );
  });

  it('starts an end-only Sports request at the current time', () => {
    const now = Date.parse('2026-12-31T15:04:05.000Z');
    const end = Date.parse('2026-12-31T18:00:00.000Z');
    const window = sportsGuideRequestWindow(undefined, end, now, 0, 'UTC');
    assert.equal(window?.from, now);
    assert.equal(window?.to, end);
  });

  it('uses the same day bounds when a Sports request names no window', () => {
    const first = sportsGuideRequestWindow(
      undefined,
      undefined,
      Date.parse('2026-12-31T23:12:08.408Z'),
      0,
      'UTC'
    );
    const second = sportsGuideRequestWindow(
      undefined,
      undefined,
      Date.parse('2026-12-31T23:12:12.392Z'),
      0,
      'UTC'
    );
    assert.deepEqual(first, second);
    assert.equal(first?.from, Date.parse('2026-12-31T00:00:00.000Z'));
    assert.equal(first?.to, Date.parse('2027-01-01T00:00:00.000Z'));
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

  it('keeps a production-sized day in cache values under 2 MB', async () => {
    await initDb(
      appConfig.bootstrap.databaseUri ?? 'sqlite://./data/db.sqlite'
    );
    await initialiseConfig();
    await resetSportsGuideState();
    const poster =
      'https://cdn.example.test/channels/' + 'p'.repeat(80) + '.png';
    const image =
      'https://cdn.example.test/programmes/' + 'i'.repeat(90) + '.jpg';
    const overview =
      'Live coverage of the match with team news, form, and the starting lineups. '.repeat(
        6
      );
    const listed = (i: number) =>
      ({
        id: `ch${i}`,
        type: 'tv',
        name: `Channel ${i}`,
        poster,
        logo: poster,
        background: poster,
        genres: ['Sports'],
        originalTitle: `Channel ${i}`,
      }) as MetaPreview;
    const channels = Array.from({ length: 7926 }, (_, i) => ({
      meta: listed(i),
      number: String(i + 1),
    }));
    const programmes = Array.from({ length: 4344 }, (_, i) => {
      const meta = listed(i % 1800);
      return {
        channel: meta,
        channelMeta: { ...meta },
        catchup: false,
        programme: {
          id: `prog-${i}`,
          title: `Team ${i} vs Team ${i + 1}`,
          start: now + i * 1000,
          end: now + i * 1000 + 7_200_000,
          overview,
          image,
          genres: ['Sports', 'Football'],
          cast: [],
          directors: [],
        },
      };
    });
    const fat = {
      from: now,
      to: now + 86_400_000,
      builtAt: now,
      partial: false,
      channels,
      programmes,
    } satisfies SportsGuideSnapshot;
    const slim = slimSportsGuide(fat);
    const slimBytes = Buffer.byteLength(JSON.stringify(slim), 'utf8');
    assert.equal(slim.channels.length, 1800);
    assert.equal(slim.programmes.length, 4344);
    assert.equal(slimBytes > 7_000_000, true);
    await storeSportsGuideForTest('scale', slim);
    const largest = sportsGuideStoredBytes('scale', slim.from, slim.to) ?? 0;
    const total = sportsGuideStoredTotal('scale', slim.from, slim.to) ?? 0;
    assert.equal(largest < 1_500_000, true);
    assert.equal(largest < 2_000_000, true);
    dropSportsGuideMemoryForTest();
    const restored = await peekSportsGuide('scale', slim.from, slim.to, now);
    assert.equal(
      restored?.programmes.length,
      4344,
      `restored ${restored?.programmes.length ?? 'missing'} largest ${largest}`
    );
    assert.equal(restored?.channels.length, 1800);
    assert.equal(
      expandSportsGuide(compactSportsGuide(slim)).programmes[0]?.channel.id,
      slim.programmes[0]?.channel.id
    );
    assert.equal(total > largest, true);
    await resetSportsGuideState();
  });

  it('builds a cold production-sized guide in under 15 seconds', async () => {
    await initDb(
      appConfig.bootstrap.databaseUri ?? 'sqlite://./data/db.sqlite'
    );
    await initialiseConfig();
    await resetSportsGuideState();
    const channelCount = 7926;
    const pageSize = 100;
    const delayMs = 25;
    const catalog = {
      type: 'tv',
      id: 'live',
      name: 'Live',
      extra: [{ name: 'skip' }, { name: 'date' }, { name: 'ids' }],
    };
    const metas = Array.from({ length: channelCount }, (_, i) => ({
      id: `ch${i}`,
      type: 'tv',
      name: i < 4344 ? `Sports ${i}` : `Channel ${i}`,
      genres: i < 4344 ? ['Sports'] : ['Entertainment'],
    }));
    let catalogCalls = 0;
    const engine = {
      getUserData: () => ({ uuid: 'scale-user' }),
      getCatalogs: () => [catalog],
      getCatalog: async (_type: string, _id: string, extras?: string) => {
        catalogCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        const params = new URLSearchParams(extras ?? '');
        const skip = Number(params.get('skip') ?? 0);
        const date = params.get('date');
        const ids = params.get('ids')?.split(',').filter(Boolean);
        const source = ids?.length
          ? metas.filter((meta) => ids.includes(meta.id))
          : metas.slice(skip, skip + pageSize);
        return {
          data: source.map((meta) => ({
            ...meta,
            ...(date
              ? {
                  videos: [
                    {
                      id: `${meta.id}-${date}`,
                      title:
                        meta.genres?.[0] === 'Sports'
                          ? `Team ${meta.id} vs United`
                          : 'Evening News',
                      startTime: new Date(now + 3_600_000).toISOString(),
                      endTime: new Date(now + 7_200_000).toISOString(),
                      genres: meta.genres,
                    },
                  ],
                }
              : {}),
          })),
        };
      },
      getMeta: async () => ({ data: null }),
    } as unknown as AIOStreams;
    assert.equal(engine.getCatalogs().length, 1);
    const listed = await listAllChannels(engine, 'scale-build');
    assert.equal(listed.length, channelCount, `listed ${listed.length}`);
    const started = Date.now();
    const snapshot = await buildSportsGuide(
      engine,
      'scale-build',
      now,
      now + 86_400_000
    );
    const ms = Date.now() - started;
    assert.equal(
      snapshot.channels.length > 0,
      true,
      `channels ${snapshot.channels.length} programmes ${snapshot.programmes.length} calls ${catalogCalls} ms ${ms}`
    );
    assert.equal(snapshot.programmes.length, 4344);

    const shortEngine = {
      ...engine,
      getCatalog: async (_type: string, _id: string, extras?: string) => {
        const params = new URLSearchParams(extras ?? '');
        if (params.get('date') || params.get('ids'))
          return engine.getCatalog(_type, _id, extras);
        const skip = Number(params.get('skip') ?? 0);
        const size = skip === 100 ? 40 : pageSize;
        return {
          data: metas.slice(skip, skip + size).map((meta) => ({ ...meta })),
        };
      },
    } as unknown as AIOStreams;
    const shortListed = await listAllChannels(shortEngine, 'scale-short');
    assert.equal(shortListed.length, channelCount);
    assert.equal(ms < 15_000, true);
    assert.equal(catalogCalls > 0, true);
    await resetSportsGuideState();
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
