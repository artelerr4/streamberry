import React from 'react';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import type { JellyfinClient } from '@/lib/jellyfin/client';
import { useSession } from '@/lib/jellyfin/session';
import { useKey } from '@/lib/jellyfin/queries';
import { playerSupport, type PlaySupport } from '@/lib/playback/player-choice';
import { settings, useSetting } from '@/lib/settings';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import {
  sportsGuidePollMs,
  sportsGuideSupportKey,
  sportsPlaybackPending,
} from './play';

export interface SportsGuideResult {
  Channels?: BaseItemDto[];
  Programmes?: BaseItemDto[];
  Partial?: boolean;
}

function useSportsPlaySupport(): PlaySupport {
  const [choice] = useSetting(settings.player.choice);
  const [link] = useSetting(settings.player.link);
  const [p2p] = useSetting(settings.p2p.enabled);
  const [usenet] = useSetting(settings.usenet.enabled);
  return React.useMemo(() => playerSupport(), [choice, link, p2p, usenet]);
}

/** One prepared Sports day. A saved copy shows at once and refreshes behind it. */
export function sportsGuideQuery(
  client: JellyfinClient,
  userId: string,
  key: readonly unknown[],
  from: number,
  to: number,
  support: PlaySupport = playerSupport()
) {
  return queryOptions({
    queryKey: [
      ...key,
      'sports-guide',
      from,
      to,
      ...sportsGuideSupportKey(support),
    ],
    staleTime: 60_000,
    gcTime: 30 * 60_000,
    meta: { cache: 'home' as const },
    refetchOnMount: (query) =>
      sportsPlaybackPending(query.state.data?.Channels) ? 'always' : true,
    refetchInterval: (query) =>
      sportsGuidePollMs({
        pending: sportsPlaybackPending(query.state.data?.Channels),
        dataUpdateCount: query.state.dataUpdateCount,
        errorUpdateCount: query.state.errorUpdateCount,
        fetchFailureCount: query.state.fetchFailureCount,
      }),
    queryFn: () =>
      client.get<SportsGuideResult>('/LiveTv/SportsGuide', {
        UserId: userId,
        MinEndDate: new Date(from).toISOString(),
        MaxStartDate: new Date(to).toISOString(),
        TimezoneOffset: new Date().getTimezoneOffset(),
        TimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        EnableRequiredHttpHeaders: support.headers,
        EnableYouTube: support.youtube,
        EnableTorrents: support.torrent,
        EnableUsenet: support.usenet,
      }),
  });
}

/** Sports day query that follows the player and stream settings in force. */
export function useSportsGuideQuery(from: number, to: number) {
  const { client, user } = useSession();
  const key = useKey();
  const support = useSportsPlaySupport();
  return sportsGuideQuery(client, user.Id ?? '', key, from, to, support);
}

/** Read today's prepared Sports day as soon as Live TV is on screen. */
export function useSportsGuidePrefetch(enabled: boolean) {
  const { client, user } = useSession();
  const key = useKey();
  const support = useSportsPlaySupport();
  const queryClient = useQueryClient();
  React.useEffect(() => {
    if (!enabled || !user.Id) return;
    const from = new Date().setHours(0, 0, 0, 0);
    const next = new Date(from);
    next.setDate(next.getDate() + 1);
    void queryClient.prefetchQuery(
      sportsGuideQuery(client, user.Id, key, from, next.getTime(), support)
    );
  }, [enabled, client, user.Id, key, queryClient, support]);
}
