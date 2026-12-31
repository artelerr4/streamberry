/**
 * Match a guide title to a fixture. Team names come from the title; badges
 * come from a fixture found for the same day and sport.
 */

import { sportKindOf, type SportKindId } from './sports.js';

export interface SportsMatchupSide {
  name: string;
  badge?: string;
}

export interface SportsFixture {
  id: string;
  sport: SportKindId;
  start: number;
  league?: string;
  leagueBadge?: string;
  home: SportsMatchupSide;
  away: SportsMatchupSide;
}

export interface ParsedMatchup {
  away: string;
  home: string;
}

const TEAM_EVENT: SportKindId[] = [
  'football',
  'american-football',
  'basketball',
  'baseball',
  'hockey',
  'tennis',
  'cricket',
  'rugby',
];

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\b(fc|afc|cf|sc|ac|the)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Drop a leading league label, then read the two sides of the title. */
export function parseMatchup(title: string): ParsedMatchup | null {
  const body = title.includes(':')
    ? title.slice(title.indexOf(':') + 1).trim()
    : title.trim();
  const at = body.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (at) return cleanSides(at[1], at[2]);
  const vs = body.match(/^(.+?)\s+(?:vs\.?|v\.?)\s+(.+)$/i);
  if (vs) return cleanSides(vs[1], vs[2]);
  return null;
}

function cleanSides(away: string, home: string): ParsedMatchup | null {
  const left = away.replace(/\s+/g, ' ').trim();
  const right = home.replace(/\s+/g, ' ').trim();
  if (left.length < 2 || right.length < 2) return null;
  return { away: left, home: right };
}

export function isTeamSport(sport: SportKindId): boolean {
  return TEAM_EVENT.includes(sport);
}

export function namesMatch(guide: string, fixture: string): boolean {
  const a = fold(guide);
  const b = fold(fixture);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 4 && b.includes(a)) return true;
  if (b.length >= 4 && a.includes(b)) return true;
  const aWords = a.split(' ');
  const bWords = new Set(b.split(' '));
  const shared = aWords.filter((word) => word.length >= 4 && bWords.has(word));
  return shared.length > 0 && shared.length >= Math.min(aWords.length, 2);
}

const sameDay = (a: number, b: number) =>
  Math.abs(a - b) < 36 * 60 * 60_000 &&
  new Date(a).toISOString().slice(0, 10) ===
    new Date(b).toISOString().slice(0, 10);

/**
 * A fixture matches when both sides match, the sport matches, and the fixture
 * starts on the same UTC day or within a few hours of the guide start.
 */
export function matchFixture(
  title: string,
  sport: SportKindId,
  start: number,
  fixtures: SportsFixture[]
): SportsFixture | undefined {
  const parsed = parseMatchup(title);
  if (!parsed || !isTeamSport(sport)) return undefined;
  return fixtures.find((fixture) => {
    if (fixture.sport !== sport) return false;
    if (
      !sameDay(fixture.start, start) &&
      Math.abs(fixture.start - start) > 6 * 60 * 60_000
    )
      return false;
    const direct =
      namesMatch(parsed.away, fixture.away.name) &&
      namesMatch(parsed.home, fixture.home.name);
    const swapped =
      namesMatch(parsed.away, fixture.home.name) &&
      namesMatch(parsed.home, fixture.away.name);
    return direct || swapped;
  });
}

export function sportOfTitle(
  title: string,
  channelName: string,
  genres: string[] = []
): SportKindId {
  return sportKindOf(title, channelName, ...genres);
}
