import {
  AIOStreams,
  APIError,
  Cache,
  constants,
  decryptString,
  getDb,
  memoScope,
  sql,
  loadLiveGuide,
  peekSportsGuide,
  rebuildSportsGuide,
  refreshSportsGuides,
  rememberSportsGuideWindow,
  sportsGuideNeedsRefresh,
  sportsTimeZone,
  sportsTimezoneOffset,
  sportsTodayWindow,
  type SportsGuideWindow,
  type UserData,
} from '@aiostreams/core';
import { loadConfig } from '../../utils/loaded-config.js';

interface SportsGuideSession {
  uuid: string;
  encryptedPassword: string;
  userData: UserData;
  scope: string;
  variants: string[];
  timezoneOffset?: number;
  timeZone?: string;
  from?: number;
  to?: number;
  lastAccess: number;
}

interface StoredSportsGuideSession {
  uuid: string;
  encryptedPassword: string;
  scope: string;
  variants?: string[];
  timezoneOffset?: number;
  timeZone?: string;
  from?: number;
  to?: number;
  lastAccess: number;
}

export interface SportsGuideSessionHint {
  variants?: string[];
  timezoneOffset?: number;
  timeZone?: string;
  from?: number;
  to?: number;
}

/** Keep a configuration long enough that a daily restart can still pre-build it. */
const SESSION_KEEP_MS = 30 * 24 * 60 * 60_000;
/** Startup and day rollover prepare configurations used in the last day and a half. */
const PREBUILD_RECENT_MS = 36 * 60 * 60_000;
/** The minute refresh keeps a day warm only while someone is likely to open Sports again. */
const REFRESH_RECENT_MS = 6 * 60 * 60_000;
const MAX_TODAY_REBUILDS_PER_RUN = 2;

const sessions = new Map<string, SportsGuideSession>();
const storedSessions = Cache.getInstance<string, StoredSportsGuideSession>(
  'jellyfin-sports-sessions',
  2_000,
  'sql'
);
const storedSessionIndex = Cache.getInstance<string, string[]>(
  'jellyfin-sports-session-index',
  10,
  'sql'
);
const storedSessionMarkers = Cache.getInstance<string, string>(
  'jellyfin-sports-session-markers',
  2_000,
  'sql'
);

let indexWrite = Promise.resolve();

function sessionKey(uuid: string, scope: string) {
  return `${uuid}|${scope}`;
}

function sessionTtl() {
  return Math.ceil(SESSION_KEEP_MS / 1000);
}

function sameKeys(left: string[], right: string[]) {
  return (
    left.length === right.length && left.every((key, i) => key === right[i])
  );
}

async function readSessionIndex(): Promise<string[] | undefined> {
  const value = await storedSessionIndex.get('all').catch(() => undefined);
  if (Array.isArray(value)) return value;
  // SQL cache reads return empty for both a missing row and a failed read.
  if (storedSessionIndex.getType() !== 'sql') return [];
  try {
    const row = await getDb().maybeOne<{ key: string }>(
      sql`SELECT key FROM cache WHERE key = ${'jellyfin-sports-session-index:all'} AND expires_at >= ${Date.now()}`
    );
    if (row) return undefined;
    return [];
  } catch {
    return undefined;
  }
}

/** Add or drop index keys without losing a concurrent writer's session. */
function updateSessionIndex(
  mutate: (keys: string[]) => string[]
): Promise<void> {
  const run = indexWrite.then(async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const keys = await readSessionIndex();
      // A failed read is not an empty index. Writing it back would drop every
      // other stored Sports session.
      if (!keys) return;
      const next = mutate(keys);
      if (sameKeys(keys, next)) {
        await storedSessionIndex.set('all', keys, sessionTtl());
        return;
      }
      await storedSessionIndex.set('all', next, sessionTtl());
      const verify = await readSessionIndex();
      if (!verify) return;
      const kept = next.every((key) => verify.includes(key));
      const dropped = keys
        .filter((key) => !next.includes(key))
        .every((key) => !verify.includes(key));
      if (kept && dropped) return;
    }
  });
  indexWrite = run.catch(() => undefined);
  return run;
}

