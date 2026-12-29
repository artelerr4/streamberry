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
  logoUrl,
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

function HeroActions({
  item,
  compact,
}: {
  item: BaseItemDto;
  compact?: boolean;
}) {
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
      className={cn(
        'flex flex-nowrap items-center justify-center pt-3',
        compact ? 'w-full gap-1' : 'gap-2'
      )}
    >
      {playable && (
        <button
          type="button"
          data-ui="discover-hero-action"
          data-name="play"
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-full bg-white font-bold text-black',
            compact ? 'h-8 px-1.5 text-[11px]' : 'h-10 px-3.5 text-[13px]'
          )}
          onClick={play}
        >
          <IoPlay className={compact ? 'size-3.5' : 'size-4'} />
          <Trans>Play Instant</Trans>
        </button>
      )}
      <button
        type="button"
        data-ui="discover-hero-action"
        data-name="watchlist"
        className={cn(
          'inline-flex shrink-0 items-center rounded-full bg-black/35 font-semibold text-white/90 backdrop-blur-md',
          compact ? 'h-8 px-1.5 text-[11px]' : 'h-10 px-3.5 text-[13px]'
        )}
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
        aria-label={t`Details`}
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-full bg-white/20 text-white backdrop-blur-md',
          compact ? 'size-8' : 'size-10'
        )}
        style={{ border: '1px solid rgba(255,255,255,0.28)' }}
        onClick={() => navigate(itemPath(item))}
      >
        <BiInfoCircle className="size-5 text-white" />
      </button>
    </div>
  );
}

function genreDots(item: BaseItemDto) {
  return (item.Genres ?? [])
    .slice(0, 3)
    .map((g) => (g === 'Science Fiction' ? t`Sci-Fi` : g))
    .join('  •  ');
}

function TitleMark({
  item,
  client,
}: {
  item: BaseItemDto;
  client: JellyfinClient;
}) {
  const details = useItem(item.Id ?? '');
  const shown = details.data ?? item;
  const src = logoUrl(client, shown, { maxWidth: 320 });
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [src]);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={itemTitle(shown)}
        className="mx-auto max-h-16 max-w-[78%] object-contain drop-shadow"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <h1 className="px-3 text-center text-[1.7rem] font-bold tracking-tight text-white">
      <bdi>{itemTitle(shown)}</bdi>
    </h1>
  );
}

