import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  applyLineup,
  displayChannelName,
  EMPTY_LINEUP,
  lineupIsCustom,
  parseLineupPrefs,
  serializeLineupPrefs,
  type LineupPrefs,
} from '@aiostreams/core/src/jellyfin/lineup-prefs';
import { cleanChannelName } from '@aiostreams/core/src/jellyfin/channel-name';
import { useSession } from '@/lib/jellyfin/session';
import { useKey } from '@/lib/jellyfin/queries';
import { settings, useSetting } from '@/lib/settings';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import { ALL, FAVOURITES, RECENT, useChannelPages } from './live-tv';

const PREFS_ID = 'aiostreams-web-lineup';
const PREFS_CLIENT = 'aiostreams-web';

export const CUSTOM_GROUP = 'custom:';

export const isCustomGroup = (group: string) => group.startsWith(CUSTOM_GROUP);

export const customGroupId = (group: string) =>
  isCustomGroup(group) ? group.slice(CUSTOM_GROUP.length) : group;

export function sourceName(channel: BaseItemDto): string {
  return channel.OriginalTitle || channel.Name || '';
}

export function presentChannel(
  channel: BaseItemDto,
  prefs: LineupPrefs,
  clean: boolean
): BaseItemDto {
  const source = sourceName(channel);
  const name = displayChannelName(
    { id: channel.Id ?? '', name: source },
    prefs,
    clean,
    cleanChannelName
  );
  if (name === channel.Name && source === (channel.OriginalTitle || source))
    return channel.OriginalTitle
      ? channel
      : { ...channel, OriginalTitle: source };
  return {
    ...channel,
    OriginalTitle: source,
    Name: name,
    CurrentProgram: channel.CurrentProgram
      ? { ...channel.CurrentProgram, ChannelName: name }
      : channel.CurrentProgram,
  };
}

export function presentChannels(
  channels: BaseItemDto[],
  prefs: LineupPrefs,
  clean: boolean
): BaseItemDto[] {
  return channels.map((channel) => presentChannel(channel, prefs, clean));
}

export function organizeChannels(
  channels: BaseItemDto[],
  prefs: LineupPrefs,
  opts: {
    clean: boolean;
    includeHidden?: boolean;
    group?: string;
  }
): BaseItemDto[] {
  const presented = presentChannels(channels, prefs, opts.clean);
  const groupId =
    opts.group && isCustomGroup(opts.group)
      ? customGroupId(opts.group)
      : undefined;
  const keepHidden =
    opts.includeHidden || opts.group === FAVOURITES || opts.group === RECENT;
  return applyLineup(
    presented.map((channel) => ({
      ...channel,
      id: channel.Id ?? '',
      name: sourceName(channel),
    })),
    prefs,
    { includeHidden: keepHidden, groupId }
  );
}

async function readPrefs(
  client: ReturnType<typeof useSession>['client'],
  userId: string
): Promise<LineupPrefs> {
  const stored = await client.get<{ CustomPrefs?: Record<string, string> }>(
    `/DisplayPreferences/${PREFS_ID}`,
    { client: PREFS_CLIENT, userId }
  );
  return parseLineupPrefs(stored.CustomPrefs?.lineup);
}

async function writePrefs(
  client: ReturnType<typeof useSession>['client'],
  userId: string,
  prefs: LineupPrefs
): Promise<void> {
  await client.post(
    `/DisplayPreferences/${PREFS_ID}`,
    {
      Id: PREFS_ID,
      Client: PREFS_CLIENT,
      CustomPrefs: { lineup: serializeLineupPrefs(prefs) },
    },
    { client: PREFS_CLIENT, userId }
  );
}

/** Serialize full-lineup writes so an earlier snapshot cannot finish last. */
let lineupWriteChain: Promise<void> = Promise.resolve();

function enqueueLineupWrite(write: () => Promise<void>): Promise<void> {
  const run = lineupWriteChain.then(write, write);
  lineupWriteChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function useLineupPrefs() {
  const { client, user } = useSession();
  const key = useKey();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...key, 'live-lineup'],
    queryFn: () => readPrefs(client, user.Id!),
    staleTime: 30_000,
  });
  const prefs = query.data ?? EMPTY_LINEUP;
  const ready = !!query.data;
  const latest = React.useRef(prefs);
  if (query.data) latest.current = query.data;
  const save = React.useCallback(
    async (
      next: LineupPrefs | ((current: LineupPrefs) => LineupPrefs)
    ): Promise<void> => {
      if (!ready) return;
      const current = latest.current;
      const parsed = parseLineupPrefs(
        typeof next === 'function' ? next(current) : next
      );
      latest.current = parsed;
      queryClient.setQueryData([...key, 'live-lineup'], parsed);
      await enqueueLineupWrite(() => writePrefs(client, user.Id!, parsed));
    },
    [client, key, queryClient, ready, user.Id]
  );
  return {
    prefs,
    save,
    isLoading: query.isPending,
    isError: query.isError && !query.data,
    custom: lineupIsCustom(prefs),
  };
}

export function useCleanChannelNames(): boolean {
  const [clean] = useSetting(settings.interface.cleanChannelNames);
  return clean;
}

/** Every channel in All, loaded through to the end so hide, order and groups can apply. */
export function useAllChannels(enabled = true) {
  const pages = useChannelPages(ALL, { pageSize: 200, enabled });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  React.useEffect(() => {
    if (enabled && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [enabled, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const channels = React.useMemo(
    () => pages.data?.pages.flatMap((page) => page.Items ?? []) ?? [],
    [pages.data]
  );
  return {
    channels,
    isLoading:
      pages.isLoading || (!!enabled && (!!hasNextPage || isFetchingNextPage)),
    isPending: !!enabled && pages.isPending,
    isError: pages.isError,
  };
}

export function useOrganizedChannels(
  group: string,
  pages: {
    data?: { pages: { Items?: BaseItemDto[]; TotalRecordCount?: number }[] };
    isLoading: boolean;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => Promise<unknown>;
  },
  searching = false
) {
  const { prefs } = useLineupPrefs();
  const clean = useCleanChannelNames();
  const custom = isCustomGroup(group);
  const needsAll = custom || prefs.order.length > 0 || prefs.hidden.length > 0;
  const all = useAllChannels(
    needsAll && group !== FAVOURITES && group !== RECENT
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  React.useEffect(() => {
    if (needsAll && !custom && hasNextPage && !isFetchingNextPage)
      void fetchNextPage();
  }, [needsAll, custom, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const loaded = React.useMemo(
    () => pages.data?.pages.flatMap((page) => page.Items ?? []) ?? [],
    [pages.data]
  );
  const channels = React.useMemo(() => {
    if (custom)
      return organizeChannels(all.channels, prefs, {
        clean,
        group,
        includeHidden: searching,
      });
    if (needsAll && group !== FAVOURITES && group !== RECENT) {
      const source = group === ALL ? all.channels : loaded;
      return organizeChannels(source, prefs, {
        clean,
        group,
        includeHidden: searching,
      });
    }
    return organizeChannels(loaded, prefs, {
      clean,
      group,
      includeHidden: searching,
    });
  }, [custom, all.channels, loaded, prefs, clean, group, needsAll, searching]);
  const loading =
    pages.isLoading ||
    (custom && all.isLoading) ||
    (needsAll &&
      group !== FAVOURITES &&
      group !== RECENT &&
      (group === ALL ? all.isLoading : hasNextPage || isFetchingNextPage));
  return { channels, loading, prefs, clean };
}