async function rememberSessionKey(key: string) {
  await storedSessionMarkers.set(key, key, sessionTtl());
  return updateSessionIndex((keys) =>
    keys.includes(key) ? keys : [...keys, key]
  );
}

async function forgetSessionKey(key: string) {
  await storedSessionMarkers.delete(key).catch(() => undefined);
  return updateSessionIndex((keys) => keys.filter((item) => item !== key));
}

/** Per-session markers survive a replica that overwrites the shared index list. */
async function listIndexedSessionKeys(): Promise<string[]> {
  const keys = new Set((await readSessionIndex()) ?? []);
  const backend = storedSessionMarkers.getType();
  try {
    if (backend === 'sql') {
      const rows = await getDb().query<{ key: string }>(
        sql`SELECT key FROM cache WHERE key LIKE ${'jellyfin-sports-session-markers:%'} AND expires_at >= ${Date.now()}`
      );
      for (const row of rows)
        keys.add(row.key.slice('jellyfin-sports-session-markers:'.length));
    }
  } catch {
    // The shared list is still enough when the marker scan fails.
  }
  return [...keys];
}

async function forgetStoredSession(key: string): Promise<void> {
  await storedSessions.delete(key).catch(() => undefined);
  await forgetSessionKey(key).catch(() => undefined);
}

function storedSession(session: SportsGuideSession): StoredSportsGuideSession {
  return {
    uuid: session.uuid,
    encryptedPassword: session.encryptedPassword,
    scope: session.scope,
    variants: session.variants,
    timezoneOffset: session.timezoneOffset,
    timeZone: session.timeZone,
    from: session.from,
    to: session.to,
    lastAccess: session.lastAccess,
  };
}

async function resolveSportsUserData(
  uuid: string,
  encryptedPassword: string,
  variants: string[]
): Promise<{ userData: UserData; version: string } | null> {
  const decrypted = decryptString(encryptedPassword);
  if (!decrypted.success || !decrypted.data) return null;
  try {
    const loaded = await loadConfig(uuid, decrypted.data);
    const { userData } = await loaded.resolve(variants);
    return { userData, version: loaded.version };
  } catch (error) {
    if (
      error instanceof APIError &&
      error.code === constants.ErrorCode.USER_INVALID_DETAILS
    )
      return null;
    throw error;
  }
}

function sessionWindow(session: SportsGuideSession, now = Date.now()) {
  if (session.timeZone || session.timezoneOffset != null)
    return sportsTodayWindow(now, session.timezoneOffset, session.timeZone);
  if (
    session.from != null &&
    session.to != null &&
    now >= session.from &&
    now < session.to
  )
    return { from: session.from, to: session.to };
  return sportsTodayWindow(now, session.timezoneOffset, session.timeZone);
}

/** Remember the configuration a Sports request used, so a later refresh can rebuild it. */
export function rememberSportsGuideSession(
  uuid: string,
  userData: UserData,
  scope: string,
  encryptedPassword: string,
  hint: SportsGuideSessionHint = {},
  now = Date.now()
): void {
  const previous = sessions.get(scope);
  const timezoneOffset =
    sportsTimezoneOffset(hint.timezoneOffset) ?? previous?.timezoneOffset;
  const timeZone = sportsTimeZone(hint.timeZone) ?? previous?.timeZone;
  const today = sportsTodayWindow(now, timezoneOffset, timeZone);
  const requestedToday =
    hint.from === today.from && hint.to === today.to
      ? { from: hint.from, to: hint.to }
      : previous?.from != null && previous.to != null
        ? { from: previous.from, to: previous.to }
        : {};
  const session: SportsGuideSession = {
    uuid,
    encryptedPassword,
    userData,
    scope,
    variants:
      hint.variants ?? userData.activeVariants ?? previous?.variants ?? [],
    timezoneOffset,
    timeZone,
    ...requestedToday,
    lastAccess: now,
  };
  sessions.set(scope, session);
  const key = sessionKey(uuid, scope);
  void storedSessions
    .set(key, storedSession(session), sessionTtl())
    .then(() => rememberSessionKey(key))
    .catch(() => undefined);
}

