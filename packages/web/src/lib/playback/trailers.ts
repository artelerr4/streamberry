import { t } from '@lingui/core/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { currentHost } from '@/lib/hosts';
import type { BaseItemDto, SourceInfo } from '@/lib/jellyfin/types';
import { playbackOf } from './trailer-playback';

export {
  playbackOf,
  youTubeId,
  type TrailerPlayback,
} from './trailer-playback';

export interface Trailer {
  name: string;
  url: string;
}

/** Its default audio is where the user's Original language reads the language from. */
export const trailerSource = (
  url: string,
  originalLanguage: string | undefined
): SourceInfo => ({
  Id: `trailer:${url}`,
  MediaStreams: originalLanguage
    ? [{ Type: 'Audio', Index: 0, Language: originalLanguage }]
    : [],
  DefaultAudioStreamIndex: originalLanguage ? 0 : undefined,
});

export const trailersOf = (item: BaseItemDto): Trailer[] =>
  (item.RemoteTrailers ?? []).flatMap((trailer) =>
    trailer.Url ? [{ name: trailer.Name || t`Trailer`, url: trailer.Url }] : []
  );

// YouTube's links expire after some hours.
const trailerQuery = (url: string) => ({
  queryKey: ['trailer', url] as const,
  queryFn: () =>
    playbackOf(url, { resolveYouTube: currentHost().resolveYouTube }),
  staleTime: 60 * 60_000,
  gcTime: 60 * 60_000,
});

export const useTrailerPlayback = (url: string | undefined) =>
  useQuery({ ...trailerQuery(url ?? ''), enabled: !!url });

export function usePrefetchTrailer() {
  const queryClient = useQueryClient();
  return (url: string | undefined) => {
    if (url) void queryClient.prefetchQuery(trailerQuery(url));
  };
}
