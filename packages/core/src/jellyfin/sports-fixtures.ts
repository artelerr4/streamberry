/**
 * Fixtures and badges from ESPN scoreboards and TheSportsDB.
 * Cached values stay small. Upstream calls share a request budget and back
 * off after a 429, and a miss never throws into the Sports list.
 */

import { Cache } from '../utils/cache.js';
import {
  makeRequest,
  RateLimitedError,
  readBodyCapped,
} from '../utils/http/index.js';
import { createLogger } from '../logging/logger.js';
import { config as appConfig } from '../config/index.js';
import type { SportKindId } from './sports.js';
import {
  matchFixture,
  parseMatchup,
  sportOfTitle,
  type SportsFixture,
} from './sports-match.js';
import { pickSportsDbTeam, rasterBadgeType } from './sports-badge.js';

const logger = createLogger('jellyfin');

/** TheSportsDB's free public key. */
const SPORTSDB_KEY = '123';
const FIXTURE_TTL = 15 * 60;
const BADGE_TTL = 7 * 24 * 3600;
const BUDGET_WINDOW_MS = 60_000;
const BUDGET_MAX = 30;
const BADGE_BUDGET_MAX = 80;
/** Team badges are small. Cap the download even when the cache limit is off. */
const BADGE_MAX_BYTES = 512 * 1024;

const fixtures = Cache.getInstance<string, SportsFixture[]>(
  'jellyfin-sports-fixtures',
  500,
  'sql',
  { clone: false }
);
const badges = Cache.getInstance<string, SportsBadge>(
  'jellyfin-sports-badges',
  2_000,
  'sql',
  { clone: false }
);

export interface SportsBadge {
  contentType: string;
  body: string;
}

export interface SportsMatchupResult {
  key: string;
  sport: SportKindId;
  home?: string;
  away?: string;
  homeBadge?: string;
  awayBadge?: string;
  league?: string;
  leagueBadge?: string;
}

const ESPN: Partial<Record<SportKindId, string[]>> = {
  'american-football': ['football/nfl'],
  basketball: ['basketball/nba'],
  baseball: ['baseball/mlb'],
  hockey: ['hockey/nhl'],
  football: [
    'soccer/eng.1',
    'soccer/esp.1',
    'soccer/ita.1',
    'soccer/ger.1',
    'soccer/fra.1',
    'soccer/usa.1',
  ],
  mma: ['mma/ufc'],
};

let budgetUsed = 0;
let budgetReset = 0;
let badgeBudgetUsed = 0;
let badgeBudgetReset = 0;
const blockedUntil = new Map<string, number>();
const backoffMs = new Map<string, number>();

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

function takeBudget(url: string, now = Date.now()): boolean {
  if (now < (blockedUntil.get(hostOf(url)) ?? 0)) return false;
  if (now >= budgetReset) {
    budgetUsed = 0;
    budgetReset = now + BUDGET_WINDOW_MS;
  }
  if (budgetUsed >= BUDGET_MAX) return false;
  budgetUsed += 1;
  return true;
}

/** Badge image downloads have their own budget, so lookups cannot starve logos. */
function takeBadgeBudget(url: string, now = Date.now()): boolean {
  if (now < (blockedUntil.get(hostOf(url)) ?? 0)) return false;
  if (now >= badgeBudgetReset) {
    badgeBudgetUsed = 0;
    badgeBudgetReset = now + BUDGET_WINDOW_MS;
  }
  if (badgeBudgetUsed >= BADGE_BUDGET_MAX) return false;
  badgeBudgetUsed += 1;
  return true;
}

function fitsCache(bytes: number): boolean {
  const max = appConfig.resources.cache.maxValueBytes;
  return max <= 0 || bytes < max;
}

function badgeByteLimit(): number {
  const max = appConfig.resources.cache.maxValueBytes;
  return max > 0 ? Math.min(max, BADGE_MAX_BYTES) : BADGE_MAX_BYTES;
}

function noteStatus(url: string, status: number, now = Date.now()): void {
  const host = hostOf(url);
  if (status !== 429) {
    if (status >= 200 && status < 300) backoffMs.set(host, 30_000);
    return;
  }
  const wait = backoffMs.get(host) ?? 30_000;
  blockedUntil.set(host, now + wait);
  backoffMs.set(host, Math.min(wait * 2, 15 * 60_000));
  logger.warn({ host, backoffMs: wait }, 'sports fixture source rate limited');
}

