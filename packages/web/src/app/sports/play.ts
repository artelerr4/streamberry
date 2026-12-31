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
