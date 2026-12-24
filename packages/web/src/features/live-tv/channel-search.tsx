import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { BiSearch, BiX } from 'react-icons/bi';
import { useQueries } from '@tanstack/react-query';
import { cn } from '@aiostreams/ui/core/styling';
import { TextInput } from '@aiostreams/ui/text-input';
import { useSession } from '@/lib/jellyfin/session';
import { useKey } from '@/lib/jellyfin/queries';
import { channelMatches, searchWords } from './channel-match';
import type { BaseItemDto, BaseItemDtoQueryResult } from '@/lib/jellyfin/types';

/** Channels whose programmes are asked for together while searching. */
const SEARCH_BATCH = 100;

/**
 * Programmes of every channel given, for matching what is on now and next
 * while searching.
 */
function useSearchSchedules(channels: BaseItemDto[], enabled: boolean) {
  const { client, user } = useSession();
  const key = useKey();
  const [from] = React.useState(
    () => Math.floor(Date.now() / 1_800_000) * 1_800_000
  );
  const batches = React.useMemo(() => {
    if (!enabled) return [];
    const ids = channels.map((c) => c.Id!).filter(Boolean);
    const out: string[][] = [];
    for (let i = 0; i < ids.length; i += SEARCH_BATCH)
      out.push(ids.slice(i, i + SEARCH_BATCH));
    return out;
  }, [channels, enabled]);
  return useQueries({
    queries: batches.map((ids) => ({
      queryKey: [...key, 'live-search-schedules', ids.join(), from],
      queryFn: () =>
        client.post<BaseItemDtoQueryResult>('/LiveTv/Programs', {
          UserId: user.Id,
          ChannelIds: ids,
          MinEndDate: new Date(from).toISOString(),
          MaxStartDate: new Date(from + 6 * 3_600_000).toISOString(),
          SortBy: ['StartDate'],
        }),
      staleTime: 10 * 60_000,
    })),
    combine: (results) => {
      const byChannel = new Map<string, BaseItemDto[]>();
      for (const { data } of results)
        for (const p of data?.Items ?? []) {
          if (!p.ChannelId) continue;
          const list = byChannel.get(p.ChannelId) ?? [];
          list.push(p);
          byChannel.set(p.ChannelId, list);
        }
      return { byChannel, pending: results.some((r) => r.isPending) };
    },
  });
}

/**
 * The Live TV search: the query typed, and the channels of the group that
 * answer it. While searching, the group's pages are read to their end so
 * channels not yet scrolled to are found too.
 */
export function useChannelSearch(
  channels: BaseItemDto[],
  pages: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => Promise<unknown>;
  },
  now: number,
  groupName?: string,
  query?: string,
  setQuery?: (value: string) => void
) {
  const [inner, setInner] = React.useState('');
  const value = query ?? inner;
  const change = setQuery ?? setInner;
  const words = React.useMemo(() => searchWords(value), [value]);
  const searching = words.length > 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  React.useEffect(() => {
    if (searching && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [searching, hasNextPage, isFetchingNextPage, fetchNextPage, channels]);
  const schedules = useSearchSchedules(channels, searching);
  const results = React.useMemo(
    () =>
      searching
        ? channels.filter((c) =>
            channelMatches(
              c,
              words,
              schedules.byChannel.get(c.Id!),
              now,
              groupName
            )
          )
        : channels,
    [searching, channels, words, schedules.byChannel, now, groupName]
  );
  const loading =
    searching && (hasNextPage || isFetchingNextPage || schedules.pending);
  return { query: value, setQuery: change, searching, results, loading };
}

/** The search field on the Live TV screen, with a clear button once typed in. */
export function ChannelSearch({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange(value: string): void;
  className?: string;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className={cn('relative w-full sm:w-72', className)}>
      <TextInput
        type="search"
        autoComplete="off"
        enterKeyHint="search"
        value={value}
        onValueChange={onChange}
        onKeyDown={(e) => {
          // Enter puts the keys on the channels found.
          if (e.key === 'Enter') {
            const grid = e.currentTarget
              .closest('[data-ui=live-tv]')
              ?.querySelector<HTMLElement>(
                '[data-ui=guide], [data-ui=channel-list]'
              );
            if (grid) {
              e.preventDefault();
              grid.focus();
            }
          } else if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
        }}
        placeholder={t`Search channels or shows...`}
        aria-label={t`Search channels or shows`}
        leftIcon={<BiSearch className="text-xl" />}
        data-ui="live-search"
        className={cn(
          'rounded-full [&::-webkit-search-cancel-button]:hidden',
          value && 'pe-11'
        )}
        fieldClass="w-full"
      />
      {value && (
        <button
          type="button"
          data-ui="live-search-clear"
          aria-label={t`Clear search`}
          onClick={() => {
            onChange('');
            box.current?.querySelector<HTMLInputElement>('input')?.focus();
          }}
          className="absolute inset-y-1 end-1 z-[2] grid w-9 place-content-center rounded-full text-xl text-gray-300 hover:bg-white/10 focus-visible:bg-white/10"
        >
          <BiX />
        </button>
      )}
    </div>
  );
}

/** Shown in place of the channels when a search finds none. */
export function NoChannelMatches({
  query,
  onClear,
}: {
  query: string;
  onClear(): void;
}) {
  return (
    <div
      data-ui="live-search-empty"
      className="flex flex-col items-start gap-3 p-4 text-[--muted]"
    >
      <p>
        <Trans>No channels match “{query}”.</Trans>
      </p>
      <button
        type="button"
        onClick={onClear}
        className="rounded-full bg-gray-900 px-4 py-2 text-sm text-white hover:bg-gray-800"
      >
        <Trans>Clear search</Trans>
      </button>
    </div>
  );
}
