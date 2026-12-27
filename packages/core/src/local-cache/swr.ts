import { createLogger } from '../logging/logger.js';
import { UPSTREAM_TIMEOUT_MS } from './config.js';
import { isFresh, withTimeout } from './timeout.js';

const logger = createLogger('local-cache');
const inflight = new Map<string, Promise<unknown>>();

export interface SwrRecord<T> {
  value: T;
  fetchedAt: number;
}

export interface SwrOptions<T> {
  key: string;
  freshMs: number;
  timeoutMs?: number;
  read: () => Promise<SwrRecord<T> | null>;
  write: (value: T) => Promise<void>;
  fetch: (signal: AbortSignal) => Promise<T>;
  /** When the live fetch fails and nothing is cached. */
  empty: T;
}

async function refresh<T>(opts: SwrOptions<T>): Promise<T> {
  const existing = inflight.get(opts.key) as Promise<T> | undefined;
  if (existing) return existing;
  const timeoutMs = opts.timeoutMs ?? UPSTREAM_TIMEOUT_MS;
  const pending = (async () => {
    const value = await withTimeout(opts.fetch, timeoutMs, opts.key);
    await opts.write(value).catch((error) => {
      logger.debug(
        {
          key: opts.key,
          err: error instanceof Error ? error.message : String(error),
        },
        'cache write failed'
      );
    });
    return value;
  })().finally(() => {
    inflight.delete(opts.key);
  });
  inflight.set(opts.key, pending);
  return pending;
}

/**
 * Serve fresh cache immediately. Stale cache is returned while a refresh
 * runs in the background. A miss waits for upstream, then falls back to
 * stale or `empty` if upstream fails or times out.
 */
export async function staleWhileRevalidate<T>(opts: SwrOptions<T>): Promise<T> {
  let cached: SwrRecord<T> | null = null;
  try {
    cached = await opts.read();
  } catch (error) {
    logger.debug(
      { err: error instanceof Error ? error.message : String(error) },
      'cache read failed'
    );
  }

  if (cached && isFresh(cached.fetchedAt, opts.freshMs)) {
    return cached.value;
  }

  if (cached) {
    void refresh(opts).catch((error) => {
      logger.debug(
        {
          key: opts.key,
          err: error instanceof Error ? error.message : String(error),
        },
        'background revalidate failed; keeping stale'
      );
    });
    return cached.value;
  }

  try {
    return await refresh(opts);
  } catch (error) {
    logger.debug(
      {
        key: opts.key,
        err: error instanceof Error ? error.message : String(error),
      },
      'upstream failed with empty cache'
    );
    return opts.empty;
  }
}

export async function staleIfError<T>(opts: SwrOptions<T>): Promise<T> {
  return staleWhileRevalidate(opts);
}
