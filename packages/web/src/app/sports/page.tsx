import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Button } from '@aiostreams/ui/button';
import { Switch } from '@aiostreams/ui/switch';
import { TextInput } from '@aiostreams/ui/text-input';
import { LuffyError } from '@aiostreams/ui/shared/luffy-error';
import { cn } from '@aiostreams/ui/core/styling';
import {
  filterMySports,
  groupSportsEvents,
  hideScoreText,
  isHighlightTitle,
  isSportsChannel,
  type SportsEvent,
} from '@aiostreams/core/src/jellyfin/sports';
import { useSession } from '@/lib/jellyfin/session';
import { useKey, useLiveTvView } from '@/lib/jellyfin/queries';
import { settings, useSetting } from '@/lib/settings';
import {
  caughtUp,
  endOf,
  startOf,
  useGuideRange,
  useNow,
} from '@/features/live-tv/live-tv';
import {
  organizeChannels,
  presentChannels,
  useAllChannels,
  useCleanChannelNames,
  useLineupPrefs,
} from '@/features/live-tv/lineup';
import { Preview } from '@/app/live-tv/_components/channel-details';
import { PillTabs } from '@/components/pill-tabs';
import { airTime, dayLabel } from '@/lib/format';
import { navigate, to } from '@/lib/paths';
import {
  canPreview,
  expandPlayback,
  playDocked,
  titleOf,
  usePlayback,
} from '@/lib/playback/session';
import { lastVersions } from '@/lib/playback/sources';
import { useVersionPicker } from '@/features/versions/version-picker';
import { PAGE_TOP, PageHeader, PageMessage } from '@/components/shell/page';
import type { BaseItemDto, BaseItemDtoQueryResult } from '@/lib/jellyfin/types';

const PAGE = cn(
  'relative z-[1] flex flex-col gap-4 overflow-y-auto px-4 pb-16 lg:ps-[var(--page-start,0px)] lg:pe-10',
  PAGE_TOP
);

const DAY_MS = 86_400_000;
const BATCH = 40;
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

type SportsFilter = 'mine' | 'all' | 'networks';

function dayName(offset: number, dayStart: number): string {
  if (offset === 0) return t`Today`;
  if (offset === 1) return t`Tomorrow`;
  if (offset === -1) return t`Yesterday`;
  return dayLabel(new Date(dayStart).toISOString());
}

interface SportsGuideResult {
  Channels?: BaseItemDto[];
  Programmes?: BaseItemDto[];
  Partial?: boolean;
}

function usePreparedSportsGuide(from: number, to: number, enabled: boolean) {
  const { client, user } = useSession();
  const key = useKey();
  return useQuery({
    queryKey: [...key, 'sports-guide', from, to],
    enabled,
    staleTime: 60_000,
    queryFn: () =>
      client.get<SportsGuideResult>('/LiveTv/SportsGuide', {
        UserId: user.Id,
        MinEndDate: new Date(from).toISOString(),
        MaxStartDate: new Date(to).toISOString(),
      }),
  });
}

function useDayProgrammes(channelIds: string[], from: number, to: number) {
  const { client, user } = useSession();
  const key = useKey();
  const query = useQuery({
    queryKey: [...key, 'sports-programmes', channelIds.join(), from, to],
    enabled: channelIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const items: BaseItemDto[] = [];
      const batches: string[][] = [];
      for (let i = 0; i < channelIds.length; i += BATCH)
        batches.push(channelIds.slice(i, i + BATCH));
      let failed = 0;
      for (let i = 0; i < batches.length; i += 3) {
        const pages = await Promise.all(
          batches.slice(i, i + 3).map((ids) =>
            client
              .post<BaseItemDtoQueryResult>('/LiveTv/Programs', {
                UserId: user.Id,
                ChannelIds: ids,
                MinEndDate: new Date(from).toISOString(),
                MaxStartDate: new Date(to).toISOString(),
                SortBy: ['StartDate'],
                Fields: ['Overview', 'Genres'],
              })
              .catch(() => {
                failed += 1;
                return { Items: [] } as BaseItemDtoQueryResult;
              })
          )
        );
        for (const page of pages) items.push(...(page.Items ?? []));
      }
      if (failed === batches.length) throw new Error('guide');
      return { items, partial: failed > 0 };
    },
  });
  return {
    items: query.data?.items ?? [],
    loading: channelIds.length > 0 && query.isPending,
    failed: query.isError && !query.data,
    partial: !!query.data?.partial,
  };
}

