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
import { usenetEngineState } from '../../engine/host.js';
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
  recent: Map<string, number>
): ProviderObservation[] {
  return pool.map((p) => {
    const current = recent.get(p.id) ?? null;
    return {
      id: p.id,
      name: p.name,
      enabled: p.state !== 'disabled',
      state: p.state,
      tripped: p.tripped,
      throttled: p.throttled,
      // Recent recorded traffic, not a live per-transfer sample.
      transferring: current != null,
      currentBytesPerSec: current,
      baselineBytesPerSec: baselines.get(p.id) ?? null,
    };
  });
}

async function loadSpeedWindows(): Promise<{
  baselines: Map<string, number>;
  recent: Map<string, number>;
}> {
  const now = Date.now();
  const recentSince = now - RECENT_WINDOW_MS;
  const [baselineRows, recentRows] = await Promise.all([
    UsenetMetricsRepository.summaryByProvider(
      now - BASELINE_WINDOW_MS,
      recentSince
    ),
    UsenetMetricsRepository.summaryByProvider(recentSince),
  ]);
  return {
    baselines: aggregateSpeed(baselineRows),
    recent: aggregateSpeed(recentRows),
  };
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
  let recent = new Map<string, number>();
  try {
    ({ baselines, recent } = await loadSpeedWindows());
  } catch (err) {
    logger.debug({ err }, 'could not load provider speed windows');
  }
  return tracker.observe(
    observationsFromLive(live.pool.providers, baselines, recent),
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
}
