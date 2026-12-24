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
/** Last engine counters, used to measure current busy-time speed. */
const byteSamples = new Map<
  string,
  { at: number; bytes: number; busyMs: number }
>();
const MIN_SAMPLE_MS = 15_000;
let lastSpeeds = new Map<string, number>();
/** Providers whose bytes or busy time moved in the last accepted sample. */
let lastActive = new Set<string>();
let lastSampleAt = 0;
let checkInFlight: Promise<ProviderHealthReport> | undefined;

function clearSpeedSamples(): void {
  byteSamples.clear();
  lastSpeeds = new Map();
  lastActive = new Set();
  lastSampleAt = 0;
}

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
    // Activity in the last sample window, not a grace period after idle.
    const transferring = p.acquired > 0 || lastActive.has(p.id);
    const speed = current.get(p.id) ?? lastSpeeds.get(p.id) ?? null;
    return {
      id: p.id,
      name: p.name,
      enabled: p.state !== 'disabled',
      state: p.state,
      tripped: p.tripped,
      throttled: p.throttled,
      transferring,
      currentBytesPerSec: transferring ? speed : null,
      baselineBytesPerSec: baselines.get(p.id) ?? null,
      lastDialErrorAt: p.lastDialError?.at ?? null,
      lastDialOkAt: p.lastDialOkAt ?? null,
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

/**
 * Aggregate bytes per busy second since the previous sample. Same measure as
 * the historical baseline (`speedBytes / wallClockMs`).
 */
async function sampleCurrentSpeeds(): Promise<Map<string, number>> {
  const now = Date.now();
  if (lastSampleAt && now - lastSampleAt < MIN_SAMPLE_MS) return lastSpeeds;
  const stats = await runningUsenetEngine()
    ?.stats()
    .catch(() => undefined);
  const speeds = new Map<string, number>();
  const active = new Set<string>();
  if (!stats) return lastSpeeds;
  for (const p of stats.providers) {
    const prev = byteSamples.get(p.id);
    if (!prev) {
      byteSamples.set(p.id, { at: now, bytes: p.bytes, busyMs: p.busyMs });
      continue;
    }
    if (p.bytes < prev.bytes || p.busyMs < prev.busyMs) {
      byteSamples.set(p.id, { at: now, bytes: p.bytes, busyMs: p.busyMs });
      continue;
    }
    const bytesMoved = p.bytes > prev.bytes;
    const busyMoved = p.busyMs > prev.busyMs;
    if (bytesMoved || busyMoved) active.add(p.id);
    if (!busyMoved) {
      // Keep the previous baseline so bytes that arrived while busyMs was
      // flat are included in the next busy-time rate.
      const previous = lastSpeeds.get(p.id);
      if (previous != null) speeds.set(p.id, previous);
      continue;
    }
    byteSamples.set(p.id, { at: now, bytes: p.bytes, busyMs: p.busyMs });
    const busySeconds = (p.busyMs - prev.busyMs) / 1000;
    speeds.set(p.id, (p.bytes - prev.bytes) / busySeconds);
  }
  lastSpeeds = speeds;
  lastActive = active;
  lastSampleAt = now;
  return speeds;
}

async function runHealthCheck(): Promise<ProviderHealthReport> {
  const state = usenetEngineState();
  const engine = state.state;
  if (engine !== 'running') {
    clearSpeedSamples();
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
  const now = Date.now();
  return tracker.observe(
    observationsFromLive(live.pool.providers, baselines, current),
    now,
    'running'
  );
}

/** Run one health check from already-recorded live stats and rollups. */
export async function checkProviderHealth(): Promise<ProviderHealthReport> {
  if (checkInFlight) return checkInFlight;
  checkInFlight = runHealthCheck().finally(() => {
    checkInFlight = undefined;
  });
  return checkInFlight;
}

export function getProviderHealthReport(): ProviderHealthReport {
  return tracker.report();
}

/** Test helper: replace tracker state. */
export function resetProviderHealthTracker(): void {
  tracker.reset();
  clearSpeedSamples();
}
