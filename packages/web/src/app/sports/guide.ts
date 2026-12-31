import React from 'react';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import type { JellyfinClient } from '@/lib/jellyfin/client';
import { useSession } from '@/lib/jellyfin/session';
import { useKey } from '@/lib/jellyfin/queries';
import { playerSupport } from '@/lib/playback/player-choice';
import type { BaseItemDto } from '@/lib/jellyfin/types';

export interface SportsGuideResult {
  Channels?: BaseItemDto[];
  Programmes?: BaseItemDto[];
  Partial?: boolean;
}

/** One prepared Sports day. A saved copy shows at once and refreshes behind it. */
export function sportsGuideQuery(
  client: JellyfinClient,
  userId: string,
  key: readonly unknown[],
  from: number,
  to: number
) {
  return queryOptions({
    queryKey: [...key, 'sports-guide', from, to],
    staleTime: 60_000,
    gcTime: 30 * 60_000,
    meta: { cache: 'home' as const },
    queryFn: () => {
      const support = playerSupport();
      return client.get<SportsGuideResult>('/LiveTv/SportsGuide', {
        UserId: userId,
        MinEndDate: new Date(from).toISOString(),
        MaxStartDate: new Date(to).toISOString(),
        EnableRequiredHttpHeaders: support.headers,
        EnableYouTube: support.youtube,
        EnableTorrents: support.torrent,
        EnableUsenet: support.usenet,
      });
    },
  });
}

/** Read today's prepared Sports day as soon as Live TV is on screen. */
export function useSportsGuidePrefetch(enabled: boolean) {
  const { client, user } = useSession();
  const key = useKey();
  const queryClient = useQueryClient();
  React.useEffect(() => {
    if (!enabled || !user.Id) return;
    const from = new Date().setHours(0, 0, 0, 0);
    const next = new Date(from);
    next.setDate(next.getDate() + 1);
    void queryClient.prefetchQuery(
      sportsGuideQuery(client, user.Id, key, from, next.getTime())
    );
  }, [enabled, client, user.Id, key, queryClient]);
}