function EventCard({
  event,
  hideScores,
  onOpen,
}: {
  event: SportsEvent;
  hideScores: boolean;
  onOpen(): void;
}) {
  const title = hideScores ? hideScoreText(event.title) : event.title;
  const best = event.programmes.find(
    (p) => p.channelId === event.channelIds[0]
  );
  return (
    <button
      type="button"
      data-ui="sports-event"
      onClick={onOpen}
      className="flex min-w-[14rem] max-w-[18rem] flex-none flex-col gap-1 rounded-2xl bg-white/5 p-3 text-start hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <span className="text-xs font-semibold uppercase tracking-wide text-[--muted]">
        {event.phase === 'live' ? (
          <Trans>Live</Trans>
        ) : (
          airTime(new Date(event.start).toISOString())
        )}
      </span>
      <span className="line-clamp-2 font-semibold">{title}</span>
      <span className="truncate text-xs text-gray-300">
        {best?.channelName}
        {event.channelIds.length > 1 ? ` · ${event.channelIds.length}` : ''}
      </span>
    </button>
  );
}

function EventRow({
  title,
  events,
  hideScores,
}: {
  title: React.ReactNode;
  events: SportsEvent[];
  hideScores: boolean;
}) {
  if (!events.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:none]">
        {events.map((event) => (
          <EventCard
            key={`${event.key}:${event.start}`}
            event={event}
            hideScores={hideScores}
            onOpen={() => {
              const channelId = event.channelIds[0];
              const programme =
                event.programmes.find((item) => item.channelId === channelId) ??
                event.programmes[0];
              navigate(
                to.sportsGame(programme?.id ?? '', programme?.channelId)
              );
            }}
          />
        ))}
      </div>
    </section>
  );
}

