import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@aiostreams/ui/button';
import { TextInput } from '@aiostreams/ui/text-input';
import { LuffyError } from '@aiostreams/ui/shared/luffy-error';
import { cn } from '@aiostreams/ui/core/styling';
import {
  eventFollowsTeams,
  followedFirst,
  groupSportsEvents,
  hideScoreText,
  isSportsChannel,
  leagueOf,
  sportKindOf,
  type SportKindId,
  type SportsEvent,
} from '@aiostreams/core/src/jellyfin/sports';
import { useSession } from '@/lib/jellyfin/session';
import { useKey, useLiveTvView } from '@/lib/jellyfin/queries';
import { settings, useSetting } from '@/lib/settings';
import { caughtUp, endOf, startOf, useNow } from '@/features/live-tv/live-tv';
import {
  organizeChannels,
  useAllChannels,
  useCleanChannelNames,
  useLineupPrefs,
} from '@/features/live-tv/lineup';
import { PillTabs } from '@/components/pill-tabs';
import { Switch } from '@/components/switch';
import { airTime, dayLabel } from '@/lib/format';
import { navigate, to } from '@/lib/paths';
import { PAGE_TOP, PageHeader, PageMessage } from '@/components/shell/page';
import { useVersionPicker } from '@/features/versions/version-picker';
import { usePlay } from '@/features/player/use-play';
import { usePlaybackInfoOptions } from '@/lib/jellyfin/playback-info';
import type {
  BaseItemDto,
  BaseItemDtoQueryResult,
  SourceInfo,
} from '@/lib/jellyfin/types';
import {
  sportsChannelsUnavailable,
  sportsFallbackChannelsReady,
  sportsUsesChannelFallback,
} from './fallback';
import { sportsGuideQuery } from './guide';
import { preparedSportsSource } from './play';

const PAGE = cn(
  'relative z-[1] flex flex-col gap-4 overflow-y-auto px-4 pb-16 lg:ps-[var(--page-start,0px)] lg:pe-10',
  PAGE_TOP
);

const DAY_MS = 86_400_000;
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

type SportsFilter = 'mine' | 'all';

const sportLabel = (id: SportKindId) =>
  ({
    'american-football': t`American football`,
    basketball: t`Basketball`,
    baseball: t`Baseball`,
    hockey: t`Ice hockey`,
    tennis: t`Tennis`,
    golf: t`Golf`,
    cricket: t`Cricket`,
    rugby: t`Rugby`,
    f1: t`Formula 1`,
    motorsport: t`Motorsport`,
    mma: t`MMA`,
    boxing: t`Boxing`,
    football: t`Football`,
    other: t`Other sports`,
  })[id];

function dayName(offset: number, dayStart: number): string {
  if (offset === 0) return t`Today`;
  if (offset === 1) return t`Tomorrow`;
  if (offset === -1) return t`Yesterday`;
  return dayLabel(new Date(dayStart).toISOString());
}

function useFallbackProgrammes(channelIds: string[], from: number, to: number) {
  const { client, user } = useSession();
  const key = useKey();
  const query = useQuery({
    queryKey: [...key, 'sports-programmes', channelIds.join(), from, to],
    enabled: channelIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const items: BaseItemDto[] = [];
      for (let i = 0; i < channelIds.length; i += 40) {
        const page = await client.post<BaseItemDtoQueryResult>(
          '/LiveTv/Programs',
          {
            UserId: user.Id,
            ChannelIds: channelIds.slice(i, i + 40),
            MinEndDate: new Date(from).toISOString(),
            MaxStartDate: new Date(to).toISOString(),
            SortBy: ['StartDate'],
            Fields: ['Overview', 'Genres'],
          }
        );
        items.push(...(page.Items ?? []));
      }
      return items;
    },
  });
  return {
    items: query.data ?? [],
    loading: channelIds.length > 0 && query.isPending,
    failed: query.isError && !query.data,
  };
}

function usePreparedSportsGuide(from: number, to: number, enabled: boolean) {
  const { client, user } = useSession();
  const key = useKey();
  return useQuery({
    ...sportsGuideQuery(client, user.Id ?? '', key, from, to),
    enabled: enabled && !!user.Id,
  });
}

