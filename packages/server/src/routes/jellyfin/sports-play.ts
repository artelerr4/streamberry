import type { Request } from 'express';
import {
  isMemoFresh,
  resolveByItem,
  type JellyfinItem,
  type PlaybackMemo,
  type PlaySupport,
} from '@aiostreams/core';
import type { JellyfinRequestContext } from './context.js';
import {
  decodeForRequest,
  mediaSourcesFrom,
  trackPreferences,
} from './items.js';
import { resolvePlayback } from './resolve.js';
import { qs } from './context.js';

const RESOLVE_CONCURRENCY = 4;

/**
 * Attach streams already resolved for this configuration, and start the rest
 * without holding the Sports list. A press can then play a stream the list
 * already named, or fall back to the normal version lookup.
 */
export async function attachSportsPlayback(
  req: Request,
  ctx: JellyfinRequestContext,
  channels: JellyfinItem[]
): Promise<void> {
  if (!channels.length) return;
  const tracks = await trackPreferences(ctx);
  const support = sportsPlaySupport(req);
  const missing: JellyfinItem[] = [];
  for (const channel of channels) {
    const attached = await attachFreshSources(
      req,
      ctx,
      channel,
      tracks,
      support
    );
    if (!attached) missing.push(channel);
  }
  if (missing.length) void resolveMissing(ctx, missing);
}

async function attachFreshSources(
  req: Request,
  ctx: JellyfinRequestContext,
  channel: JellyfinItem,
  tracks: Awaited<ReturnType<typeof trackPreferences>>,
  support: PlaySupport
): Promise<boolean> {
  const id = String(channel.Id ?? '');
  if (!id) return true;
  const memo = await resolveByItem(ctx.uuid, ctx.scope(), id).catch(() => null);
  if (!memo || !isMemoFresh(memo)) return false;
  channel.MediaSources = sourcesOf(req, ctx, memo, id, tracks, support);
  return true;
}

async function resolveMissing(
  ctx: JellyfinRequestContext,
  channels: JellyfinItem[]
): Promise<void> {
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
        await resolvePlayback(ctx, decoded.descriptor).catch(() => null);
      })
    );
  }
}

function sportsPlaySupport(req: Request): PlaySupport {
  const flag = (name: string) => qs(req, name) === 'true';
  return {
    headers: flag('EnableRequiredHttpHeaders'),
    youtube: flag('EnableYouTube'),
    torrent: flag('EnableTorrents'),
    usenet: flag('EnableUsenet'),
  };
}

function sourcesOf(
  req: Request,
  ctx: JellyfinRequestContext,
  memo: PlaybackMemo,
  itemId: string,
  tracks: Awaited<ReturnType<typeof trackPreferences>>,
  support: PlaySupport
) {
  return mediaSourcesFrom(req, ctx, memo, {
    firstId: itemId,
    tracks,
    support,
  });
}
