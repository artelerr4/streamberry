import type { Request } from 'express';
import type { JellyfinItem, PlaybackMemo } from '@aiostreams/core';
import type { JellyfinRequestContext } from './context.js';
import {
  decodeForRequest,
  mediaSourcesFrom,
  trackPreferences,
} from './items.js';
import { resolvePlayback } from './resolve.js';

const RESOLVE_CONCURRENCY = 4;

/**
 * Resolve each matched channel while the Sports list is prepared, so a press
 * can start the stream the list already named.
 */
export async function attachSportsPlayback(
  req: Request,
  ctx: JellyfinRequestContext,
  channels: JellyfinItem[]
): Promise<void> {
  if (!channels.length) return;
  const tracks = await trackPreferences(ctx);
  for (let i = 0; i < channels.length; i += RESOLVE_CONCURRENCY) {
    const slice = channels.slice(i, i + RESOLVE_CONCURRENCY);
    await Promise.all(
      slice.map(async (channel) => {
        const id = String(channel.Id ?? '');
        if (!id) return;
        const decoded = await decodeForRequest(ctx, id).catch(() => null);
        if (
          !decoded ||
          decoded.kind !== 'descriptor' ||
          decoded.descriptor.k !== 'movie'
        )
          return;
        const memo = await resolvePlayback(ctx, decoded.descriptor).catch(
          () => null
        );
        if (!memo) return;
        channel.MediaSources = sourcesOf(req, ctx, memo, id, tracks);
      })
    );
  }
}

function sourcesOf(
  req: Request,
  ctx: JellyfinRequestContext,
  memo: PlaybackMemo,
  itemId: string,
  tracks: Awaited<ReturnType<typeof trackPreferences>>
) {
  return mediaSourcesFrom(req, ctx, memo, {
    firstId: itemId,
    tracks,
  });
}