/** Start a channel from the stream the Sports list already resolved. */
function useSportsPlay() {
  const picker = useVersionPicker();
  const play = usePlay();
  const queryClient = useQueryClient();
  const infoOptions = usePlaybackInfoOptions();
  return (channel: BaseItemDto) => {
    const source = preparedSportsSource(channel);
    if (!source) {
      picker.play(channel);
      return;
    }
    if (source.Id)
      void queryClient.prefetchQuery(infoOptions(channel.Id!, source.Id));
    void play(channel, { source, startMs: 0 });
  };
}

function eventText(event: SportsEvent): string {
  const programme =
    event.programmes.find((item) => item.channelId === event.channelIds[0]) ??
    event.programmes[0];
  return [
    event.title,
    programme?.overview,
    ...(programme?.genres ?? []),
    programme?.channelName,
  ]
    .filter(Boolean)
    .join(' ');
}

const nextMidnight = (dayStart: number) => {
  const next = new Date(dayStart);
  next.setDate(next.getDate() + 1);
  next.setHours(0, 0, 0, 0);
  return next.getTime();
};

function EventCard({
  event,
  hideScores,
  teams,
  onPlay,
}: {
  event: SportsEvent;
  hideScores: boolean;
  teams: string[];
  onPlay(): void;
}) {
  const title = hideScores ? hideScoreText(event.title) : event.title;
  const best = event.programmes.find(
    (p) => p.channelId === event.channelIds[0]
  );
  const league = leagueOf(eventText(event));
  const followed = eventFollowsTeams(event, teams);
  return (
    <button
      type="button"
      data-ui="sports-event"
      data-followed={followed || undefined}
      onClick={onPlay}
      className="flex min-w-[14rem] max-w-[18rem] flex-none flex-col gap-1 rounded-2xl bg-white/5 p-3 text-start hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <span className="text-xs font-semibold uppercase tracking-wide text-[--muted]">
        {event.phase === 'live' ? (
          <Trans>Live</Trans>
        ) : (
          airTime(new Date(event.start).toISOString())
        )}
        {followed ? (
          <>
            {' · '}
            <Trans>Following</Trans>
          </>
        ) : null}
      </span>
      <span className="line-clamp-2 font-semibold">{title}</span>
      <span className="truncate text-xs text-gray-300">
        {[league, best?.channelName].filter(Boolean).join(' · ')}
        {event.channelIds.length > 1 ? ` · ${event.channelIds.length}` : ''}
      </span>
    </button>
  );
}

