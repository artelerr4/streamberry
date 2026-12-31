import { describe, expect, it } from 'vitest';
import {
  eventFollowsTeams,
  followedFirst,
  groupSportsEvents,
  leagueOf,
  sportKindOf,
} from '@aiostreams/core/src/jellyfin/sports';
import {
  sportsChannelsUnavailable,
  sportsFallbackChannelsReady,
  sportsGameUnavailable,
  sportsUsesChannelFallback,
} from '../fallback';
import {
  preparedSportsSource,
  sportsGuidePollMs,
  sportsGuideSupportKey,
  sportsPlaybackPending,
} from '../play';
import type { BaseItemDto } from '@/lib/jellyfin/types';

const now = Date.parse('2026-12-31T18:00:00Z');

describe('Sports page grouping', () => {
  it('groups a game, names its sport and league, and lists followed teams first', () => {
    const events = groupSportsEvents(
      [
        {
          id: 'a',
          title: 'Premier League: Arsenal vs Chelsea',
          start: now - 1000,
          end: now + 1000,
          channelId: 'sky',
          channelName: 'Sky Sports',
        },
        {
          id: 'b',
          title: 'Lakers vs Celtics',
          start: now + 2000,
          end: now + 3000,
          channelId: 'nba',
          channelName: 'NBA TV',
        },
      ],
      [
        { id: 'sky', name: 'Sky Sports' },
        { id: 'nba', name: 'NBA TV' },
      ],
      now
    );
    expect(sportKindOf(events[0]!.title)).toBe('football');
    expect(leagueOf(events[0]!.title)).toBe('Premier League');
    expect(eventFollowsTeams(events[1]!, ['Lakers'])).toBe(true);
    expect(
      followedFirst(events, ['Lakers']).map((event) => event.title)
    ).toEqual(['Lakers vs Celtics', 'Premier League: Arsenal vs Chelsea']);
    expect(events[0]!.channelIds[0]).toBe('sky');
  });

  it('keeps a cached guide and waits for the full channel list on fallback', () => {
    expect(
      sportsUsesChannelFallback({ isError: true, data: { Programmes: [] } })
    ).toBe(false);
    expect(sportsUsesChannelFallback({ isError: true })).toBe(true);
    expect(
      sportsFallbackChannelsReady({
        isError: false,
        isPending: true,
        isLoading: false,
      })
    ).toBe(false);
    expect(
      sportsFallbackChannelsReady({
        isError: false,
        isPending: false,
        isLoading: true,
      })
    ).toBe(false);
    expect(
      sportsFallbackChannelsReady({
        isError: false,
        isPending: false,
        isLoading: false,
      })
    ).toBe(true);
    expect(
      sportsFallbackChannelsReady({
        isError: true,
        isPending: false,
        isLoading: false,
      })
    ).toBe(true);
    expect(
      sportsChannelsUnavailable({ isError: true, channels: [{ Id: 'sky' }] })
    ).toBe(false);
    expect(sportsChannelsUnavailable({ isError: true, channels: [] })).toBe(
      true
    );
    expect(
      sportsGameUnavailable({ isError: true, isFetched: true }, { Id: 'game' })
    ).toBe(false);
    expect(
      sportsGameUnavailable({ isError: true, isFetched: true }, undefined)
    ).toBe(true);
  });

  it('plays the stream the Sports list already resolved', () => {
    expect(
      preparedSportsSource({
        Id: 'sky',
        MediaSources: [
          { Id: 'notice', Type: 'Placeholder' },
          {
            Id: 'live-1',
            Path: '/Videos/sky/stream',
            aiostreams: { id: 'stream-1' },
          },
        ],
      } as BaseItemDto)?.Id
    ).toBe('stream-1');
    expect(preparedSportsSource({ Id: 'sky' })).toBeUndefined();
  });

  it('keys a Sports day by the player support that chose its streams', () => {
    expect(
      sportsGuideSupportKey({
        headers: true,
        youtube: false,
        torrent: true,
        usenet: false,
      })
    ).toEqual([true, false, true, false]);
    expect(
      sportsGuideSupportKey({
        headers: true,
        youtube: false,
        torrent: false,
        usenet: false,
      })
    ).not.toEqual(
      sportsGuideSupportKey({
        headers: true,
        youtube: false,
        torrent: true,
        usenet: false,
      })
    );
  });

  it('keeps asking for a Sports day until its channels have streams', () => {
    expect(sportsPlaybackPending(undefined)).toBe(false);
    expect(sportsPlaybackPending([])).toBe(false);
    expect(sportsPlaybackPending([{ Id: 'sky' } as BaseItemDto])).toBe(true);
    expect(
      sportsPlaybackPending([
        {
          Id: 'sky',
          MediaSources: [
            {
              Id: 'live-1',
              Path: '/Videos/sky/stream',
              aiostreams: { id: 'stream-1' },
            },
          ],
        } as unknown as BaseItemDto,
      ])
    ).toBe(false);
  });

  it('backs off Sports guide polls after a failure and then stops', () => {
    expect(
      sportsGuidePollMs({
        pending: true,
        dataUpdateCount: 1,
        errorUpdateCount: 0,
        fetchFailureCount: 0,
      })
    ).toBe(1_500);
    expect(
      sportsGuidePollMs({
        pending: true,
        dataUpdateCount: 1,
        errorUpdateCount: 1,
        fetchFailureCount: 1,
      })
    ).toBe(3_000);
    expect(
      sportsGuidePollMs({
        pending: true,
        dataUpdateCount: 1,
        errorUpdateCount: 7,
        fetchFailureCount: 7,
      })
    ).toBe(false);
  });
});
