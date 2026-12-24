/**
 * Per-profile Live TV lineup choices. Hidden, order, names and groups belong
 * to one profile; applying one profile's prefs never reads another's.
 */

export interface LineupGroup {
  id: string;
  name: string;
  channels: string[];
}

export interface LineupPrefs {
  hidden: string[];
  /** Channel ids in the viewer's order; unlisted channels keep source order after these. */
  order: string[];
  names: Record<string, string>;
  groups: LineupGroup[];
}

export const EMPTY_LINEUP: LineupPrefs = {
  hidden: [],
  order: [],
  names: {},
  groups: [],
};

const MAX_IDS = 8_000;
const MAX_NAME = 80;
const MAX_GROUPS = 80;
const MAX_GROUP_NAME = 40;

const idOk = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 64;

const unique = (ids: unknown): string[] => {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!idOk(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_IDS) break;
  }
  return out;
};

const cleanLabel = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

/** Reads stored prefs, dropping anything that is not a lineup. */
export function parseLineupPrefs(raw: unknown): LineupPrefs {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ...EMPTY_LINEUP, names: {}, groups: [] };
    }
  }
  if (!value || typeof value !== 'object')
    return { ...EMPTY_LINEUP, names: {}, groups: [] };
  const doc = value as Record<string, unknown>;
  const names: Record<string, string> = {};
  if (doc.names && typeof doc.names === 'object' && !Array.isArray(doc.names)) {
    for (const [id, label] of Object.entries(
      doc.names as Record<string, unknown>
    )) {
      const name = cleanLabel(label, MAX_NAME);
      if (idOk(id) && name) names[id] = name;
    }
  }
  const groups: LineupGroup[] = [];
  if (Array.isArray(doc.groups)) {
    const seen = new Set<string>();
    for (const entry of doc.groups) {
      if (!entry || typeof entry !== 'object') continue;
      const group = entry as Record<string, unknown>;
      const id = cleanLabel(group.id, 64);
      const name = cleanLabel(group.name, MAX_GROUP_NAME);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      groups.push({ id, name, channels: unique(group.channels) });
      if (groups.length >= MAX_GROUPS) break;
    }
  }
  return {
    hidden: unique(doc.hidden),
    order: unique(doc.order),
    names,
    groups,
  };
}

export function serializeLineupPrefs(prefs: LineupPrefs): string {
  return JSON.stringify(parseLineupPrefs(prefs));
}

export function lineupIsCustom(prefs: LineupPrefs): boolean {
  return (
    prefs.hidden.length > 0 ||
    prefs.order.length > 0 ||
    Object.keys(prefs.names).length > 0 ||
    prefs.groups.length > 0
  );
}

export interface LineupChannel {
  id: string;
  name: string;
}

/**
 * The channels a profile sees: hidden ones dropped unless asked for, then
 * ordered. Custom names are not applied here; display uses {@link displayChannelName}.
 */
export function applyLineup<T extends LineupChannel>(
  channels: T[],
  prefs: LineupPrefs,
  opts: { includeHidden?: boolean; groupId?: string } = {}
): T[] {
  const hidden = new Set(prefs.hidden);
  const group = opts.groupId
    ? prefs.groups.find((g) => g.id === opts.groupId)
    : undefined;
  const members = group ? new Set(group.channels) : null;
  const kept = channels.filter((channel) => {
    if (!opts.includeHidden && hidden.has(channel.id)) return false;
    if (members && !members.has(channel.id)) return false;
    return true;
  });
  if (!prefs.order.length) return kept;
  const rank = new Map(prefs.order.map((id, i) => [id, i]));
  return [...kept].sort((a, b) => {
    const ai = rank.get(a.id);
    const bi = rank.get(b.id);
    if (ai === undefined && bi === undefined) return 0;
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    return ai - bi;
  });
}

/** Move `id` by `delta` places in the current visible order. */
export function moveChannel(
  order: string[],
  visibleIds: string[],
  id: string,
  delta: number
): string[] {
  const list = visibleIds.length ? [...visibleIds] : [...order];
  const from = list.indexOf(id);
  if (from < 0) return list;
  const to = Math.max(0, Math.min(list.length - 1, from + delta));
  if (to === from) return list;
  list.splice(from, 1);
  list.splice(to, 0, id);
  return list;
}

export function displayChannelName(
  channel: LineupChannel,
  prefs: LineupPrefs,
  clean: boolean,
  cleaner: (name: string) => string
): string {
  const custom = prefs.names[channel.id]?.trim();
  if (custom) return custom;
  return clean ? cleaner(channel.name) || channel.name : channel.name;
}

/** Prefs stored for one profile, keyed so two profiles never share a document. */
export function lineupScopeKey(uuid: string, profileId: string): string {
  return `${uuid}:${profileId || 'owner'}`;
}
