import {
  AIOStreams,
  rebuildSportsGuide,
  refreshSportsGuides,
  SPORTS_GUIDE_KEEP_MS,
  type SportsGuideWindow,
  type UserData,
} from '@aiostreams/core';

interface SportsGuideSession {
  uuid: string;
  userData: UserData;
  scope: string;
  lastAccess: number;
}

const sessions = new Map<string, SportsGuideSession>();

/** Remember the configuration a Sports request used, so a later refresh can rebuild it. */
export function rememberSportsGuideSession(
  uuid: string,
  userData: UserData,
  scope: string,
  now = Date.now()
): void {
  sessions.set(scope, { uuid, userData, scope, lastAccess: now });
}

async function engineFor(
  window: SportsGuideWindow
): Promise<{ engine: AIOStreams; scope: string } | null> {
  const session = sessions.get(window.scope);
  if (!session) return null;
  if (Date.now() - session.lastAccess > SPORTS_GUIDE_KEEP_MS) {
    sessions.delete(window.scope);
    return null;
  }
  const engine = await new AIOStreams(session.userData, {
    skipFailedAddons: true,
    path: 'jellyfin',
  }).initialise();
  return { engine, scope: session.scope };
}

export async function refreshRememberedSportsGuides(): Promise<{
  refreshed: number;
  skipped: number;
}> {
  const now = Date.now();
  for (const [scope, session] of sessions) {
    if (now - session.lastAccess > SPORTS_GUIDE_KEEP_MS) sessions.delete(scope);
  }
  return refreshSportsGuides(engineFor, now);
}

export { rebuildSportsGuide };
