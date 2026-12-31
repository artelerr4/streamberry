import {
  AIOStreams,
  Cache,
  memoScope,
  peekSportsGuide,
  rebuildSportsGuide,
  refreshSportsGuides,
  rememberSportsGuideWindow,
  sportsGuideNeedsRefresh,
  sportsTodayWindow,
  UserRepository,
  type SportsGuideWindow,
  type UserData,
} from '@aiostreams/core';
import { resolveConfig } from './context.js';

interface SportsGuideSession {
  uuid: string;
  encryptedPassword: string;
  userData: UserData;
  scope: string;
  lastAccess: number;
}

interface StoredSportsGuideSession {
  uuid: string;
  encryptedPassword: string;
  scope: string;
  lastAccess: number;
}

/** Keep a configuration long enough that a daily restart can still pre-build it. */
const SESSION_KEEP_MS = 30 * 24 * 60 * 60_000;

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

function sessionKey(uuid: string, scope: string) {
  return `${uuid}|${scope}`;
}

/** Remember the configuration a Sports request used, so a later refresh can rebuild it. */
export function rememberSportsGuideSession(
  uuid: string,
  userData: UserData,
  scope: string,
  encryptedPassword: string,
  now = Date.now()
): void {
  sessions.set(scope, {
    uuid,
    encryptedPassword,
    userData,
    scope,
    lastAccess: now,
  });
  const key = sessionKey(uuid, scope);
  void storedSessions
    .set(
      key,
      { uuid, encryptedPassword, scope, lastAccess: now },
      Math.ceil(SESSION_KEEP_MS / 1000)
    )
    .then(async () => {
      const keys =
        (await storedSessionIndex.get('all').catch(() => undefined)) ?? [];
      if (!keys.includes(key))
        await storedSessionIndex.set(
          'all',
          [...keys, key],
          Math.ceil(SESSION_KEEP_MS / 1000)
        );
    })
    .catch(() => undefined);
}

async function restoreSportsGuideSessions(now = Date.now()): Promise<void> {
  const keys =
    (await storedSessionIndex.get('all').catch(() => undefined)) ?? [];
  for (const key of keys) {
    const stored = await storedSessions.get(key).catch(() => undefined);
    if (!stored) continue;
    if (now - stored.lastAccess > SESSION_KEEP_MS) {
      await storedSessions.delete(key).catch(() => undefined);
      continue;
    }
    if (sessions.has(stored.scope)) continue;
    const userData = await resolveConfig(
      stored.uuid,
      stored.encryptedPassword
    ).catch(() => null);
    if (!userData) continue;
    const version = await UserRepository.getVersion({
      uuid: stored.uuid,
    }).catch(() => null);
    const scope = version ? memoScope(userData, version) : stored.scope;
    sessions.set(scope, {
      uuid: stored.uuid,
      encryptedPassword: stored.encryptedPassword,
      userData,
      scope,
      lastAccess: stored.lastAccess,
    });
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
  const { from, to } = sportsTodayWindow();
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
  return true;
}

/** Build today's Sports day for every remembered configuration. */
export async function prebuildSportsGuides(): Promise<{
  built: number;
  skipped: number;
}> {
  await restoreSportsGuideSessions();
  let built = 0;
  let skipped = 0;
  for (const session of sessions.values()) {
    try {
      if (await buildToday(session)) built += 1;
      else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  return { built, skipped };
}

/** A saved playlist or configuration gets a new Sports day before the next visit. */
export async function rebuildSportsGuidesForUser(uuid: string): Promise<void> {
  const current = [...sessions.values()].find(
    (session) => session.uuid === uuid
  );
  if (!current) return;
  const userData = await resolveConfig(
    current.uuid,
    current.encryptedPassword
  ).catch(() => null);
  if (!userData) {
    sessions.delete(current.scope);
    return;
  }
  const version = await UserRepository.getVersion({ uuid }).catch(() => null);
  const scope = version ? memoScope(userData, version) : current.scope;
  if (scope !== current.scope) sessions.delete(current.scope);
  const session: SportsGuideSession = {
    ...current,
    userData,
    scope,
    lastAccess: Date.now(),
  };
  rememberSportsGuideSession(
    session.uuid,
    session.userData,
    session.scope,
    session.encryptedPassword,
    session.lastAccess
  );
  await buildToday(session, { force: true }).catch(() => undefined);
}

export async function refreshRememberedSportsGuides(): Promise<{
  refreshed: number;
  skipped: number;
}> {
  const now = Date.now();
  await restoreSportsGuideSessions(now);
  const today = sportsTodayWindow(now);
  let rolled = 0;
  for (const session of sessions.values()) {
    if (now - session.lastAccess > SESSION_KEEP_MS) {
      sessions.delete(session.scope);
      continue;
    }
    const cached = await peekSportsGuide(session.scope, today.from, today.to);
    if (cached && !sportsGuideNeedsRefresh(cached)) continue;
    try {
      if (await buildToday(session)) rolled += 1;
    } catch {
      // The periodic refresh below still tries windows that are due.
    }
  }
  const { refreshed, skipped } = await refreshSportsGuides(engineFor, now);
  return { refreshed: refreshed + rolled, skipped };
}

export { rebuildSportsGuide, sportsTodayWindow };
