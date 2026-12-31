import type { BaseItemDto, SourceInfo } from '@/lib/jellyfin/types';

/** The stream the Sports list already resolved for this channel, if it has one. */
export function preparedSportsSource(
  channel: BaseItemDto | undefined
): SourceInfo | undefined {
  const sources = (channel?.MediaSources ?? []) as SourceInfo[];
  const source = sources.find(
    (item) => !!item.Id && item.Type !== 'Placeholder'
  );
  if (!source) return undefined;
  // The player keys a version by the stream id PlaybackInfo adds.
  const id = source.aiostreams?.id ?? source.Id;
  return id ? { ...source, Id: id } : source;
}

export function sportsGuideSupportKey(support: {
  headers: boolean;
  youtube: boolean;
  torrent: boolean;
  usenet: boolean;
}): readonly [boolean, boolean, boolean, boolean] {
  return [support.headers, support.youtube, support.torrent, support.usenet];
}

/** True when a prepared day still has channels without a playable stream. */
export function sportsPlaybackPending(
  channels: readonly BaseItemDto[] | undefined
): boolean {
  if (!channels?.length) return false;
  return channels.some((channel) => !preparedSportsSource(channel));
}