export function SportsPage({
  day: requestedDay,
  filter: requestedFilter,
}: {
  day?: string;
  filter?: string;
}) {
  const view = useLiveTvView();
  const now = useNow();
  const today = midnight(now);
  const range = useGuideRange().data;
  const { prefs } = useLineupPrefs();
  const clean = useCleanChannelNames();
  const [teams, setTeams] = useSetting(settings.interface.sportsTeams);
  const [hideScores, setHideScores] = useSetting(
    settings.interface.hideSportsScores
  );
  const [teamDraft, setTeamDraft] = React.useState('');
  const filter: SportsFilter =
    requestedFilter === 'mine' || requestedFilter === 'networks'
      ? requestedFilter
      : 'all';
  const dayOffset = Number(requestedDay);
  const offset = Number.isFinite(dayOffset) ? dayOffset : 0;
  const dayStart = new Date(today).setDate(new Date(today).getDate() + offset);
  const prepared = usePreparedSportsGuide(
    dayStart,
    dayStart + DAY_MS,
    !!view.data
  );
  const fallback = prepared.isError;
  const all = useAllChannels(!!view.data && fallback);
  const sourceChannels = fallback
    ? all.channels
    : (prepared.data?.Channels ?? []);
  const channelsLoading = fallback ? all.isLoading : prepared.isPending;
  const channels = React.useMemo(
    () =>
      organizeChannels(sourceChannels, prefs, { clean }).map((channel) => ({
        ...channel,
      })),
    [sourceChannels, prefs, clean]
  );
  const sportsChannels = channels.filter((channel) =>
    isSportsChannel({
      id: channel.Id ?? '',
      name: channel.OriginalTitle || channel.Name || '',
      genres: channel.Genres ?? undefined,
    })
  );
  const scanIds = React.useMemo(() => {
    const sports = new Set(sportsChannels.map((channel) => channel.Id));
    const first = channels.filter(
      (channel) =>
        sports.has(channel.Id) ||
        channel.UserData?.IsFavorite ||
        channel.CurrentProgram?.IsSports
    );
    const rest = channels.filter((channel) => !first.includes(channel));
    return [...first, ...rest].map((channel) => channel.Id!).filter(Boolean);
  }, [channels, sportsChannels]);
  const scan = channels;
  const fallbackProgrammes = useDayProgrammes(
    fallback ? scanIds : [],
    dayStart,
    dayStart + DAY_MS
  );
  const programmes = fallback
    ? fallbackProgrammes
    : {
        items: prepared.data?.Programmes ?? [],
        loading: prepared.isPending,
        failed: false,
        partial: !!prepared.data?.Partial,
      };
  const favouriteIds = new Set(
    channels
      .filter((channel) => channel.UserData?.IsFavorite)
      .map((channel) => channel.Id!)
  );
  const events = React.useMemo(() => {
    const visible = new Set(channels.map((channel) => channel.Id));
    const grouped = groupSportsEvents(
      programmes.items
        .filter((item) => visible.has(item.ChannelId ?? ''))
        .map((item) => ({
          id: item.Id ?? '',
          title: item.Name ?? '',
          start: startOf(item),
          end: endOf(item),
          genres: item.Genres ?? undefined,
          overview: item.Overview ?? undefined,
          channelId: item.ChannelId ?? '',
          channelName:
            scan.find((channel) => channel.Id === item.ChannelId)?.Name ??
            item.ChannelName ??
            '',
          catchup: caughtUp(item),
          sportsFlag: !!item.IsSports,
        })),
      scan.map((channel) => ({
        id: channel.Id ?? '',
        name: channel.OriginalTitle || channel.Name || '',
        genres: channel.Genres ?? undefined,
        favorite: favouriteIds.has(channel.Id ?? ''),
      })),
      now
    );
    return filter === 'mine'
      ? filterMySports(grouped, teams, favouriteIds)
      : grouped;
  }, [programmes.items, scan, channels, favouriteIds, now, filter, teams]);

  const playback = titleOf(usePlayback());
  const docked = !!playback?.mini;
  const picker = useVersionPicker();
  const liveChannel = scan.find((c) => c.Id === playback?.itemId);

  const days = React.useMemo(() => {
    const back =
      range && range.from < today
        ? Math.round((today - midnight(range.from)) / DAY_MS)
        : 1;
    const ahead =
      range && range.to > today
        ? Math.min(6, Math.round((range.to - today) / DAY_MS))
        : 3;
    return Array.from({ length: back + ahead + 1 }, (_, i) => i - back);
  }, [range, today]);

  const choose = (next: { day?: number; filter?: SportsFilter }) => {
    navigate(
      to.sports({
        day: String(next.day ?? offset),
        filter: next.filter ?? filter,
      }),
      { replace: true }
    );
  };

  if (view.isError)
    return (
      <PageMessage>
        <LuffyError title={t`Could not load Live TV`} />
      </PageMessage>
    );
  if (!view.isLoading && !view.data)
    return (
      <PageMessage>
        <LuffyError title={t`No live TV here`} />
      </PageMessage>
    );

  const leagues = [
    ...new Set(sportsChannels.flatMap((c) => c.Genres ?? []).filter(Boolean)),
  ];

  return (
    <div data-ui="sports" className={PAGE}>
      <PageHeader
        title={<Trans>Sports</Trans>}
        actions={
          <Button
            intent="gray-subtle"
            className="rounded-full"
            onClick={() => navigate(to.live())}
          >
            <Trans>Live TV</Trans>
          </Button>
        }
      />
      <p className="max-w-3xl text-sm text-[--muted]">
        <Trans>
          Games and sports programmes from your Live TV guide. Scores, league
          tables and a highlights catalogue are not in the guide, so they are
          not shown.
        </Trans>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <PillTabs
          name="sports-filter"
          options={[
            { value: 'mine' as const, label: t`My Sports` },
            { value: 'all' as const, label: t`All Events` },
            { value: 'networks' as const, label: t`League Networks` },
          ]}
          value={filter}
          onChange={(next) => choose({ filter: next })}
        />
        <Switch
          side="right"
          label={t`Hide scores`}
          value={hideScores}
          onValueChange={setHideScores}
        />
      </div>
      <div
        data-ui="sports-days"
        className="flex flex-none gap-2 overflow-x-auto [scrollbar-width:none]"
      >
        {days.map((day) => (
          <Button
            key={day}
            size="sm"
            intent={day === offset ? 'white' : 'gray-subtle'}
            className="rounded-full"
            onClick={() => choose({ day })}
          >
            {dayName(
              day,
              new Date(today).setDate(new Date(today).getDate() + day)
            )}
          </Button>
        ))}
      </div>
      {docked && (
        <Preview
          channel={liveChannel}
          playing
          onPress={expandPlayback}
          className="max-w-md flex-none"
        />
      )}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">
          <Trans>Pick your teams</Trans>
        </h2>
        <div className="flex flex-wrap gap-2">
          {teams.map((team) => (
            <Button
              key={team}
              size="sm"
              intent="white"
              className="rounded-full"
              aria-label={t`Remove ${team}`}
              onClick={() => setTeams(teams.filter((item) => item !== team))}
            >
              {team} ×
            </Button>
          ))}
          <TextInput
            value={teamDraft}
            onValueChange={setTeamDraft}
            placeholder={t`Team name`}
            aria-label={t`Team name`}
            className="w-40 rounded-full"
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const name = teamDraft.trim();
              if (!name || teams.includes(name)) return;
              setTeams([...teams, name]);
              setTeamDraft('');
            }}
          />
          <Button
            size="sm"
            intent="gray-subtle"
            className="rounded-full"
            onClick={() => {
              const name = teamDraft.trim();
              if (!name || teams.includes(name)) return;
              setTeams([...teams, name]);
              setTeamDraft('');
            }}
          >
            <Trans>Add team</Trans>
          </Button>
        </div>
      </section>
      {filter === 'networks' ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">
            <Trans>League Networks</Trans>
          </h2>
          {leagues.length > 0 && (
            <p className="text-sm text-[--muted]">
              {leagues.length} <Trans>groups on your channels</Trans>
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sportsChannels.map((channel) => (
              <button
                key={channel.Id}
                type="button"
                className="rounded-xl bg-white/5 px-3 py-3 text-start hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                onClick={() => {
                  if (canPreview())
                    playDocked({
                      itemId: channel.Id!,
                      sourceId: lastVersions.get(channel.Id!)?.id ?? '',
                      startMs: 0,
                    });
                  else picker.play(channel);
                }}
              >
                <p className="font-semibold">{channel.Name}</p>
                <p className="truncate text-xs text-[--muted]">
                  {(channel.Genres ?? []).join(' · ')}
                </p>
              </button>
            ))}
          </div>
          {!sportsChannels.length && !channelsLoading && (
            <p className="text-[--muted]">
              <Trans>
                No sports channels stood out in the lineup. All Events still
                lists guide programmes that look like sport.
              </Trans>
            </p>
          )}
        </section>
      ) : (
        <>
          {(channelsLoading || programmes.loading) && (
            <p className="text-[--muted]">
              <Trans>Loading the guide…</Trans>
            </p>
          )}
          <EventRow
            title={<Trans>Live matches</Trans>}
            events={events.filter((e) => e.phase === 'live')}
            hideScores={hideScores}
          />
          <EventRow
            title={<Trans>Upcoming events</Trans>}
            events={events.filter((e) => e.phase === 'upcoming')}
            hideScores={hideScores}
          />
          <EventRow
            title={<Trans>Finished</Trans>}
            events={events.filter((e) => e.phase === 'finished')}
            hideScores={hideScores}
          />
          {!channelsLoading && !programmes.loading && programmes.failed && (
            <p className="text-[--muted]">
              <Trans>Could not load the guide for this day.</Trans>
            </p>
          )}
          {!channelsLoading &&
            !programmes.loading &&
            !programmes.failed &&
            !events.length && (
              <p className="text-[--muted]">
                <Trans>No sports programmes in the guide for this day.</Trans>
              </p>
            )}
          {programmes.partial && (
            <p className="text-sm text-[--muted]">
              <Trans>Some channels did not return a guide.</Trans>
            </p>
          )}
          {events.some((e) =>
            e.programmes.some((p) => isHighlightTitle(p.title) || p.catchup)
          ) && (
            <p className="text-sm text-[--muted]">
              <Trans>
                Finished programmes play from the start where the channel keeps
                catch-up. Titles that already say highlights or replay are
                listed with the other guide programmes.
              </Trans>
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function SportsGamePage({
  programId,
  channelId,
}: {
  programId: string;
  channelId?: string;
}) {
  const { client, user } = useSession();
  const key = useKey();
  const now = useNow();
  const [hideScores] = useSetting(settings.interface.hideSportsScores);
  const { prefs } = useLineupPrefs();
  const clean = useCleanChannelNames();
  const all = useAllChannels();
  const picker = useVersionPicker();
  const guideRange = useGuideRange();
  const range = guideRange.data;
  const window = React.useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const today = start.getTime();
    return {
      from:
        range && Number.isFinite(range.from)
          ? range.from
          : today - 7 * 86_400_000,
      to:
        range && Number.isFinite(range.to) ? range.to : today + 8 * 86_400_000,
    };
  }, [range]);
  const ids = React.useMemo(() => {
    const allIds = all.channels.map((channel) => channel.Id!).filter(Boolean);
    return channelId && allIds.includes(channelId)
      ? [channelId, ...allIds.filter((id) => id !== channelId)]
      : allIds;
  }, [all.channels, channelId]);
  const programme = useQueries({
    queries: [
      {
        queryKey: [...key, 'sports-game', programId, ids.join(), window.from],
        queryFn: async () => {
          const found: BaseItemDto[] = [];
          let failed = 0;
          for (let i = 0; i < ids.length; i += 40) {
            const batch = ids.slice(i, i + 40);
            try {
              const page = await client.post<BaseItemDtoQueryResult>(
                '/LiveTv/Programs',
                {
                  UserId: user.Id,
                  ChannelIds: batch,
                  MinEndDate: new Date(window.from).toISOString(),
                  MaxStartDate: new Date(window.to).toISOString(),
                  SortBy: ['StartDate'],
                  Fields: ['Overview', 'Genres'],
                }
              );
              found.push(...(page.Items ?? []));
            } catch {
              failed += 1;
            }
            const hit = found.find((item) => item.Id === programId);
            if (hit) return hit;
          }
          const hit = found.find((item) => item.Id === programId) ?? null;
          if (!hit && failed) throw new Error('guide');
          return hit;
        },
        enabled:
          !!programId &&
          ids.length > 0 &&
          (guideRange.isFetched || guideRange.isError),
      },
    ],
    combine: (results) => results[0],
  });
  const item = programme.data ?? undefined;
  const channels = presentChannels(all.channels, prefs, clean);
  const channel =
    channels.find((c) => c.Id === (channelId || item?.ChannelId)) ??
    channels.find((c) => c.Id === item?.ChannelId);
  const title = item?.Name
    ? hideScores
      ? hideScoreText(item.Name)
      : item.Name
    : '';
  const live = !!item && startOf(item) <= now && now < endOf(item);
  const playback = titleOf(usePlayback());
  const docked = !!playback?.mini;

  if (
    programme.isError ||
    (!all.isLoading && !ids.length) ||
    ((guideRange.isFetched || guideRange.isError) &&
      programme.isFetched &&
      !item)
  )
    return (
      <PageMessage>
        <LuffyError title={t`Could not load this game`} />
      </PageMessage>
    );

  return (
    <div data-ui="sports-game" className={PAGE}>
      <PageHeader
        title={title || <Trans>Game</Trans>}
        actions={
          <Button
            intent="gray-subtle"
            className="rounded-full"
            onClick={() => navigate(to.sports())}
          >
            <Trans>Sports</Trans>
          </Button>
        }
      />
      {item && (
        <div className="flex flex-col gap-4 lg:flex-row">
          <div className="min-w-0 flex-1 space-y-3">
            <p className="text-sm text-[--muted]">
              {[
                channel?.Name ?? item.ChannelName,
                item.StartDate && airTime(item.StartDate),
                item.EndDate && airTime(item.EndDate),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {item.Overview && (
              <p className="max-w-2xl text-sm text-gray-300">
                {hideScores ? hideScoreText(item.Overview) : item.Overview}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {channel && live && (
                <Button
                  intent="white"
                  className="rounded-full"
                  onClick={() => picker.play(channel)}
                >
                  <Trans>Watch</Trans>
                </Button>
              )}
              {caughtUp(item) && (
                <Button
                  intent={live ? 'gray-subtle' : 'white'}
                  className="rounded-full"
                  onClick={() => picker.play(item)}
                >
                  <Trans>Play from the start</Trans>
                </Button>
              )}
            </div>
            {!caughtUp(item) && item.EndDate && endOf(item) <= now && (
              <p className="text-sm text-[--muted]">
                <Trans>
                  This channel does not keep catch-up, so the finished programme
                  cannot be replayed.
                </Trans>
              </p>
            )}
          </div>
          <Preview
            channel={channel}
            programme={item}
            playing={docked}
            onPress={() =>
              docked
                ? expandPlayback()
                : channel && picker.play(live ? channel : item)
            }
            className="w-full max-w-md flex-none"
          />
        </div>
      )}
    </div>
  );
}
