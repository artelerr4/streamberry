import { ph, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { BiInfoCircle } from 'react-icons/bi';
import { IoPlay } from 'react-icons/io5';
import { Skeleton } from '@aiostreams/ui/skeleton';
import { cn } from '@aiostreams/ui/core/styling';
import { useSession } from '@/lib/jellyfin/session';
import {
  useFetchNextUp,
  useGenres,
  useItem,
  useItemPages,
  useRecommendations,
  useViews,
} from '@/lib/jellyfin/queries';
import { useSetFavorite } from '@/lib/jellyfin/watch-state';
import {
  backdropUrl,
  cardImages,
  posterUrl,
} from '@/lib/artwork/urls';
import { itemSubtitle, itemTitle, ticksToMs } from '@/lib/format';
import { href, itemPath, navigate, to } from '@/lib/paths';
import { Artwork } from '@/components/media/cards';
import { ItemMenu } from '@/components/media/item-menu';
import { Anchor } from '@/components/anchor';
import { useVersionPicker } from '@/features/versions/version-picker';
import { useNear } from '@/hooks/use-in-view';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { JellyfinClient } from '@/lib/jellyfin/client';

const ROW_LIMIT = 16;
const GENRE_CHIPS = [
  'Action',
  'Comedy',
  'Drama',
  'Horror',
  'Science Fiction',
  'Romance',
  'Animation',
  'Documentary',
  'Thriller',
  'Adventure',
];

type Chip =
  | { id: 'all'; label: string }
  | { id: 'movies'; label: string }
  | { id: 'series'; label: string }
  | { id: string; label: string; genre: string };

function matchesChip(item: BaseItemDto, chip: Chip) {
  if (chip.id === 'all') return true;
  if (chip.id === 'movies') return item.Type === 'Movie';
  if (chip.id === 'series') return item.Type === 'Series';
  if ('genre' in chip)
    return (item.Genres ?? []).some(
      (g) => g.toLowerCase() === chip.genre.toLowerCase()
    );
  return true;
}

function HeroActions({ item }: { item: BaseItemDto }) {
  const picker = useVersionPicker();
  const fetchNextUp = useFetchNextUp();
  const setFavorite = useSetFavorite();
  const favorite = !!item.UserData?.IsFavorite;
  const playable =
    item.Type === 'Series' ||
    ((item.Type === 'Movie' || item.Type === 'Episode') &&
      item.LocationType !== 'Virtual');
  const play = () =>
    item.Type === 'Series'
      ? void fetchNextUp(item.Id!).then((episode) =>
          episode
            ? picker.play(episode, {
                startMs: ticksToMs(episode.UserData?.PlaybackPositionTicks),
              })
            : navigate(itemPath(item))
        )
      : picker.play(item, {
          startMs: ticksToMs(item.UserData?.PlaybackPositionTicks),
        });
  return (
    <div
      data-ui="discover-hero-actions"
      className="flex flex-nowrap items-center gap-1 pt-2"
    >
      {playable && (
        <button
          type="button"
          data-ui="discover-hero-action"
          data-name="play"
          className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full bg-white px-2 text-[11px] font-bold text-black"
          onClick={play}
        >
          <IoPlay className="size-3.5" />
          <Trans>Play Instant</Trans>
        </button>
      )}
      <button
        type="button"
        data-ui="discover-hero-action"
        data-name="watchlist"
        className="inline-flex h-8 shrink-0 items-center rounded-full bg-white/12 px-2 text-[11px] font-semibold text-white/80"
        onClick={() =>
          item.Id &&
          setFavorite.mutate({ itemId: item.Id, favorite: !favorite })
        }
      >
        {favorite ? <Trans>✓ In Watchlist</Trans> : <Trans>+ Watchlist</Trans>}
      </button>
      <button
        type="button"
        data-ui="discover-hero-action"
        data-name="details"
        className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full bg-white/12 px-2 text-[11px] font-semibold text-white/80"
        onClick={() => navigate(itemPath(item))}
      >
        <BiInfoCircle className="size-3.5" />
        <Trans>Details</Trans>
      </button>
    </div>
  );
}

function PhoneHero({ item }: { item: BaseItemDto | undefined }) {
  const { client } = useSession();
  const details = useItem(item?.Id ?? '');
  const shown = details.data ?? item;
  const src = shown
    ? (backdropUrl(client, shown, { maxWidth: 640 }) ??
      posterUrl(client, shown, { maxWidth: 320 }))
    : null;
  return (
    <section className="relative h-[min(22.5rem,46svh)] overflow-hidden">
      {src && (
        <img
          src={src}
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(to_top,#1f1f1f_0%,rgba(31,31,31,0.55)_42%,transparent_72%)]" />
      <div className="absolute inset-x-0 bottom-0 px-3 pb-3">
        {shown ? (
          <>
            <h1 className="text-[1.65rem] font-bold tracking-tight text-white">
              <bdi>{itemTitle(shown)}</bdi>
            </h1>
            <p className="mt-0.5 text-xs text-white/75">
              {[
                shown.ProductionYear,
                shown.Type === 'Series' ? t`Series` : t`Movie`,
              ]
                .filter(Boolean)
                .join('  ·  ')}
            </p>
            <HeroActions item={shown} />
          </>
        ) : (
          <Skeleton className="h-16 w-48" />
        )}
      </div>
    </section>
  );
}

function ChipBar({
  chips,
  value,
  onChange,
}: {
  chips: Chip[];
  value: string;
  onChange(id: string): void;
}) {
  return (
    <div
      data-ui="discover-sticky"
      className="sticky top-0 z-10 bg-[#1f1f1f]/92 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur-md"
    >
      <div
        data-ui="discover-chips"
        className="flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {chips.map((chip) => {
          const on = chip.id === value;
          return (
            <button
              key={chip.id}
              type="button"
              data-ui="discover-chip"
              data-selected={on || undefined}
              onClick={() => onChange(chip.id)}
              className={cn(
                'h-9 shrink-0 rounded-full px-3.5 text-sm font-medium',
                on
                  ? 'bg-[linear-gradient(135deg,#ffffff,#d8d8de)] text-black'
                  : 'bg-white/10 text-white/80'
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RowHead({
  title,
  seeAll,
}: {
  title: React.ReactNode;
  seeAll?: string;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3 px-4">
      <h2 className="min-w-0 truncate text-lg font-semibold text-white">
        {title}
      </h2>
      {seeAll && (
        <button
          type="button"
          className="shrink-0 text-sm text-white/55"
          onClick={() => navigate(seeAll)}
        >
          <Trans>See All</Trans>
        </button>
      )}
    </div>
  );
}

function SnapRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  );
}

function TrendCard({
  item,
  client,
}: {
  item: BaseItemDto;
  client: JellyfinClient;
}) {
  const art =
    backdropUrl(client, item, { maxWidth: 480 }) ??
    posterUrl(client, item, { maxWidth: 320 });
  return (
    <ItemMenu item={item}>
      <Anchor
        href={href(itemPath(item))}
        className="relative block w-[66vw] max-w-[17.5rem] shrink-0 snap-start overflow-hidden rounded-[1.15rem]"
      >
        <div className="relative aspect-[3/4] bg-zinc-900">
          {art && (
            <img
              src={art}
              alt=""
              loading="lazy"
              className="absolute inset-0 h-full w-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,0.88)_0%,rgba(0,0,0,0.2)_42%,transparent_68%)]" />
          <div className="absolute inset-x-0 bottom-0 p-3">
            <p className="line-clamp-2 text-base font-semibold text-white">
              <bdi>{itemTitle(item)}</bdi>
            </p>
            <p className="mt-0.5 text-xs text-white/70">
              {[item.ProductionYear, item.Type === 'Series' ? t`Series` : t`Movie`]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>
      </Anchor>
    </ItemMenu>
  );
}

function PosterTile({
  item,
  client,
}: {
  item: BaseItemDto;
  client: JellyfinClient;
}) {
  return (
    <ItemMenu item={item}>
      <Anchor
        href={href(itemPath(item))}
        className="block w-[7.4rem] shrink-0 snap-start"
      >
        <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-zinc-900">
          <Artwork
            src={cardImages(client, item, 'poster', { maxWidth: 160 })}
            alt={item.Name ?? ''}
          />
        </div>
        <p className="mt-1 truncate text-xs text-white/85">
          <bdi>{item.Name}</bdi>
        </p>
        <p className="truncate text-[11px] text-white/50">
          {itemSubtitle(item)}
        </p>
      </Anchor>
    </ItemMenu>
  );
}

function GenreTile({
  name,
  item,
  client,
  onPick,
}: {
  name: string;
  item?: BaseItemDto;
  client: JellyfinClient;
  onPick(): void;
}) {
  const art = item
    ? (backdropUrl(client, item, { maxWidth: 320 }) ??
      posterUrl(client, item, { maxWidth: 160 }))
    : null;
  return (
    <button
      type="button"
      onClick={onPick}
      className="relative h-24 w-40 shrink-0 snap-start overflow-hidden rounded-2xl bg-zinc-800 text-left"
    >
      {art && (
        <img
          src={art}
          alt=""
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(0,0,0,0.25),rgba(0,0,0,0.72))]" />
      <span className="absolute inset-x-3 bottom-3 text-sm font-semibold text-white">
        {name}
      </span>
    </button>
  );
}

function CatalogRow({
  title,
  parentId,
  types,
  genre,
  sortBy,
  descending,
  seeAll,
  chip,
  first,
  large,
}: {
  title: React.ReactNode;
  parentId: string;
  types?: string;
  genre?: string;
  sortBy?: string;
  descending?: boolean;
  seeAll: string;
  chip: Chip;
  first?: boolean;
  large?: boolean;
}) {
  const { client } = useSession();
  const [ref, near] = useNear<HTMLElement>('500px', !!first);
  const pages = useItemPages(parentId, {
    types,
    genre,
    recursive: true,
    sortBy,
    descending,
    pageSize: ROW_LIMIT,
    enabled: near && !!parentId,
  });
  const items = (pages.data?.pages.flatMap((p) => p.Items ?? []) ?? []).filter(
    (item) => matchesChip(item, chip)
  );
  if (near && !pages.isLoading && !items.length) return null;
  return (
    <section ref={ref} className="pt-5">
      <RowHead title={title} seeAll={seeAll} />
      {!near || pages.isLoading ? (
        <div className="flex gap-3 px-4">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton
              key={i}
              className={cn(
                'shrink-0 rounded-xl',
                large ? 'h-56 w-[66vw]' : 'h-44 w-[7.4rem]'
              )}
            />
          ))}
        </div>
      ) : (
        <SnapRow>
          {items.map((item) =>
            large ? (
              <TrendCard key={item.Id} item={item} client={client} />
            ) : (
              <PosterTile key={item.Id} item={item} client={client} />
            )
          )}
        </SnapRow>
      )}
    </section>
  );
}

function RecommendationRows({ chip }: { chip: Chip }) {
  const { client } = useSession();
  const recommendations = useRecommendations();
  const rows = recommendations.data?.Rows ?? [];
  if (!rows.length) return null;
  return (
    <>
      {rows.map((row) => {
        const items = (row.Items ?? []).filter((item) =>
          matchesChip(item, chip)
        );
        if (!items.length) return null;
        return (
          <section key={row.Id} className="pt-5">
            <RowHead
              title={
                row.Kind === 'because' && row.SeedTitle
                  ? t`Because you watched ${ph({ SeedTitle: row.SeedTitle })}`
                  : t`Recommended for you`
              }
            />
            <SnapRow>
              {items.map((item) => (
                <PosterTile key={item.Id} item={item} client={client} />
              ))}
            </SnapRow>
          </section>
        );
      })}
    </>
  );
}

export function PhoneDiscover({
  skin,
  moviesId,
  showsId,
}: {
  skin: string;
  moviesId?: string;
  showsId?: string;
}) {
  const { client } = useSession();
  const views = useViews();
  const movies = moviesId ?? views.data?.Items?.find((v) => v.CollectionType === 'movies')?.Id;
  const shows = showsId ?? views.data?.Items?.find((v) => v.CollectionType === 'tvshows')?.Id;
  const movieGenres = useGenres(movies ?? '');
  const showGenres = useGenres(shows ?? '');
  const trending = useItemPages(movies ?? '', {
    types: 'Movie',
    recursive: true,
    pageSize: 8,
    enabled: !!movies,
  });
  const featured =
    trending.data?.pages[0]?.Items?.[0] ??
    undefined;
  const [chipId, setChipId] = React.useState('all');
  const genreNames = React.useMemo(() => {
    const fromServer = [
      ...(movieGenres.data?.Items ?? []),
      ...(showGenres.data?.Items ?? []),
    ]
      .map((g) => g.Name)
      .filter((name): name is string => !!name && name !== 'None');
    return [...new Set([...GENRE_CHIPS, ...fromServer])];
  }, [movieGenres.data, showGenres.data]);
  const chips: Chip[] = [
    { id: 'all', label: t`All` },
    { id: 'movies', label: t`Movies` },
    { id: 'series', label: t`Series` },
    ...genreNames.map((name) => ({
      id: `genre:${name}`,
      label: name === 'Science Fiction' ? t`Sci-Fi` : name,
      genre: name,
    })),
  ];
  const chip = chips.find((c) => c.id === chipId) ?? chips[0]!;
  const genre = 'genre' in chip ? chip.genre : undefined;
  const movieTypes = chip.id === 'series' ? undefined : 'Movie';
  const showParent = chip.id === 'movies' ? undefined : shows;

  return (
    <div
      data-ui="discover-stage"
      data-layout="phone"
      data-discover-skin={skin}
      className="relative min-h-[100dvh] bg-[var(--background,#1f1f1f)] pb-[calc(var(--nav-bar)+1rem)]"
    >
      <PhoneHero item={featured} />
      <ChipBar chips={chips} value={chip.id} onChange={setChipId} />
      {movies && chip.id !== 'series' && (
        <CatalogRow
          title={t`Trending Now`}
          parentId={movies}
          types="Movie"
          genre={genre}
          seeAll={to.discover(movies, { grid: '1', genre })}
          chip={chip}
          first
          large
        />
      )}
      {movies && chip.id !== 'series' && (
        <CatalogRow
          title={t`New Releases`}
          parentId={movies}
          types="Movie"
          genre={genre}
          sortBy="PremiereDate,ProductionYear"
          descending
          seeAll={to.discover(movies, { grid: '1', genre, sort: 'released' })}
          chip={chip}
          first
        />
      )}
      <RecommendationRows chip={chip} />
      <section className="pt-5">
        <RowHead title={t`Genres`} />
        <SnapRow>
          {genreNames.map((name) => {
            const sample =
              (trending.data?.pages[0]?.Items ?? []).find((item) =>
                (item.Genres ?? []).some(
                  (g) => g.toLowerCase() === name.toLowerCase()
                )
              ) ?? featured;
            return (
              <GenreTile
                key={name}
                name={name === 'Science Fiction' ? t`Sci-Fi` : name}
                item={sample}
                client={client}
                onPick={() => setChipId(`genre:${name}`)}
              />
            );
          })}
        </SnapRow>
      </section>
      {movies && chip.id !== 'series' && (
        <CatalogRow
          title={t`Top Rated`}
          parentId={movies}
          types={movieTypes}
          genre={genre}
          sortBy="CommunityRating"
          descending
          seeAll={to.discover(movies, { grid: '1', genre, sort: 'rating' })}
          chip={chip}
        />
      )}
      {showParent && chip.id !== 'movies' && (
        <CatalogRow
          title={t`Popular Series`}
          parentId={showParent}
          types="Series"
          genre={genre}
          seeAll={to.discover(showParent, { grid: '1', kind: 'Series', genre })}
          chip={chip}
        />
      )}
      {movies && chip.id !== 'series' && (
        <CatalogRow
          title={t`Coming Soon`}
          parentId={movies}
          types="Movie"
          genre={genre}
          sortBy="PremiereDate"
          descending
          seeAll={to.discover(movies, { grid: '1', genre })}
          chip={chip}
        />
      )}
    </div>
  );
}
