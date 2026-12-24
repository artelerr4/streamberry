import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MetaPreview } from '../db/schemas.js';
import type { ChannelGuide, Programme } from './livetv.js';
import {
  rememberSportsGuideWindow,
  rememberedSportsGuideWindows,
  resetSportsGuideState,
  sportsGuideFresh,
  sportsGuideKey,
  sportsGuideNeedsRefresh,
  sportsProgrammesOf,
  SPORTS_GUIDE_REFRESH_MS,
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
