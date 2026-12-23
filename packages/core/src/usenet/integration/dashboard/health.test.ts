import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ProviderHealthTracker,
  activeKinds,
  isProviderUnreachable,
  DEFAULT_HEALTH_THRESHOLDS,
  type ProviderObservation,
} from './health-eval.js';

function obs(
  partial: Partial<ProviderObservation> & { id: string }
): ProviderObservation {
  return {
    enabled: true,
    state: 'online',
    tripped: false,
    throttled: false,
    transferring: false,
    currentBytesPerSec: null,
    baselineBytesPerSec: null,
    ...partial,
  };
}

const fast = {
  ...DEFAULT_HEALTH_THRESHOLDS,
  offlineMs: 1_000,
  authFailedMs: 1_000,
  circuitBreakerMs: 0,
  throttledMs: 1_000,
  slowMs: 1_000,
};

describe('provider health alerts', () => {
  it('does not flag a healthy online provider', () => {
    assert.deepEqual(activeKinds(obs({ id: 'a' })), []);
  });

  it('does not flag an idle provider that merely has no open connections', () => {
    assert.equal(
      isProviderUnreachable(obs({ id: 'a', state: 'offline' })),
      false
    );
    assert.deepEqual(activeKinds(obs({ id: 'a', state: 'offline' })), []);
    assert.deepEqual(activeKinds(obs({ id: 'a', state: 'idle' })), []);
    assert.deepEqual(
      activeKinds(
        obs({
          id: 'a',
          state: 'offline',
          lastDialErrorAt: 1_000,
          lastDialOkAt: 2_000,
        })
      ),
      []
    );
  });

  it('flags offline, login failure, circuit breaker, throttle and slow speed', () => {
    assert.deepEqual(
      activeKinds(
        obs({
          id: 'a',
          state: 'offline',
          lastDialErrorAt: 2_000,
          lastDialOkAt: 1_000,
        })
      ),
      ['offline']
    );
    assert.deepEqual(activeKinds(obs({ id: 'a', state: 'auth_failed' })), [
      'auth_failed',
    ]);
    assert.deepEqual(activeKinds(obs({ id: 'a', tripped: true })), [
      'circuit_breaker',
    ]);
    assert.deepEqual(activeKinds(obs({ id: 'a', throttled: true })), [
      'throttled',
    ]);
    assert.deepEqual(
      activeKinds(
        obs({
          id: 'a',
          transferring: true,
          currentBytesPerSec: 400_000,
          baselineBytesPerSec: 2_000_000,
        })
      ),
      ['slow']
    );
  });

  it('does not flag slow speed when idle or without a baseline', () => {
    assert.deepEqual(
      activeKinds(
        obs({
          id: 'a',
          transferring: false,
          currentBytesPerSec: 100,
          baselineBytesPerSec: 2_000_000,
        })
      ),
      []
    );
    assert.deepEqual(
      activeKinds(
        obs({
          id: 'a',
          transferring: true,
          currentBytesPerSec: 100,
          baselineBytesPerSec: null,
        })
      ),
      []
    );
  });

  it('holds transient conditions and only alerts after the sustained window', () => {
    const tracker = new ProviderHealthTracker(fast);
    const down = [
      obs({
        id: 'p1',
        name: 'News',
        state: 'offline',
        lastDialErrorAt: 2_000,
        lastDialOkAt: 1_000,
      }),
    ];
    tracker.observe(down, 0, 'running');
    assert.equal(tracker.report().alerts.length, 0);
    tracker.observe(down, 500, 'running');
    assert.equal(tracker.report().alerts.length, 0);
    tracker.observe(down, 1_000, 'running');
    assert.equal(tracker.report().alerts.length, 1);
    assert.equal(tracker.report().alerts[0].kind, 'offline');
    assert.equal(tracker.report().events[0].action, 'opened');
  });

  it('clears an alert and records history when the provider recovers', () => {
    const tracker = new ProviderHealthTracker(fast);
    tracker.observe(
      [obs({ id: 'p1', name: 'News', tripped: true })],
      0,
      'running'
    );
    assert.equal(tracker.report().alerts.length, 1);
    tracker.observe([obs({ id: 'p1', name: 'News' })], 100, 'running');
    assert.equal(tracker.report().alerts.length, 0);
    assert.equal(tracker.report().events[0].action, 'cleared');
  });

  it('does not treat a stopped engine as an outage', () => {
    const tracker = new ProviderHealthTracker(fast);
    tracker.observe([obs({ id: 'p1', state: 'offline' })], 5_000, 'stopped');
    assert.equal(tracker.report().alerts.length, 0);
  });

  it('does not treat idle providers as an outage while the engine is running', () => {
    const tracker = new ProviderHealthTracker(fast);
    tracker.observe(
      [obs({ id: 'p1', name: 'News', state: 'idle' })],
      0,
      'running'
    );
    tracker.observe(
      [obs({ id: 'p1', name: 'News', state: 'idle' })],
      5_000,
      'running'
    );
    assert.equal(tracker.report().alerts.length, 0);
  });

  it('alerts immediately when the circuit breaker trips', () => {
    const tracker = new ProviderHealthTracker(fast);
    tracker.observe(
      [obs({ id: 'p1', name: 'News', tripped: true })],
      10,
      'running'
    );
    assert.equal(tracker.report().alerts[0]?.kind, 'circuit_breaker');
  });
});
