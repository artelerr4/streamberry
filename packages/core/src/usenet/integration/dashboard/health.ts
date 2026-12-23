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

const tracker = new ProviderHealthTracker();

function observationsFromLive(
  pool: ProviderPoolInfo[],
  baselines: Map<string, number>
): ProviderObservation[] {
  return pool.map((p) => ({
    id: p.id,
    name: p.name,
    enabled: p.state !== 'disabled',
    state: p.state,
    tripped: p.tripped,
    throttled: p.throttled,
    transferring: p.acquired > 0,
    currentBytesPerSec: p.acquired > 0 ? p.throughput : null,
    baselineBytesPerSec: baselines.get(p.id) ?? null,
  }));
}

async function loadBaselines(): Promise<Map<string, number>> {
  const since = Date.now() - BASELINE_WINDOW_MS;
  const rows = await UsenetMetricsRepository.summaryByProvider(since);
  const map = new Map<string, number>();
  for (const row of rows) {
    if (row.wallClockMs <= 0) continue;
    const bytesPerSec = row.speedBytes / (row.wallClockMs / 1000);
    if (bytesPerSec > 0) map.set(row.providerId, bytesPerSec);
  }
  return map;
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
  return tracker.observe(
    observationsFromLive(live.pool.providers, baselines),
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
