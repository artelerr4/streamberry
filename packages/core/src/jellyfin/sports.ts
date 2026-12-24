/**
 * Sports events taken from the Live TV guide. Scores, league tables, dedicated
 * highlight feeds and a team database are not invented: only programme titles,
 * times, genres, channels and catch-up flags already on the guide are used.
 */

const SPORT_TEXT =
  /\b(sports?|football|soccer|nfl|nba|mlb|nhl|ncaa|espn|bein|dazn|tennis|golf|cricket|rugby|formula\s*1|\bf1\b|ufc|boxing|wrestling|olympic|premier league|la liga|serie a|bundesliga|ligue 1|mls|world cup)\b/i;

const MATCH_TITLE = /\b.+\s(?:vs\.?|v\.?|@)\s.+|\b.+\sat\s.+/i;

const HIGHLIGHT =
  /\b(highlights?|replay|replays|extended highlights|match of the day)\b/i;

/** Scores use a dash. A colon is left alone so clock times stay readable. */
const SCORE = /(?<![\d:])\d{1,3}\s*[-–]\s*\d{1,3}(?![\d:])/g;

export interface SportsChannelHint {
  id: string;
  name: string;
  genres?: string[];
  favorite?: boolean;
}

export interface SportsProgrammeHint {
  id: string;
  title: string;
  start: number;
  end: number;
  genres?: string[];
  overview?: string;
  channelId: string;
  channelName: string;
  catchup?: boolean;
  sportsFlag?: boolean;
}

export type SportsPhase = 'live' | 'upcoming' | 'finished';

export interface SportsEvent {
  key: string;
  title: string;
  start: number;
  end: number;
  phase: SportsPhase;
  programmes: SportsProgrammeHint[];
  /** Best channel first: favourite, then the order the channels were given. */
  channelIds: string[];
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

export function looksLikeSport(text: string | null | undefined): boolean {
  return !!text && SPORT_TEXT.test(text);
}

export function isSportsChannel(channel: SportsChannelHint): boolean {
  if (looksLikeSport(channel.name)) return true;
  return (channel.genres ?? []).some((g) => looksLikeSport(g));
}

export function isSportsProgramme(
  programme: SportsProgrammeHint,
  channel?: SportsChannelHint
): boolean {
  if (programme.sportsFlag) return true;
  if ((programme.genres ?? []).some((g) => looksLikeSport(g))) return true;
  if (looksLikeSport(programme.title) || looksLikeSport(programme.overview))
    return true;
  if (channel && isSportsChannel(channel) && MATCH_TITLE.test(programme.title))
    return true;
  return false;
}

export function isHighlightTitle(title: string): boolean {
  return HIGHLIGHT.test(title);
}

export function hideScoreText(text: string): string {
  return text.replace(SCORE, '–');
}

export function sportsPhase(
  start: number,
  end: number,
  now: number
): SportsPhase {
  if (start <= now && now < end) return 'live';
  if (start > now) return 'upcoming';
  return 'finished';
}

/** Title without scores or punctuation, for matching the same game on two channels. */
export function sportsEventKey(title: string): string {
  return fold(hideScoreText(title))
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function programmeMentionsTeam(title: string, team: string): boolean {
  const needle = fold(team).trim();
  if (needle.length < 2) return false;
  return fold(title).includes(needle);
}

/**
 * Groups guide programmes into events. The same title overlapping in time is
 * one event; channels are ordered favourite first, then the given channel order.
 */
export function groupSportsEvents(
  programmes: SportsProgrammeHint[],
  channels: SportsChannelHint[],
  now: number
): SportsEvent[] {
  const byId = new Map(channels.map((c) => [c.id, c]));
  const order = new Map(channels.map((c, i) => [c.id, i]));
  const sports = programmes.filter((p) =>
    isSportsProgramme(p, byId.get(p.channelId))
  );
  const events: SportsEvent[] = [];
  for (const programme of sports.sort((a, b) => a.start - b.start)) {
    const key = sportsEventKey(programme.title);
    const found = events.find(
      (event) =>
        event.key === key &&
        programme.start < event.end &&
        programme.end > event.start
    );
    if (found) {
      found.programmes.push(programme);
      found.start = Math.min(found.start, programme.start);
      found.end = Math.max(found.end, programme.end);
    } else {
      events.push({
        key: key || programme.id,
        title: programme.title,
        start: programme.start,
        end: programme.end,
        phase: sportsPhase(programme.start, programme.end, now),
        programmes: [programme],
        channelIds: [],
      });
    }
  }
  for (const event of events) {
    event.phase = sportsPhase(event.start, event.end, now);
    const ids = [...new Set(event.programmes.map((p) => p.channelId))];
    ids.sort((a, b) => {
      const fa = byId.get(a)?.favorite ? 0 : 1;
      const fb = byId.get(b)?.favorite ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return (order.get(a) ?? 0) - (order.get(b) ?? 0);
    });
    event.channelIds = ids;
    const best = event.programmes.find((p) => p.channelId === ids[0]);
    if (best) event.title = best.title;
  }
  return events;
}

export function filterMySports(
  events: SportsEvent[],
  teams: string[],
  favouriteChannelIds: Set<string>
): SportsEvent[] {
  if (!teams.length && !favouriteChannelIds.size) return events;
  return events.filter((event) => {
    if (event.channelIds.some((id) => favouriteChannelIds.has(id))) return true;
    return teams.some((team) =>
      event.programmes.some((p) => programmeMentionsTeam(p.title, team))
    );
  });
}
