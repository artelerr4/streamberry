import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  eventFollowsTeams,
  filterMySports,
  followedFirst,
  groupSportsEvents,
  hideScoreText,
  isHighlightTitle,
  isSportsChannel,
  isSportsProgramme,
  leagueOf,
  sportKindOf,
} from './sports.js';

const now = Date.parse('2026-12-24T18:00:00Z');

describe('sports guide', () => {
  it('recognises sports channels and programmes from guide text', () => {
    assert.equal(isSportsChannel({ id: '1', name: 'ESPN', genres: [] }), true);
    assert.equal(
      isSportsChannel({ id: '2', name: 'BBC One', genres: ['News'] }),
      false
    );
    assert.equal(
      isSportsProgramme({
        id: 'p',
        title: 'Evening News',
        start: now,
        end: now + 1,
        channelId: '2',
        channelName: 'BBC One',
        genres: ['News'],
      }),
      false
    );
    assert.equal(
      isSportsProgramme(
        {
          id: 'p',
          title: 'W Michigan at Texas',
          start: now,
          end: now + 1,
          channelId: '1',
          channelName: 'ESPN',
        },
        { id: '1', name: 'ESPN' }
      ),
      true
    );
    assert.equal(
      isSportsProgramme(
        {
          id: 'studio',
          title: 'Evening News',
          start: now,
          end: now + 1,
          channelId: '1',
          channelName: 'ESPN',
          genres: ['News'],
        },
        { id: '1', name: 'ESPN' }
      ),
      false
    );
    assert.equal(
      isSportsProgramme(
        {
          id: 'comedy',
          title: 'Episode 1',
          start: now,
          end: now + 1,
          channelId: 'bbc-comedy',
          channelName: 'BBC Comedy',
          genres: ['Comedy'],
        },
        { id: 'bbc-comedy', name: 'BBC Comedy' }
      ),
      false
    );
    assert.equal(
      isSportsProgramme(
        {
          id: 'local',
          title: 'ABC 27 News',
          start: now,
          end: now + 1,
          channelId: 'wtxl',
          channelName: 'WTXL Tallahassee',
          genres: ['News'],
        },
        { id: 'wtxl', name: 'ABC 27 WTXL' }
      ),
      false
    );
    assert.equal(
      isSportsProgramme(
        {
          id: 'mma',
          title: 'Combate Global 2025: Amaya vs Sugimoto',
          start: now,
          end: now + 1,
          channelId: 'mma',
          channelName: 'Combate Global',
          genres: ['MMA'],
        },
        { id: 'mma', name: 'Combate Global' }
      ),
      true
    );
    assert.equal(
      isSportsProgramme({
        id: 'nfl',
        title: 'Bears at Packers',
        start: now,
        end: now + 1,
        channelId: 'local',
        channelName: 'Local 4',
        genres: ['NFL'],
      }),
      true
    );
    assert.equal(
      isSportsProgramme(
        {
          id: 'flagged',
          title: 'Episode 1',
          start: now,
          end: now + 1,
          channelId: 'bbc-comedy',
          channelName: 'BBC Comedy',
          genres: ['Sports'],
          sportsFlag: true,
        },
        { id: 'bbc-comedy', name: 'BBC Comedy' }
      ),
      true
    );
    assert.equal(
      sportKindOf('Football Replay Stanford', 'Football'),
      'football'
    );
    assert.equal(sportKindOf('Episode 1', 'Comedy'), 'other');
  });

  it('groups the same game and puts a favourite channel first', () => {
    const events = groupSportsEvents(
      [
        {
          id: 'a',
          title: 'W Michigan at Texas',
          start: now - 1000,
          end: now + 1000,
          channelId: 'backup',
          channelName: 'ESPN 2',
        },
        {
          id: 'b',
          title: 'W Michigan at Texas',
          start: now - 1000,
          end: now + 1000,
          channelId: 'fav',
          channelName: 'ESPN',
        },
      ],
      [
        { id: 'backup', name: 'ESPN 2' },
        { id: 'fav', name: 'ESPN', favorite: true },
      ],
      now
    );
    assert.equal(events.length, 1);
    assert.equal(events[0]?.phase, 'live');
    assert.deepEqual(events[0]?.channelIds, ['fav', 'backup']);
  });

  it('filters My Sports by picked teams or favourite channels', () => {
    const events = groupSportsEvents(
      [
        {
          id: 'a',
          title: 'W Michigan at Texas',
          start: now + 1000,
          end: now + 2000,
          channelId: 'espn',
          channelName: 'ESPN',
        },
        {
          id: 'b',
          title: 'News at Ten',
          start: now + 1000,
          end: now + 2000,
          channelId: 'bbc',
          channelName: 'BBC One',
          genres: ['News'],
        },
      ],
      [
        { id: 'espn', name: 'ESPN' },
        { id: 'bbc', name: 'BBC One' },
      ],
      now
    );
    const mine = filterMySports(events, ['Texas'], new Set());
    assert.equal(mine.length, 1);
    assert.equal(mine[0]?.title, 'W Michigan at Texas');
  });

  it('hides score-like numbers and spots highlight titles without inventing scores', () => {
    assert.equal(hideScoreText('Texas 24-17 Michigan'), 'Texas – Michigan');
    assert.equal(hideScoreText('Kickoff 19:30'), 'Kickoff 19:30');
    assert.equal(hideScoreText('Live 19:30 - 21:30'), 'Live 19:30 - 21:30');
    assert.equal(hideScoreText('Game 7:30-9:30 PM'), 'Game 7:30-9:30 PM');
    assert.equal(isHighlightTitle('Match Highlights'), true);
    assert.equal(isHighlightTitle('W Michigan at Texas'), false);
  });

  it('classifies sport and league from guide text and puts followed teams first', () => {
    assert.equal(sportKindOf('NBA: Lakers vs Celtics'), 'basketball');
    assert.equal(sportKindOf('Lakers vs Celtics', 'NBA TV'), 'basketball');
    assert.equal(leagueOf('Lakers vs Celtics', 'NBA TV'), 'NBA');
    assert.equal(sportKindOf('Premier League: Arsenal vs Chelsea'), 'football');
    assert.equal(sportKindOf('Evening news'), 'other');
    assert.equal(
      leagueOf('Premier League: Arsenal vs Chelsea'),
      'Premier League'
    );
    const events = groupSportsEvents(
      [
        {
          id: 'a',
          title: 'Lakers vs Celtics',
          start: now + 1000,
          end: now + 2000,
          channelId: 'nba',
          channelName: 'NBA TV',
        },
        {
          id: 'b',
          title: 'Arsenal vs Chelsea',
          start: now + 1500,
          end: now + 2500,
          channelId: 'sky',
          channelName: 'Sky Sports',
        },
      ],
      [
        { id: 'nba', name: 'NBA TV' },
        { id: 'sky', name: 'Sky Sports' },
      ],
      now
    );
    assert.equal(eventFollowsTeams(events[0]!, ['Lakers']), true);
    assert.deepEqual(
      followedFirst(events, ['Chelsea']).map((event) => event.title),
      ['Arsenal vs Chelsea', 'Lakers vs Celtics']
    );
  });
});
