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
import { sportsGuideSupportKey } from '../play';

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

  it('drops sitcoms and local news and keeps a labelled football replay', () => {
    const events = groupSportsEvents(
      [
        {
          id: 'comedy',
          title: 'Episode 1',
          start: now - 1000,
          end: now + 1000,
          channelId: 'bbc',
          channelName: 'BBC Comedy',
          genres: ['Comedy'],
        },
        {
          id: 'news',
          title: 'ABC 27 News',
          start: now - 1000,
          end: now + 1000,
          channelId: 'wtxl',
          channelName: 'WTXL Tallahassee',
          genres: ['News'],
        },
        {
          id: 'replay',
          title: 'Football Replay Stanford',
          start: now - 1000,
          end: now + 1000,
          channelId: 'acc',
          channelName: 'ACC Digital Network',
          genres: ['Football'],
        },
      ],
      [
        { id: 'bbc', name: 'BBC Comedy' },
        { id: 'wtxl', name: 'WTXL Tallahassee' },
        { id: 'acc', name: 'ACC Digital Network' },
      ],
      now
    );
    expect(events.map((event) => event.title)).toEqual([
      'Football Replay Stanford',
    ]);
    expect(sportKindOf('Football Replay Stanford', 'Football')).toBe(
      'football'
    );
  });
});