function HeroSwitch({
  value,
  onChange,
}: {
  value: 'a' | 'b';
  onChange(next: 'a' | 'b'): void;
}) {
  return (
    <div className="absolute end-3 top-[max(0.6rem,env(safe-area-inset-top))] z-20 flex rounded-full bg-black/45 p-0.5 text-[11px] font-semibold text-white/80 backdrop-blur">
      {(['a', 'b'] as const).map((id) => (
        <button
          key={id}
          type="button"
          data-ui="discover-hero-switch"
          data-hero={id}
          onClick={() => onChange(id)}
          className={cn(
            'rounded-full px-2.5 py-1',
            value === id && 'bg-white text-black'
          )}
        >
          {id.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function NetflixHero({ item }: { item: BaseItemDto | undefined }) {
  const { client } = useSession();
  const details = useItem(item?.Id ?? '');
  const shown = details.data ?? item;
  const poster = shown ? posterUrl(client, shown, { maxWidth: 400 }) : null;
  const wash = shown
    ? (backdropUrl(client, shown, { maxWidth: 480 }) ?? poster)
    : null;
  return (
    <section className="relative overflow-hidden px-4 pb-4 pt-[max(2.6rem,calc(env(safe-area-inset-top)+2.2rem))]">
      {wash && (
        <img
          src={wash}
          alt=""
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-70 blur-2xl"
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(31,31,31,0.25),#1f1f1f_92%)]" />
      {shown && poster ? (
        <div className="relative mx-auto w-[85%] overflow-hidden rounded-[1.35rem] shadow-[0_18px_40px_rgba(0,0,0,0.55)]">
          <img
            src={poster}
            alt=""
            className="aspect-[2/3] w-full object-cover"
          />
          <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,0.92)_0%,rgba(0,0,0,0.35)_38%,transparent_62%)]" />
          <div className="absolute inset-x-0 bottom-0 px-2 pb-3">
            <TitleMark item={shown} client={client} />
            {!!genreDots(shown) && (
              <p className="mt-2 text-center text-xs text-white/80">
                {genreDots(shown)}
              </p>
            )}
            <HeroActions item={shown} compact />
          </div>
        </div>
      ) : (
        <Skeleton className="relative mx-auto aspect-[2/3] w-[85%] rounded-[1.35rem]" />
      )}
    </section>
  );
}

function AppleHero({
  items,
  onIndex,
}: {
  items: BaseItemDto[];
  onIndex(index: number): void;
}) {
  const { client } = useSession();
  const [index, setIndex] = React.useState(0);
  const startX = React.useRef<number | null>(null);
  const still =
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;
  const featured = items.slice(0, 5);
  const item = featured[index] ?? featured[0];
  React.useEffect(() => onIndex(index), [index, onIndex]);
  const details = useItem(item?.Id ?? '');
  const shown = details.data ?? item;
  React.useEffect(() => {
    if (featured.length < 2 || still) return;
    const timer = window.setInterval(
      () => setIndex((n) => (n + 1) % featured.length),
      6000
    );
    return () => window.clearInterval(timer);
  }, [featured.length, still]);
  const go = (step: number) => {
    if (!featured.length) return;
    setIndex((n) => (n + step + featured.length) % featured.length);
  };
  const art = shown
    ? (backdropUrl(client, shown, { maxWidth: 800 }) ??
      posterUrl(client, shown, { maxWidth: 400 }))
    : null;
  return (
    <section
      className="relative h-[min(28rem,58svh)] overflow-hidden"
      onPointerDown={(e) => {
        startX.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (startX.current == null) return;
        const dx = e.clientX - startX.current;
        startX.current = null;
        if (dx > 40) go(-1);
        if (dx < -40) go(1);
      }}
    >
      {art && (
        <img
          key={art}
          src={art}
          alt=""
          className={cn(
            'absolute inset-0 h-full w-full object-cover',
            !still && 'animate-[discover-ken_12s_ease-in-out_infinite_alternate]'
          )}
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(to_top,#1f1f1f_0%,rgba(31,31,31,0.72)_28%,transparent_62%)]" />
      <div className="absolute inset-x-0 bottom-0 px-4 pb-4">
        {shown ? (
          <>
            <TitleMark item={shown} client={client} />
            <p className="mt-2 text-center text-xs text-white/80">
              {[
                shown.ProductionYear,
                shown.CommunityRating
                  ? shown.CommunityRating.toFixed(1)
                  : null,
                (shown.Genres ?? [])[0] === 'Science Fiction'
                  ? t`Sci-Fi`
                  : (shown.Genres ?? [])[0],
              ]
                .filter(Boolean)
                .join('  •  ')}
            </p>
            <HeroActions item={shown} />
            <div className="mt-3 flex justify-center gap-1.5">
              {featured.map((entry, i) => (
                <button
                  key={entry.Id}
                  type="button"
                  aria-label={entry.Name ?? ''}
                  onClick={() => setIndex(i)}
                  className={cn(
                    'h-1.5 rounded-full transition-all',
                    i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/40'
                  )}
                />
              ))}
            </div>
          </>
        ) : (
          <Skeleton className="mx-auto h-16 w-48" />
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
          <div className="absolute inset-x-0 bottom-0 h-1/3 bg-[linear-gradient(to_top,rgba(0,0,0,0.55),transparent)]" />
        </div>
        <div className="px-0.5 pt-2">
          <p className="line-clamp-2 text-sm font-semibold text-white">
            <bdi>{itemTitle(item)}</bdi>
          </p>
          <p className="mt-0.5 text-xs text-white/65">
            {[item.ProductionYear, item.Type === 'Series' ? t`Series` : t`Movie`]
              .filter(Boolean)
              .join(' · ')}
          </p>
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
  excludeId,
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
  excludeId?: string;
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
    (item) => matchesChip(item, chip) && item.Id !== excludeId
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
  const featuredItems = trending.data?.pages[0]?.Items ?? [];
  const [hero, setHero] = React.useState<'a' | 'b'>('a');
  const [heroIndex, setHeroIndex] = React.useState(0);
  const featured =
    hero === 'b'
      ? (featuredItems[heroIndex] ?? featuredItems[0])
      : featuredItems[0];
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
      className="relative min-h-[100dvh] bg-[var(--background,#1f1f1f)] pb-[calc(var(--nav-bar)+2.5rem)]"
    >
      <div className="relative">
        <HeroSwitch value={hero} onChange={setHero} />
        {hero === 'b' ? (
          <AppleHero items={featuredItems} onIndex={setHeroIndex} />
        ) : (
          <NetflixHero item={featuredItems[0]} />
        )}
      </div>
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
          excludeId={featured?.Id}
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
