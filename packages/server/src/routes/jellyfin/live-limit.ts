import { isChannel } from '@aiostreams/core';
import { getMeta } from './resolve.js';

/** Live TV and Sports presses play a listed stream and skip the title stream limiter. */
export function livePressSkipsStreamLimiter(
  descriptor: { k: string; t: string },
  meta?: unknown
): boolean {
  if (descriptor.k !== 'movie' && descriptor.k !== 'episode') return false;
  return isChannel(descriptor.t, meta ?? null);
}

/** Same check, reading channel meta when the descriptor type is not already live. */
export async function livePressSkipsStreamLimiterFor(
  ctx: Parameters<typeof getMeta>[0],
  descriptor: { k: string; t: string; i?: string; p?: string }
): Promise<boolean> {
  if (livePressSkipsStreamLimiter(descriptor)) return true;
  if (descriptor.k !== 'movie' && descriptor.k !== 'episode') return false;
  const meta = await getMeta(
    ctx,
    descriptor.t,
    descriptor.k === 'movie'
      ? (descriptor.p ?? descriptor.i ?? '')
      : (descriptor.i ?? '')
  ).catch(() => null);
  return livePressSkipsStreamLimiter(descriptor, meta);
}