async function readJson(
  url: string
): Promise<{ payload: unknown; skipped: boolean }> {
  if (!takeBudget(url)) return { payload: undefined, skipped: true };
  try {
    const res = await makeRequest(url, {
      timeout: 8_000,
      headers: { Accept: 'application/json' },
    });
    noteStatus(url, res.status);
    if (!res.ok) return { payload: undefined, skipped: res.status === 429 };
    return { payload: await res.json(), skipped: false };
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      'sports fixture request failed'
    );
    return {
      payload: undefined,
      skipped: error instanceof RateLimitedError,
    };
  }
}

const dayStamp = (at: number) =>
  new Date(at).toISOString().slice(0, 10).replace(/-/g, '');

function espnFixtures(sport: SportKindId, payload: unknown): SportsFixture[] {
  const events = (payload as { events?: unknown[] } | undefined)?.events ?? [];
  const out: SportsFixture[] = [];
  for (const raw of events) {
    const event = raw as {
      id?: string;
      date?: string;
      name?: string;
      competitions?: {
        competitors?: {
          homeAway?: string;
          team?: { displayName?: string; logo?: string };
        }[];
      }[];
      league?: { name?: string };
    };
    const competitors = event.competitions?.[0]?.competitors ?? [];
    const home = competitors.find((c) => c.homeAway === 'home')?.team;
    const away = competitors.find((c) => c.homeAway === 'away')?.team;
    if (!event.id || !home?.displayName || !away?.displayName) continue;
    const start = Date.parse(event.date ?? '');
    if (!Number.isFinite(start)) continue;
    out.push({
      id: event.id,
      sport,
      start,
      league: event.league?.name,
      home: { name: home.displayName, badge: home.logo },
      away: { name: away.displayName, badge: away.logo },
    });
  }
  return out;
}

async function loadLeague(
  sport: SportKindId,
  league: string,
  day: number
): Promise<{ fixtures: SportsFixture[]; skipped: boolean }> {
  const key = `${league}|${dayStamp(day)}`;
  const cached = await fixtures.get(key).catch(() => undefined);
  if (cached) return { fixtures: cached, skipped: false };
  const url = `https://site.api.espn.com/apis/site/v2/sports/${league}/scoreboard?dates=${dayStamp(day)}`;
  const { payload, skipped } = await readJson(url);
  if (!payload) return { fixtures: [], skipped };
  const slim = espnFixtures(sport, payload);
  const bytes = Buffer.byteLength(JSON.stringify(slim), 'utf8');
  if (fitsCache(bytes))
    await fixtures.set(key, slim, FIXTURE_TTL).catch(() => undefined);
  return { fixtures: slim, skipped: false };
}

async function sportsDbBadge(
  name: string
): Promise<{ badge?: string; skipped: boolean }> {
  const key = `badge:${name.toLowerCase()}`;
  const cached = await badges.get(key).catch(() => undefined);
  if (cached?.contentType === 'miss') return { skipped: false };
  if (cached?.body.startsWith('http'))
    return { badge: cached.body, skipped: false };
  const url = `https://www.thesportsdb.com/api/v1/json/${SPORTSDB_KEY}/searchteams.php?t=${encodeURIComponent(name)}`;
  const { payload, skipped } = await readJson(url);
  const body = payload as
    | {
        teams?: {
          strTeam?: string;
          strBadge?: string;
          strTeamBadge?: string;
        }[];
      }
    | undefined;
  const team = pickSportsDbTeam(name, body?.teams ?? []);
  const badge = team?.strBadge || team?.strTeamBadge;
  if (!badge) {
    if (payload)
      await badges
        .set(key, { contentType: 'miss', body: '' }, FIXTURE_TTL)
        .catch(() => undefined);
    return { skipped };
  }
  await badges
    .set(key, { contentType: 'text/plain', body: badge }, BADGE_TTL)
    .catch(() => undefined);
  return { badge, skipped: false };
}

async function fixturesFor(
  sport: SportKindId,
  day: number
): Promise<{ fixtures: SportsFixture[]; skipped: boolean }> {
  const leagues = ESPN[sport] ?? [];
  const pages = await Promise.all(
    leagues.map((league) => loadLeague(sport, league, day))
  );
  return {
    fixtures: pages.flatMap((page) => page.fixtures),
    skipped: pages.some((page) => page.skipped),
  };
}

