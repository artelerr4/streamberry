import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardProviderState } from './live.js';
import type { EngineProviderStatus } from '../../engine/index.js';

function provider(
  partial: Partial<EngineProviderStatus> = {}
): EngineProviderStatus {
  return {
    id: 'p1',
    state: 'offline',
    open: 0,
    ready: 0,
    allowed: 8,
    busy: 0,
    queued: 0,
    tripped: false,
    rate: 0,
    lastDialError: null,
    articles: 0,
    bytes: 0,
    missing: 0,
    undecodable: 0,
    errors: 0,
    zeroed: 0,
    busyMs: 0,
    fetchMs: 0,
    ttfbMs: 0,
    ttfbSamples: 0,
    ...partial,
  };
}

describe('dashboard provider state', () => {
  it('treats missing engine stats as idle, not offline', () => {
    assert.equal(dashboardProviderState(true, undefined), 'idle');
  });

  it('treats a pool with no connections and no dial error as idle', () => {
    assert.equal(dashboardProviderState(true, provider()), 'idle');
  });

  it('treats a later successful dial as idle after connections close', () => {
    assert.equal(
      dashboardProviderState(
        true,
        provider({
          lastDialError: 'timeout',
          dialFailedMsAgo: 5_000,
          signedInMsAgo: 1_000,
        })
      ),
      'idle'
    );
  });

  it('keeps offline when the last dial failed', () => {
    assert.equal(
      dashboardProviderState(
        true,
        provider({
          lastDialError: 'connection refused',
          dialFailedMsAgo: 1_000,
          signedInMsAgo: 5_000,
        })
      ),
      'offline'
    );
  });

  it('leaves online, connecting, auth_failed and disabled unchanged', () => {
    assert.equal(
      dashboardProviderState(true, provider({ state: 'online', open: 2 })),
      'online'
    );
    assert.equal(
      dashboardProviderState(true, provider({ state: 'connecting' })),
      'connecting'
    );
    assert.equal(
      dashboardProviderState(true, provider({ state: 'auth_failed' })),
      'auth_failed'
    );
    assert.equal(dashboardProviderState(false, provider()), 'disabled');
  });
});