function EventRow({
  title,
  events,
  hideScores,
  teams,
  channels,
  onPlay,
}: {
  title: React.ReactNode;
  events: SportsEvent[];
  hideScores: boolean;
  teams: string[];
  channels: BaseItemDto[];
  onPlay: (channel: BaseItemDto) => void;
}) {
  if (!events.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:none]">
        {followedFirst(events, teams).map((event) => (
          <EventCard
            key={`${event.key}:${event.start}`}
            event={event}
            hideScores={hideScores}
            teams={teams}
            onPlay={() => {
              const channelId = event.channelIds[0];
              const channel = channels.find((item) => item.Id === channelId);
              if (channel) onPlay(channel);
              else {
                const programme =
                  event.programmes.find(
                    (item) => item.channelId === channelId
                  ) ?? event.programmes[0];
                navigate(
                  to.sportsGame(programme?.id ?? '', programme?.channelId)
                );
              }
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
  const { prefs } = useLineupPrefs();
  const clean = useCleanChannelNames();
  const [teams, setTeams] = useSetting(settings.interface.sportsTeams);
  const [hideScores, setHideScores] = useSetting(
    settings.interface.hideSportsScores
  );
  const [teamDraft, setTeamDraft] = React.useState('');
  const filter: SportsFilter = requestedFilter === 'mine' ? 'mine' : 'all';
  const dayOffset = Number(requestedDay);
  const offset = Number.isFinite(dayOffset) ? dayOffset : 0;
  const dayStart = new Date(today).setDate(new Date(today).getDate() + offset);
  const dayEnd = nextMidnight(dayStart);
  const playChannel = useSportsPlay();
  const queryClient = useQueryClient();
  const infoOptions = usePlaybackInfoOptions();
  // The prepared day does not wait on the Live TV view; a saved copy can paint first.
  const prepared = usePreparedSportsGuide(dayStart, dayEnd, true);
  // A later refetch can fail while the earlier guide is still cached.
  const fallback = sportsUsesChannelFallback(prepared);
  const all = useAllChannels(!!view.data && fallback);
  const sourceChannels = fallback
    ? all.channels
    : (prepared.data?.Channels ?? []);
  const channels = React.useMemo(
    () => organizeChannels(sourceChannels, prefs, { clean }),
    [sourceChannels, prefs, clean]
  );
  const channelsReady = !fallback || sportsFallbackChannelsReady(all);
  const channelsMissing = fallback && sportsChannelsUnavailable(all);
  const fallbackProgrammes = useFallbackProgrammes(
    fallback && channelsReady && !channelsMissing
      ? channels.map((channel) => channel.Id!).filter(Boolean)
      : [],
    dayStart,
    dayEnd
  );
  const channelsLoading = fallback
    ? (!channelsMissing &&
        (all.isPending || all.isLoading || !channelsReady)) ||
      fallbackProgrammes.loading
    : prepared.isPending && !prepared.data;
  const programmes = fallback
    ? fallbackProgrammes.items
    : (prepared.data?.Programmes ?? []);
  const favouriteIds = new Set(
    channels
      .filter((channel) => channel.UserData?.IsFavorite)
      .map((channel) => channel.Id!)
  );
  const events = React.useMemo(() => {
    const visible = new Set(channels.map((channel) => channel.Id));
    const grouped = groupSportsEvents(
      programmes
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
            channels.find((channel) => channel.Id === item.ChannelId)?.Name ??
            item.ChannelName ??
            '',
          catchup: caughtUp(item),
          sportsFlag: !!item.IsSports,
        })),
      channels.map((channel) => ({
        id: channel.Id ?? '',
        name: channel.OriginalTitle || channel.Name || '',
        genres: channel.Genres ?? undefined,
        favorite: favouriteIds.has(channel.Id ?? ''),
      })),
      now
    );
    const shown =
      offset < 0
        ? grouped
        : grouped.filter((event) => event.phase !== 'finished');
    return filter === 'mine'
      ? shown.filter(
          (event) =>
            eventFollowsTeams(event, teams) ||
            event.channelIds.some((id) => favouriteIds.has(id))
        )
      : shown;
  }, [programmes, channels, favouriteIds, now, filter, teams, offset]);

  const days = [-1, 0, 1, 2, 3];
  const choose = (next: { day?: number; filter?: SportsFilter }) => {
    navigate(
      to.sports({
        day: String(next.day ?? offset),
        filter: next.filter ?? filter,
      }),
      { replace: true }
    );
  };

  const addTeam = () => {
    const name = teamDraft.trim();
    if (!name || teams.includes(name) || teams.length >= 40) return;
    setTeams([...teams, name]);
    setTeamDraft('');
  };

  const live = events.filter((event) => event.phase === 'live');
  const liveChannels = live.map((event) => event.channelIds[0] ?? '').join();
  React.useEffect(() => {
    for (const channelId of liveChannels.split(',')) {
      if (!channelId) continue;
      const channel = channels.find((item) => item.Id === channelId);
      const source = preparedSportsSource(channel);
      if (channel?.Id)
        void queryClient.prefetchQuery(
          infoOptions(channel.Id, source?.Id ?? undefined)
        );
    }
  }, [liveChannels, channels, queryClient, infoOptions]);

  if (view.isError)
    return (
      <PageMessage>
        <LuffyError title={t`Could not load Live TV`} />
      </PageMessage>
    );
  if (!view.isLoading && !view.data && !prepared.data)
    return (
      <PageMessage>
        <LuffyError title={t`No live TV here`} />
      </PageMessage>
    );

  const upcoming = events.filter((event) => event.phase === 'upcoming');
  const sports = [
    ...new Set(events.map((event) => sportKindOf(eventText(event)))),
  ];

  return (
    <div data-ui="sports" className={PAGE}>
      <PageHeader
        title={<Trans>Sports</Trans>}
        beside={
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
          Today and upcoming games from your Live TV guide. One press plays the
          channel carrying the event. Scores and league tables are not in the
          guide, so they are not shown.
        </Trans>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <PillTabs
          name="sports-filter"
          options={[
            { value: 'mine' as const, label: t`My Sports` },
            { value: 'all' as const, label: t`All Events` },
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
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">
          <Trans>Follow teams</Trans>
        </h2>
        <div className="flex flex-wrap gap-2">
          {teams.map((team) => (
            <Button
              key={team}
              size="sm"
              intent="white"
              className="rounded-full"
              aria-label={t`Unfollow ${team}`}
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
              addTeam();
            }}
          />
          <Button
            size="sm"
            intent="gray-subtle"
            className="rounded-full"
            onClick={addTeam}
          >
            <Trans>Follow</Trans>
          </Button>
        </div>
      </section>
      {channelsLoading && (
        <p className="text-[--muted]">
          <Trans>Loading the guide…</Trans>
        </p>
      )}
      <EventRow
        title={<Trans>Live now</Trans>}
        events={live}
        hideScores={hideScores}
        teams={teams}
        channels={channels}
        onPlay={playChannel}
      />
      <EventRow
        title={<Trans>Coming up</Trans>}
        events={upcoming}
        hideScores={hideScores}
        teams={teams}
        channels={channels}
        onPlay={playChannel}
      />
      {sports.map((id) => (
        <EventRow
          key={id}
          title={sportLabel(id)}
          events={events.filter(
            (event) => sportKindOf(eventText(event)) === id
          )}
          hideScores={hideScores}
          teams={teams}
          channels={channels}
          onPlay={playChannel}
        />
      ))}
      {!channelsLoading &&
        (fallback
          ? channelsMissing || fallbackProgrammes.failed
          : prepared.isError && !prepared.data) && (
          <p className="text-[--muted]">
            <Trans>Could not load the guide for this day.</Trans>
          </p>
        )}
      {!channelsLoading &&
        !(fallback
          ? channelsMissing || fallbackProgrammes.failed
          : prepared.isError && !prepared.data) &&
        !events.length && (
          <p className="text-[--muted]">
            <Trans>No sports programmes in the guide for this day.</Trans>
          </p>
        )}
      {prepared.data?.Partial && (
        <p className="text-sm text-[--muted]">
          <Trans>Some channels did not return a guide.</Trans>
        </p>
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
  const now = useNow();
  const today = midnight(now);
  const prepared = usePreparedSportsGuide(
    today - DAY_MS,
    today + DAY_MS,
    true
  );
  const playChannel = useSportsPlay();
  const [hideScores] = useSetting(settings.interface.hideSportsScores);
  const programme = (prepared.data?.Programmes ?? []).find(
    (item) => item.Id === programId
  );
  const channel = (prepared.data?.Channels ?? []).find(
    (item) => item.Id === (channelId || programme?.ChannelId)
  );
  const title = programme?.Name
    ? hideScores
      ? hideScoreText(programme.Name)
      : programme.Name
    : '';

  if (prepared.isError || (prepared.isFetched && !programme))
    return (
      <PageMessage>
        <LuffyError title={t`Could not load this game`} />
      </PageMessage>
    );

  return (
    <div data-ui="sports-game" className={PAGE}>
      <PageHeader
        title={title || <Trans>Game</Trans>}
        beside={
          <Button
            intent="gray-subtle"
            className="rounded-full"
            onClick={() => navigate(to.sports())}
          >
            <Trans>Sports</Trans>
          </Button>
        }
      />
      {programme && (
        <div className="space-y-3">
          <p className="text-sm text-[--muted]">
            {[
              channel?.Name ?? programme.ChannelName,
              programme.StartDate && airTime(programme.StartDate),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {channel && (
            <Button
              intent="white"
              className="rounded-full"
              onClick={() => playChannel(channel)}
            >
              <Trans>Watch</Trans>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Sports channels stay available for tests that still classify a lineup. */
export function sportsChannelHint(channel: BaseItemDto) {
  return isSportsChannel({
    id: channel.Id ?? '',
    name: channel.OriginalTitle || channel.Name || '',
    genres: channel.Genres ?? undefined,
  });
}
