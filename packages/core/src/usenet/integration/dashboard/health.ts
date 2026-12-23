/**
 * Provider health alerts for the admin dashboard.
 *
 * Reads live engine stats and hourly rollups already recorded. It never opens
 * a provider connection and never runs a speed test. Alerts appear only while
 * a condition is actually wrong, and a short event history records when each
 * one opened and cleared.
 */
import { createLogger } from '../../../logging/logger.js';
import { UsenetMetricsRepository } from '../../../db/index.js';
import { runningUsenetEngine, usenetEngineState } from '../../engine/host.js';
import { getUsenetLiveStats, refreshUsenetLiveStats } from './live.js';
import type { ProviderPoolInfo } from './types.js';
import {
  ProviderHealthTracker,
  type ProviderHealthReport,
  type ProviderObservation,
} from './health-eval.js';

export * from './health-eval.js';

const logger = createLogger('usenet/health');

const HOUR_MS = 3_600_000;
const BASELINE_WINDOW_MS = 7 * 24 * HOUR_MS;
/** Recent hours used as "now", kept out of the baseline so a slowdown cannot hide itself. */
const RECENT_WINDOW_MS = 2 * HOUR_MS;

const tracker = new ProviderHealthTracker();
/** Last engine byte counters, used to measure current aggregate speed. */
const byteSamples = new Map<string, { at: number; bytes: number }>();

function aggregateSpeed(
  rows: { providerId: string; wallClockMs: number; speedBytes: number }[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    if (row.wallClockMs <= 0) continue;
    const bytesPerSec = row.speedBytes / (row.wallClockMs / 1000);
    if (bytesPerSec > 0) map.set(row.providerId, bytesPerSec);
  }
  return map;
}

function observationsFromLive(
  pool: ProviderPoolInfo[],
  baselines: Map<string, number>,
  current: Map<string, number>
): ProviderObservation[] {
  return pool.map((p) => {
    const transferring = p.acquired > 0;
    return {
      id: p.id,
      name: p.name,
      enabled: p.state !== 'disabled',
      state: p.state,
      tripped: p.tripped,
      throttled: p.throttled,
      transferring,
      currentBytesPerSec: transferring ? (current.get(p.id) ?? null) : null,
      baselineBytesPerSec: baselines.get(p.id) ?? null,
    };
  });
}

async function loadBaselines(): Promise<Map<string, number>> {
  const now = Date.now();
  const rows = await UsenetMetricsRepository.summaryByProvider(
    now - BASELINE_WINDOW_MS,
    now - RECENT_WINDOW_MS
  );
  return aggregateSpeed(rows);
}

/** Aggregate bytes/sec since the previous health check, from engine counters. */
async function sampleCurrentSpeeds(): Promise<Map<string, number>> {
  const stats = await runningUsenetEngine()
    ?.stats()
    .catch(() => undefined);
  const now = Date.now();
  const speeds = new Map<string, number>();
  if (!stats) return speeds;
  for (const p of stats.providers) {
    const prev = byteSamples.get(p.id);
    byteSamples.set(p.id, { at: now, bytes: p.bytes });
    if (!prev || p.bytes < prev.bytes) continue;
    const seconds = (now - prev.at) / 1000;
    if (seconds <= 0) continue;
    speeds.set(p.id, (p.bytes - prev.bytes) / seconds);
  }
  return speeds;
}

/** Run one health check from already-recorded live stats and rollups. */
export async function checkProviderHealth(): Promise<ProviderHealthReport> {
  const state = usenetEngineState();
  const engine = state.state;
  if (engine !== 'running') {
    return tracker.observe([], Date.now(), engine);
  }
  await refreshUsenetLiveStats();
  const live = getUsenetLiveStats();
  let baselines = new Map<string, number>();
  try {
    baselines = await loadBaselines();
  } catch (err) {
    logger.debug({ err }, 'could not load provider speed baselines');
  }
  const current = await sampleCurrentSpeeds();
  return tracker.observe(
    observationsFromLive(live.pool.providers, baselines, current),
    Date.now(),
    'running'
  );
}

export function getProviderHealthReport(): ProviderHealthReport {
  return tracker.report();
}

/** Test helper: replace tracker state. */
export function resetProviderHealthTracker(): void {
  tracker.reset();
  byteSamples.clear();
}
