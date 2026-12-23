/**
 * Pure provider-health evaluation. No engine, database or config imports, so
 * the alert rules can be tested without starting the rest of the process.
 */

export type ProviderAlertKind =
  'offline' | 'auth_failed' | 'circuit_breaker' | 'throttled' | 'slow';

export type HealthProviderState =
  | 'online'
  | 'connecting'
  | 'idle'
  | 'offline'
  | 'auth_failed'
  | 'disabled';

export interface ProviderObservation {
  id: string;
  name?: string;
  enabled: boolean;
  state: HealthProviderState;
  tripped: boolean;
  throttled: boolean;
  transferring: boolean;
  currentBytesPerSec: number | null;
  baselineBytesPerSec: number | null;
  /** Epoch ms of the last failed dial, if any. */
  lastDialErrorAt?: number | null;
  /** Epoch ms of the last successful dial, if any. */
  lastDialOkAt?: number | null;
}

/**
 * The engine reports `offline` whenever a pool has no open connections. Idle
 * pools close those connections about a minute after last use, so that state
 * alone is not an outage. Count a provider offline only when it is actually
 * unreachable: offline together with a dial error newer than the last success.
 */
export function isProviderUnreachable(
  obs: Pick<
    ProviderObservation,
    'state' | 'lastDialErrorAt' | 'lastDialOkAt'
  >
): boolean {
  if (obs.state !== 'offline') return false;
  if (obs.lastDialErrorAt == null) return false;
  return obs.lastDialErrorAt > (obs.lastDialOkAt ?? 0);
}

export interface HealthThresholds {
  /** How long a provider may stay offline before it is flagged. */
  offlineMs: number;
  authFailedMs: number;
  /** Circuit breaker is already a sustained failure; flag as soon as it trips. */
  circuitBreakerMs: number;
  throttledMs: number;
  slowMs: number;
  /** Current speed below this fraction of the provider's own baseline. */
  slowRatio: number;
  minBaselineBytesPerSec: number;
}

export const DEFAULT_HEALTH_THRESHOLDS: HealthThresholds = {
  offlineMs: 2 * 60_000,
  authFailedMs: 30_000,
  circuitBreakerMs: 0,
  throttledMs: 5 * 60_000,
  slowMs: 10 * 60_000,
  slowRatio: 0.5,
  minBaselineBytesPerSec: 1_000_000,
};

export interface ProviderAlert {
  id: string;
  providerId: string;
  providerName?: string;
  kind: ProviderAlertKind;
  severity: 'warning' | 'error';
  message: string;
  startedAt: number;
  lastSeenAt: number;
}

export interface ProviderHealthEvent {
  at: number;
  providerId: string;
  providerName?: string;
  kind: ProviderAlertKind;
  action: 'opened' | 'cleared';
  message: string;
}

export interface ProviderHealthReport {
  checkedAt: number;
  engine: 'off' | 'stopped' | 'running' | 'failed';
  alerts: ProviderAlert[];
  events: ProviderHealthEvent[];
}

interface Pending {
  since: number;
  name?: string;
}

const KIND_LABEL: Record<ProviderAlertKind, string> = {
  offline: 'offline',
  auth_failed: 'login failed',
  circuit_breaker: 'circuit breaker tripped',
  throttled: 'throttled by its connection limit',
  slow: 'running well below its normal speed',
};

const EVENT_LIMIT = 40;

function alertId(providerId: string, kind: ProviderAlertKind): string {
  return `${providerId}:${kind}`;
}

function severityOf(kind: ProviderAlertKind): 'warning' | 'error' {
  return kind === 'offline' || kind === 'auth_failed' ? 'error' : 'warning';
}

function holdMs(kind: ProviderAlertKind, t: HealthThresholds): number {
  switch (kind) {
    case 'offline':
      return t.offlineMs;
    case 'auth_failed':
      return t.authFailedMs;
    case 'circuit_breaker':
      return t.circuitBreakerMs;
    case 'throttled':
      return t.throttledMs;
    case 'slow':
      return t.slowMs;
  }
}

function messageFor(obs: ProviderObservation, kind: ProviderAlertKind): string {
  const name = obs.name || obs.id;
  switch (kind) {
    case 'offline':
      return `${name} is offline.`;
    case 'auth_failed':
      return `${name} failed to sign in.`;
    case 'circuit_breaker':
      return `${name} tripped its circuit breaker.`;
    case 'throttled':
      return `${name} has stayed throttled by its connection limit.`;
    case 'slow': {
      const now = obs.currentBytesPerSec ?? 0;
      const base = obs.baselineBytesPerSec ?? 0;
      const pct = base > 0 ? Math.round((now / base) * 100) : 0;
      return `${name} is transferring at about ${pct}% of its usual speed.`;
    }
  }
}

