import { isChannel } from '@aiostreams/core';

/** Live TV and Sports presses play a listed stream and skip the title stream limiter. */
export function livePressSkipsStreamLimiter(
  descriptor: { k: string; t: string },
  meta?: unknown
): boolean {
  if (descriptor.k !== 'movie' && descriptor.k !== 'episode') return false;
  return isChannel(descriptor.t, meta ?? null);
}