async function restoreSportsGuideSessions(now = Date.now()): Promise<void> {
  const keys = await listIndexedSessionKeys();
  for (const key of keys) {
    let stored: StoredSportsGuideSession | undefined;
    try {
      stored = await storedSessions.get(key);
    } catch {
      // A failed read is not a missing session. Leave the index key for later.
      continue;
    }
    if (!stored) {
      // Cache reads return empty both for a missing row and for a failed read.
      // Leave the index key so a later restore can try again.
      continue;
    }
    if (now - stored.lastAccess > SESSION_KEEP_MS) {
      await forgetStoredSession(key);
      continue;
    }
    // Another profile of the same user can already be live. Skip only this scope.
    if (sessions.has(stored.scope)) continue;
    const variants = stored.variants ?? [];
    const resolved = await resolveSportsUserData(
      stored.uuid,
      stored.encryptedPassword,
      variants
    ).catch(() => undefined);
    if (resolved === undefined) continue;
    if (!resolved) {
      await forgetStoredSession(key);
      continue;
    }
    const scope = memoScope(resolved.userData, resolved.version);
    if (scope !== stored.scope) await forgetStoredSession(key);
    const session: SportsGuideSession = {
      uuid: stored.uuid,
      encryptedPassword: stored.encryptedPassword,
      userData: resolved.userData,
      scope,
      variants,
      timezoneOffset: sportsTimezoneOffset(stored.timezoneOffset),
      timeZone: sportsTimeZone(stored.timeZone),
      from: stored.from,
      to: stored.to,
      lastAccess: stored.lastAccess,
    };
    const existing = sessions.get(scope);
    if (existing && existing.lastAccess >= session.lastAccess) continue;
    sessions.set(scope, session);
    if (scope !== stored.scope) {
      const nextKey = sessionKey(stored.uuid, scope);
      await storedSessions
        .set(nextKey, storedSession(session), sessionTtl())
        .catch(() => undefined);
      await rememberSessionKey(nextKey).catch(() => undefined);
    }
  }
}

async function engineFor(
  window: SportsGuideWindow
): Promise<{ engine: AIOStreams; scope: string } | null> {
  const session = sessions.get(window.scope);
  if (!session) return null;
  if (Date.now() - session.lastAccess > SESSION_KEEP_MS) {
    sessions.delete(window.scope);
    return null;
  }
  const engine = await new AIOStreams(session.userData, {
    skipFailedAddons: true,
    path: 'jellyfin',
  }).initialise();
  return { engine, scope: session.scope };
}

async function buildToday(
  session: SportsGuideSession,
  opts: { force?: boolean } = {}
): Promise<boolean> {
  const { from, to } = sessionWindow(session);
  rememberSportsGuideWindow(session.scope, from, to);
  const cached = await peekSportsGuide(session.scope, from, to);
  const ready = await engineFor({
    scope: session.scope,
    from,
    to,
    lastAccess: session.lastAccess,
  }).catch(() => null);
  if (!ready) return false;
  const hour = 3_600_000;
  const guideFrom = Math.floor(Date.now() / hour) * hour - hour;
  void loadLiveGuide(
    ready.engine,
    ready.scope,
    guideFrom,
    guideFrom + 26 * hour
  ).catch(() => undefined);
  if (cached && !opts.force && !sportsGuideNeedsRefresh(cached)) return true;
  await rebuildSportsGuide(ready.engine, ready.scope, from, to);
  session.from = from;
  session.to = to;
  return true;
}

