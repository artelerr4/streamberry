/**
 * In-memory stream-request diagnostics for the admin dashboard.
 *
 * Keeps the last few requests per configuration. Nothing is written to the
 * database, and recording never changes which streams are returned or their
 * order.
 */
import type { ParsedStream, SortCriterion, UserData } from '../db/schemas.js';
import type { FilterStatistics } from './filterer.js';
import type { AddonDispositionMap } from './fetcher.js';
import { getAddonName } from '../utils/general.js';
import { userScopeKey } from '../utils/user-scope.js';

const PER_USER = 5;
const MAX_USERS = 80;
const RANKED_LIMIT = 40;

export interface DiagnosticSource {
  name: string;
  manifestUrl: string;
  rawCount: number;
  status: string;
  disposition: string;
  latencyMs: number;
  errorKind?: string;
}

export interface DiagnosticFilterReason {
  reason: string;
  total: number;
  details: Record<string, number>;
}

export interface DiagnosticSortKey {
  key: string;
  direction: string;
  value: number;
}

export interface DiagnosticRankedStream {
  rank: number;
  name: string;
  addon: string;
  type: string;
  cached?: boolean;
  size?: number;
  resolution?: string;
  quality?: string;
  regexScore?: number;
  streamExpressionScore?: number;
  pin?: 'top' | 'bottom';
  sortKeys: DiagnosticSortKey[];
}

export interface StreamRequestDiagnostic {
  id: string;
  at: number;
  userKey: string;
  uuid?: string;
  type: string;
  contentId: string;
  cached: boolean;
  sources: DiagnosticSource[];
  fetched: number;
  returned: number;
  filtered: DiagnosticFilterReason[];
  included: DiagnosticFilterReason[];
  sortCriteria: SortCriterion[];
  ranked: DiagnosticRankedStream[];
  rankedTruncated: boolean;
}

export interface StreamDiagnosticInput {
  userData: UserData;
  type: string;
  contentId: string;
  cached: boolean;
  dispositions?: AddonDispositionMap;
  fetched: number;
  streams: ParsedStream[];
  filterStatistics?: FilterStatistics;
  sortCriteria?: SortCriterion[];
  explain?: (stream: ParsedStream) => {
    keys: number[];
    criteria: SortCriterion[];
  };
}

const byUser = new Map<string, StreamRequestDiagnostic[]>();
let seq = 0;

function reasonsFrom(
  bag: Record<string, { total: number; details: Record<string, number> }>
): DiagnosticFilterReason[] {
  return Object.entries(bag)
    .filter(([, stats]) => stats.total > 0)
    .map(([reason, stats]) => ({
      reason,
      total: stats.total,
      details: { ...stats.details },
    }));
}

function streamName(stream: ParsedStream): string {
  return (
    stream.filename ||
    stream.folderName ||
    stream.parsedFile?.releaseGroup ||
    stream.id
  );
}

function snapshotRanked(
  streams: ParsedStream[],
  input: StreamDiagnosticInput
): { ranked: DiagnosticRankedStream[]; truncated: boolean } {
  const slice = streams.slice(0, RANKED_LIMIT);
  const ranked = slice.map((stream, i) => {
    const explained = input.explain?.(stream);
    const criteria = explained?.criteria ?? input.sortCriteria ?? [];
    const keys = explained?.keys ?? [];
    return {
      rank: i + 1,
      name: streamName(stream),
      addon: getAddonName(stream.addon),
      type: stream.type,
      cached: stream.service?.cached,
      size: stream.size,
      resolution: stream.parsedFile?.resolution,
      quality: stream.parsedFile?.quality,
      regexScore: stream.regexScore,
      streamExpressionScore: stream.streamExpressionScore,
      pin: stream.addon.pinPosition,
      sortKeys: criteria.map((c, idx) => ({
        key: c.key,
        direction: c.direction,
        value: keys[idx] ?? 0,
      })),
    };
  });
  return { ranked, truncated: streams.length > RANKED_LIMIT };
}

function sourcesFrom(
  dispositions: AddonDispositionMap | undefined
): DiagnosticSource[] {
  if (!dispositions) return [];
  return [...dispositions.values()].map((d) => ({
    name: getAddonName(d.addon),
    manifestUrl: d.addon.manifestUrl,
    rawCount: d.rawCount,
    status: d.status,
    disposition: d.disposition,
    latencyMs: d.latencyMs,
    errorKind: d.errorKind,
  }));
}

function userKeyOf(userData: UserData): string {
  try {
    return userScopeKey(userData) || 'anonymous';
  } catch {
    return userData.uuid || 'anonymous';
  }
}

function touchUser(key: string): StreamRequestDiagnostic[] {
  let list = byUser.get(key);
  if (!list) {
    if (byUser.size >= MAX_USERS) {
      const oldest = [...byUser.entries()].sort(
        (a, b) => (a[1][0]?.at ?? 0) - (b[1][0]?.at ?? 0)
      )[0];
      if (oldest) byUser.delete(oldest[0]);
    }
    list = [];
    byUser.set(key, list);
  }
  return list;
}

/** Record one completed stream request. Failures here must not affect playback. */
export function recordStreamRequestDiagnostic(
  input: StreamDiagnosticInput
): StreamRequestDiagnostic {
  const userKey = userKeyOf(input.userData);
  const { ranked, truncated } = snapshotRanked(input.streams, input);
  const entry: StreamRequestDiagnostic = {
    id: `sr-${Date.now()}-${++seq}`,
    at: Date.now(),
    userKey,
    uuid: input.userData.uuid,
    type: input.type,
    contentId: input.contentId,
    cached: input.cached,
    sources: sourcesFrom(input.dispositions),
    fetched: input.fetched,
    returned: input.streams.length,
    filtered: input.filterStatistics
      ? reasonsFrom(input.filterStatistics.removed)
      : [],
    included: input.filterStatistics
      ? reasonsFrom(input.filterStatistics.included)
      : [],
    sortCriteria: input.sortCriteria ?? [],
    ranked,
    rankedTruncated: truncated,
  };
  const list = touchUser(userKey);
  list.unshift(entry);
  if (list.length > PER_USER) list.length = PER_USER;
  return entry;
}

export function listStreamRequestDiagnostics(): {
  users: {
    userKey: string;
    uuid?: string;
    requests: StreamRequestDiagnostic[];
  }[];
} {
  const users = [...byUser.entries()]
    .map(([userKey, requests]) => ({
      userKey,
      uuid: requests[0]?.uuid,
      requests: [...requests],
    }))
    .sort((a, b) => (b.requests[0]?.at ?? 0) - (a.requests[0]?.at ?? 0));
  return { users };
}

export function getStreamRequestDiagnostic(
  id: string
): StreamRequestDiagnostic | undefined {
  for (const list of byUser.values()) {
    const found = list.find((r) => r.id === id);
    if (found) return found;
  }
  return undefined;
}

export function clearStreamRequestDiagnostics(): void {
  byUser.clear();
  seq = 0;
}

export const STREAM_DIAGNOSTIC_LIMITS = {
  perUser: PER_USER,
  maxUsers: MAX_USERS,
  rankedLimit: RANKED_LIMIT,
} as const;