/** Conditions that currently apply to one provider, before the hold timers. */
export function activeKinds(
  obs: ProviderObservation,
  thresholds: HealthThresholds = DEFAULT_HEALTH_THRESHOLDS
): ProviderAlertKind[] {
  if (!obs.enabled || obs.state === 'disabled') return [];
  const kinds: ProviderAlertKind[] = [];
  if (obs.state === 'auth_failed') kinds.push('auth_failed');
  if (isProviderUnreachable(obs)) kinds.push('offline');
  if (obs.tripped) kinds.push('circuit_breaker');
  if (obs.throttled) kinds.push('throttled');
  if (
    obs.transferring &&
    obs.currentBytesPerSec != null &&
    obs.baselineBytesPerSec != null &&
    obs.baselineBytesPerSec >= thresholds.minBaselineBytesPerSec &&
    obs.currentBytesPerSec < obs.baselineBytesPerSec * thresholds.slowRatio
  ) {
    kinds.push('slow');
  }
  return kinds;
}

/**
 * In-memory tracker. Hold timers live here so a brief blip does not raise an
 * alert, and a recovered provider clears its banner on the next check.
 */
export class ProviderHealthTracker {
  private pending = new Map<string, Pending>();
  private alerts = new Map<string, ProviderAlert>();
  private events: ProviderHealthEvent[] = [];
  private checkedAt = 0;
  private engine: ProviderHealthReport['engine'] = 'off';

  constructor(
    private readonly thresholds: HealthThresholds = DEFAULT_HEALTH_THRESHOLDS
  ) {}

  observe(
    observations: ProviderObservation[],
    now: number,
    engine: ProviderHealthReport['engine']
  ): ProviderHealthReport {
    this.checkedAt = now;
    this.engine = engine;

    // Idle or stopped engines report every provider as offline. That is not
    // an outage, so drop pending conditions and leave existing alerts to
    // clear only when the engine is running again and the provider is well.
    if (engine !== 'running') {
      this.pending.clear();
      return this.report();
    }

    const seen = new Set<string>();
    for (const obs of observations) {
      for (const kind of activeKinds(obs, this.thresholds)) {
        const id = alertId(obs.id, kind);
        seen.add(id);
        const pending = this.pending.get(id);
        if (!pending) {
          this.pending.set(id, { since: now, name: obs.name });
        } else {
          pending.name = obs.name;
        }
        const since = this.pending.get(id)!.since;
        if (now - since < holdMs(kind, this.thresholds)) continue;
        const existing = this.alerts.get(id);
        const message = messageFor(obs, kind);
        if (!existing) {
          const alert: ProviderAlert = {
            id,
            providerId: obs.id,
            providerName: obs.name,
            kind,
            severity: severityOf(kind),
            message,
            startedAt: since,
            lastSeenAt: now,
          };
          this.alerts.set(id, alert);
          this.pushEvent({
            at: now,
            providerId: obs.id,
            providerName: obs.name,
            kind,
            action: 'opened',
            message,
          });
        } else {
          existing.lastSeenAt = now;
          existing.message = message;
          existing.providerName = obs.name;
        }
      }
    }

    for (const id of [...this.pending.keys()]) {
      if (!seen.has(id)) this.pending.delete(id);
    }
    for (const [id, alert] of [...this.alerts.entries()]) {
      if (seen.has(id)) continue;
      this.alerts.delete(id);
      this.pushEvent({
        at: now,
        providerId: alert.providerId,
        providerName: alert.providerName,
        kind: alert.kind,
        action: 'cleared',
        message: `${alert.providerName || alert.providerId} is no longer ${KIND_LABEL[alert.kind]}.`,
      });
    }
    return this.report();
  }

  report(): ProviderHealthReport {
    return {
      checkedAt: this.checkedAt,
      engine: this.engine,
      alerts: [...this.alerts.values()].sort(
        (a, b) => a.startedAt - b.startedAt
      ),
      events: [...this.events],
    };
  }

  reset(): void {
    this.pending.clear();
    this.alerts.clear();
    this.events = [];
    this.checkedAt = 0;
    this.engine = 'off';
  }

  private pushEvent(event: ProviderHealthEvent): void {
    this.events.unshift(event);
    if (this.events.length > EVENT_LIMIT) this.events.length = EVENT_LIMIT;
  }
}