function recentSessions(now: number, maxAgeMs: number) {
  return [...sessions.values()].filter(
    (session) => now - session.lastAccess <= maxAgeMs
  );
}

/** Startup may wait this long for a Sports prepare, then listens anyway. */
export const SPORTS_STARTUP_WAIT_MS = 5_000;

/** Wait for a Sports prepare, and give up so the server can start listening. */
export async function waitForSportsStartup(
  work: Promise<unknown>,
  waitMs = SPORTS_STARTUP_WAIT_MS
): Promise<'done' | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), waitMs);
  });
  try {
    return await Promise.race([work.then(() => 'done' as const), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Build today's Sports day for every recently used configuration. */
export async function prebuildSportsGuides(): Promise<{
  built: number;
  skipped: number;
}> {
  const now = Date.now();
  await restoreSportsGuideSessions(now);
  let built = 0;
  let skipped = 0;
  for (const session of recentSessions(now, PREBUILD_RECENT_MS)) {
    try {
      if (await buildToday(session)) built += 1;
      else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  return { built, skipped };
}

async function rebuildSession(session: SportsGuideSession): Promise<void> {
  const resolved = await resolveSportsUserData(
    session.uuid,
    session.encryptedPassword,
    session.variants
  ).catch(() => undefined);
  if (resolved === undefined) return;
  if (!resolved) {
    sessions.delete(session.scope);
    await forgetStoredSession(sessionKey(session.uuid, session.scope));
    return;
  }
  const scope = memoScope(resolved.userData, resolved.version);
  if (scope !== session.scope) {
    sessions.delete(session.scope);
    await forgetStoredSession(sessionKey(session.uuid, session.scope));
  }
  const next: SportsGuideSession = {
    ...session,
    userData: resolved.userData,
    scope,
    lastAccess: Date.now(),
  };
  rememberSportsGuideSession(
    next.uuid,
    next.userData,
    next.scope,
    next.encryptedPassword,
    {
      variants: next.variants,
      timezoneOffset: next.timezoneOffset,
      timeZone: next.timeZone,
      from: next.from,
      to: next.to,
    },
    next.lastAccess
  );
  await buildToday(next, { force: true }).catch(() => undefined);
}

/** A saved playlist or configuration gets a new Sports day before the next visit. */
export async function rebuildSportsGuidesForUser(uuid: string): Promise<void> {
  await restoreSportsGuideSessions();
  const current = [...sessions.values()].filter(
    (session) => session.uuid === uuid
  );
  for (const session of current) await rebuildSession(session);
}

export async function refreshRememberedSportsGuides(): Promise<{
  refreshed: number;
  skipped: number;
}> {
  const now = Date.now();
  await restoreSportsGuideSessions(now);
  let rolled = 0;
  let skippedToday = 0;
  for (const session of sessions.values()) {
    if (now - session.lastAccess > SESSION_KEEP_MS) {
      sessions.delete(session.scope);
      continue;
    }
    const recentMs =
      session.from != null && session.to != null && now >= session.to
        ? PREBUILD_RECENT_MS
        : REFRESH_RECENT_MS;
    if (now - session.lastAccess > recentMs) continue;
    const today = sessionWindow(session, now);
    const cached = await peekSportsGuide(session.scope, today.from, today.to);
    if (cached && !sportsGuideNeedsRefresh(cached)) continue;
    if (rolled >= MAX_TODAY_REBUILDS_PER_RUN) {
      skippedToday += 1;
      continue;
    }
    try {
      if (await buildToday(session)) rolled += 1;
      else skippedToday += 1;
    } catch {
      skippedToday += 1;
    }
  }
  const { refreshed, skipped } = await refreshSportsGuides(engineFor, now);
  return {
    refreshed: refreshed + rolled,
    skipped: skipped + skippedToday,
  };
}

export { rebuildSportsGuide, sportsTodayWindow };