export async function matchSportsEvents(
  events: {
    key: string;
    title: string;
    start: number;
    channelName: string;
    genres?: string[];
  }[]
): Promise<{ matchups: SportsMatchupResult[]; incomplete: boolean }> {
  const loaded = new Map<string, SportsFixture[]>();
  let incomplete = false;
  for (const event of events) {
    const sport = sportOfTitle(event.title, event.channelName, event.genres);
    if (!ESPN[sport]) continue;
    const key = `${sport}|${dayStamp(event.start)}`;
    if (loaded.has(key)) continue;
    // ESPN slates follow the league's local date, and a late game can fall on
    // the next UTC day. Load the neighbouring days the matcher already allows.
    const day = 86_400_000;
    const pages = await Promise.all([
      fixturesFor(sport, event.start - day),
      fixturesFor(sport, event.start),
      fixturesFor(sport, event.start + day),
    ]);
    if (pages.some((page) => page.skipped)) incomplete = true;
    loaded.set(
      key,
      pages.flatMap((page) => page.fixtures)
    );
  }
  const out: SportsMatchupResult[] = [];
  for (const event of events) {
    const sport = sportOfTitle(event.title, event.channelName, event.genres);
    const parsed = parseMatchup(event.title);
    const fixture = matchFixture(
      event.title,
      sport,
      event.start,
      loaded.get(`${sport}|${dayStamp(event.start)}`) ?? []
    );
    const home = fixture?.home.name ?? parsed?.home;
    const away = fixture?.away.name ?? parsed?.away;
    let homeBadge = fixture?.home.badge;
    let awayBadge = fixture?.away.badge;
    if (home && !homeBadge) {
      const found = await sportsDbBadge(home);
      homeBadge = found.badge;
      if (found.skipped) incomplete = true;
    }
    if (away && !awayBadge) {
      const found = await sportsDbBadge(away);
      awayBadge = found.badge;
      if (found.skipped) incomplete = true;
    }
    const leagueBadge = fixture?.leagueBadge;
    out.push({
      key: event.key,
      sport,
      home,
      away,
      homeBadge,
      awayBadge,
      league: fixture?.league,
      leagueBadge,
    });
  }
  return { matchups: out, incomplete };
}

const BADGE_HOST = /(^|\.)(espncdn\.com|thesportsdb\.com)$/i;
const BADGE_HOPS = 3;

function allowedBadgeUrl(url: string): URL | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !BADGE_HOST.test(parsed.hostname))
      return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

/** Follow redirects only while every hop stays on the badge hosts. */
async function fetchBadge(url: string): Promise<Buffer | undefined> {
  let current = url;
  for (let hop = 0; hop <= BADGE_HOPS; hop++) {
    if (!allowedBadgeUrl(current)) return undefined;
    const res = await makeRequest(current, {
      timeout: 8_000,
      redirect: 'manual',
    });
    noteStatus(current, res.status);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => undefined);
      if (!location || hop === BADGE_HOPS) return undefined;
      current = new URL(location, current).href;
      continue;
    }
    if (!res.ok) return undefined;
    return await readBodyCapped(res, badgeByteLimit());
  }
  return undefined;
}

function cachedBadge(cached: SportsBadge | undefined): SportsBadge | undefined {
  if (
    !cached ||
    cached.contentType === 'miss' ||
    cached.body.startsWith('http')
  )
    return undefined;
  const type = rasterBadgeType(Buffer.from(cached.body, 'base64'));
  if (!type) return undefined;
  return { contentType: type, body: cached.body };
}

/** Fetch one badge and keep the bytes when they fit the cache value limit. */
export async function loadSportsBadge(
  url: string
): Promise<SportsBadge | undefined> {
  if (!allowedBadgeUrl(url)) return undefined;
  const cached = cachedBadge(await badges.get(url).catch(() => undefined));
  if (cached) return cached;
  if (!takeBadgeBudget(url)) return undefined;
  try {
    const buf = await fetchBadge(url);
    if (!buf || !fitsCache(buf.byteLength)) return undefined;
    const contentType = rasterBadgeType(buf);
    if (!contentType) return undefined;
    const badge = { contentType, body: buf.toString('base64') };
    await badges.set(url, badge, BADGE_TTL).catch(() => undefined);
    return badge;
  } catch {
    return undefined;
  }
}

/** Test helper. */
export function resetSportsFixtureBudget(): void {
  budgetUsed = 0;
  budgetReset = 0;
  badgeBudgetUsed = 0;
  badgeBudgetReset = 0;
  blockedUntil.clear();
  backoffMs.clear();
}
