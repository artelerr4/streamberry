import React from 'react';
import { t } from '@lingui/core/macro';
import { settings } from '@/lib/settings';
import { appLog } from '@/lib/hosts/shell/bridge';
import { useLatest } from '@/hooks/use-latest';
import type { PlayerState } from './controller';
import { failoverStep } from './failover-versions';

export { nextVersions, noteFailed, noteStarted } from './failover-versions';

/** Buffering this long while playing counts as the version failing. */
const STALL_MS = 15_000;

interface Retry {
  label: string;
  run(): void;
}

interface Actions {
  positionMs(): number;
  /** Opens the version again from `positionMs`. */
  load(positionMs: number): void;
  /** Shows `error`, offering `retry`. */
  failed(error: string, retry: Retry): void;
  /** Takes back a failure a stall showed, as the stream moves again. */
  cleared(): void;
  next(positionMs: number): Promise<boolean>;
}

export interface Failover {
  /**
   * The version failed to play, offering `retry` when failover can't help.
   * `keepFile` keeps this release and shows that offer instead of opening
   * another version.
   */
  failed(error: string, retry?: Retry, keepFile?: boolean): void;
}

/**
 * Keeps a version playing: one that fails or stalls once it has played is
 * opened again from where it stopped, and the next version plays when that
 * fails too or a version never starts. With failover off, or none left, the
 * failure shows with a way to try again.
 */
export function useFailover(
  enabled: boolean,
  startMs: number,
  state: Pick<PlayerState, 'started' | 'waiting' | 'paused' | 'error'>,
  actions: Actions
): Failover {
  const latest = useLatest({ enabled, state, actions });
  const [failover] = React.useState(() => {
    let reopened = false;
    let resumeAt = startMs;
    let stalled = false;
    const failed = (error: string, retry?: Retry, keepFile = false) => {
      const { enabled, state, actions } = latest.current;
      const at = state.started ? actions.positionMs() : resumeAt;
      const load = () => {
        resumeAt = at;
        actions.load(at);
      };
      const fail = () =>
        actions.failed(error, retry ?? { label: t`Try again`, run: load });
      const step = failoverStep({
        enabled: enabled && settings.failover.enabled.read(),
        started: !!state.started,
        reopened,
        keepFile,
      });
      if (step === 'show') return fail();
      if (step === 'reload') {
        reopened = true;
        appLog('info', `failover: opening the version again: ${error}`);
        return load();
      }
      void actions.next(at).then((moved) => moved || fail());
    };
    return {
      failed,
      stall() {
        stalled = true;
        failed(
          t({
            comment: 'Follows "Playback failed:"',
            message: 'the stream stalled',
          })
        );
      },
      moving() {
        if (!stalled) return;
        stalled = false;
        if (latest.current.state.error) latest.current.actions.cleared();
      },
    };
  });

  const { started, waiting, paused, error } = state;
  const stuck = enabled && started && waiting && !paused && !error;
  React.useEffect(() => {
    if (!stuck) return;
    const timer = setTimeout(() => failover.stall(), STALL_MS);
    return () => clearTimeout(timer);
  }, [failover, stuck]);
  React.useEffect(() => {
    if (!waiting) failover.moving();
  }, [failover, waiting]);

  return failover;
}
