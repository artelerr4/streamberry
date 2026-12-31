import {
  AIOStreams,
  APIError,
  Cache,
  constants,
  decryptString,
  memoScope,
  peekSportsGuide,
  rebuildSportsGuide,
  refreshSportsGuides,
  rememberSportsGuideWindow,
  sportsGuideNeedsRefresh,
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
  from?: number;
  to?: number;
  lastAccess: number;
}

export interface SportsGuideSessionHint {
  variants?: string[];
  timezoneOffset?: number;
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

async function readSessionIndex(): Promise<string[]> {
  return (await storedSessionIndex.get('all').catch(() => undefined)) ?? [];
}

/** Add or drop index keys without losing a concurrent writer's session. */
function updateSessionIndex(
  mutate: (keys: string[]) => string[]
): Promise<void> {
  const run = indexWrite.then(async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const keys = await readSessionIndex();
      const next = mutate(keys);
      if (sameKeys(keys, next)) return;
      await storedSessionIndex.set('all', next, sessionTtl());
      const verify = await readSessionIndex();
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

function rememberSessionKey(key: string) {
  return updateSessionIndex((keys) =>
    keys.includes(key) ? keys : [...keys, key]
  );
}

function forgetSessionKey(key: string) {
  return updateSessionIndex((keys) => keys.filter((item) => item !== key));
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
  if (
    session.from != null &&
    session.to != null &&
    now >= session.from &&
    now < session.to
  )
    return { from: session.from, to: session.to };
  return sportsTodayWindow(now, session.timezoneOffset);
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
  const today = sportsTodayWindow(now, timezoneOffset);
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
  const keys = await readSessionIndex();
  for (const key of keys) {
    const stored = await storedSessions.get(key).catch(() => undefined);
    if (!stored) {
      await forgetSessionKey(key).catch(() => undefined);
      continue;
    }
    if (now - stored.lastAccess > SESSION_KEEP_MS) {
      await forgetStoredSession(key);
      continue;
    }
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
      from: stored.from,
      to: stored.to,
      lastAccess: stored.lastAccess,
    };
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
  if (cached && !opts.force && !sportsGuideNeedsRefresh(cached)) return true;
  const ready = await engineFor({
    scope: session.scope,
    from,
    to,
    lastAccess: session.lastAccess,
  }).catch(() => null);
  if (!ready) return false;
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
      from: next.from,
      to: next.to,
    },
    next.lastAccess
  );
  await buildToday(next, { force: true }).catch(() => undefined);
}

/** A saved playlist or configuration gets a new Sports day before the next visit. */
export async function rebuildSportsGuidesForUser(uuid: string): Promise<void> {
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
