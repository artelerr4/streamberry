import { ph, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { BiInfoCircle } from 'react-icons/bi';
import { IoPlay } from 'react-icons/io5';
import { Skeleton } from '@aiostreams/ui/skeleton';
import { cn } from '@aiostreams/ui/core/styling';
import { useSession } from '@/lib/jellyfin/session';
import { isKidsUser } from '@/features/kids/gate';
import {
  defaultGenre,
  libraryTypes,
  needsGenre,
  useFetchNextUp,
  useGenres,
  useItemPages,
  useRecommendations,
  useViews,
} from '@/lib/jellyfin/queries';
import { MediaRow } from '@/components/media/media-row';
import { offersFavourite, useSetFavorite } from '@/lib/jellyfin/watch-state';
import { backdropUrl, cardImages, posterUrl } from '@/lib/artwork/urls';
import {
  duration,
  itemSubtitle,
  itemTitle,
  libraryLabel,
  ticksToMs,
} from '@/lib/format';
import {
  catalogBrowsePath,
  displayCatalogName,
  isCollectionCatalog,
} from '@/lib/catalog-browse';
import { href, itemPath, navigate, to } from '@/lib/paths';
import { androidPhone } from '@/lib/device';
import { ItemsRow } from '@/components/media/items-row';
import { Artwork } from '@/components/media/cards';
import { ItemMenu } from '@/components/media/item-menu';
import { Anchor } from '@/components/anchor';
import { useVersionPicker } from '@/features/versions/version-picker';
import { useNear } from '@/hooks/use-in-view';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { JellyfinClient } from '@/lib/jellyfin/client';
import {
  DECK_EASE,
  DECK_FLY_MS,
  DECK_TAP_SLOP,
  deckCancelCommit,
  deckCommit,
  deckDragTransform,
  deckExitTransform,
  deckHiddenTransform,
  deckNextRiseTransform,
  deckPaintAllowed,
  deckPeekTransform,
  deckPrevRiseTransform,
  deckRestTransform,
  deckRiseProgress,
  deckVelocity,
} from './deck';
import {
  assignGenreArt,
  catalogSupportsGenre,
  deckQuery,
  interleaveDeck,
  isCatalogGenre,
  uniqueItems,
  matchesChip,
  nextDeckIndex,
  orderGenreNames,
  type PhoneChip,
} from './phone-filter';
import {
  hideDedupedRow,
  keepRowItems,
  pickGenreSource,
  pickMovieRows,
  pickSeriesRecentRow,
  pickSeriesRow,
  plainCatalogName,
  type MovieRowId,
  type SeriesRowId,
} from './phone-rows';

const ROW_LIMIT = 16;
const GENRE_ART_LIMIT = 80;
const GENRE_ART_PAGES = 4;
const DEDUPE_PAGES = 3;

type Chip = PhoneChip;

function metaLine(item: BaseItemDto) {
  const genre = (item.Genres ?? [])[0];
  return [
    item.ProductionYear,
    genre === 'Science Fiction' ? t`Sci-Fi` : genre,
    duration(ticksToMs(item.RunTimeTicks)),
  ]
    .filter(Boolean)
    .join('  •  ');
}

function usePlayItem() {
  const picker = useVersionPicker();
  const fetchNextUp = useFetchNextUp();
  return (item: BaseItemDto) =>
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
}

function DeckCard({
  item,
  client,
  front,
}: {
  item: BaseItemDto;
  client: JellyfinClient;
  front?: boolean;
}) {
  const play = usePlayItem();
  const poster = posterUrl(client, item, { maxWidth: 400 });
  const fade =
    'linear-gradient(to top, rgba(0,0,0,0.96), rgba(0,0,0,0.72) 42%, rgba(0,0,0,0.28) 70%, transparent)';
  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-[1.45rem] bg-zinc-900 shadow-[0_8px_18px_rgba(0,0,0,0.38)]"
      style={
        poster
          ? {
              backgroundImage: front
                ? `${fade}, url(${JSON.stringify(poster)})`
                : `url(${JSON.stringify(poster)})`,
              backgroundSize: front ? '100% 58%, cover' : 'cover',
              backgroundPosition: front ? 'center bottom, center' : 'center',
              backgroundRepeat: 'no-repeat',
            }
          : undefined
      }
    >
      {front && (
        <>
          <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3.5">
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold text-white">
                <bdi>{itemTitle(item)}</bdi>
              </p>
              <p className="mt-0.5 truncate text-xs text-white/75">
                {metaLine(item)}
              </p>
            </div>
            <button
              type="button"
              data-ui="discover-hero-action"
              data-name="play"
              className="inline-flex h-11 min-w-11 shrink-0 items-center gap-1 rounded-full border border-white/25 bg-white/25 px-3.5 text-xs font-bold text-white"
              onClick={(e) => {
                e.stopPropagation();
                play(item);
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <IoPlay className="size-3.5" />
              <Trans>Play</Trans>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function DeckActions({ item }: { item: BaseItemDto }) {
  const setFavorite = useSetFavorite();
  const favorite = !!item.UserData?.IsFavorite;
  return (
    <div className="mt-3 flex items-center justify-center gap-2">
      {offersFavourite(item.Type, favorite) && (
        <button
          type="button"
          data-ui="discover-hero-action"
          data-name="watchlist"
          className="inline-flex h-11 min-w-11 items-center rounded-full border border-white/20 bg-white/16 px-4 text-sm font-semibold text-white/90"
          onClick={() =>
            item.Id &&
            setFavorite.mutate({ itemId: item.Id, favorite: !favorite })
          }
        >
          {favorite ? (
            <Trans>✓ In Watchlist</Trans>
          ) : (
            <Trans>+ Watchlist</Trans>
          )}
        </button>
      )}
      <button
        type="button"
        data-ui="discover-hero-action"
        data-name="details"
        aria-label={t`Details`}
        className="inline-flex size-11 items-center justify-center rounded-full border border-white/20 bg-white/16 text-white"
        onClick={() => navigate(itemPath(item))}
      >
        <BiInfoCircle className="size-5" />
      </button>
    </div>
  );
}

function useReducedMotion() {
  const [still, setStill] = React.useState(
    () =>
      typeof matchMedia === 'function' &&
      matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  React.useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setStill(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return still;
}

function CardDeck({
  items,
  loading,
  resetKey,
  onFront,
}: {
  items: BaseItemDto[];
  loading?: boolean;
  resetKey: string;
  onFront(item: BaseItemDto | undefined): void;
}) {
  const { client } = useSession();
  const deck = items.slice(0, 10);
  const deckKey = `${resetKey}:${deck.map((item) => item.Id).join('|')}`;
  const [index, setIndex] = React.useState(0);
  const [fly, setFly] = React.useState<0 | -1 | 1>(0);
  const [fade, setFade] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const start = React.useRef<{ x: number; y: number; t: number } | null>(null);
  const samples = React.useRef<{ x: number; t: number }[]>([]);
  const drag = React.useRef(0);
  const dragY = React.useRef(0);
  const dragSign = React.useRef(0);
  const moved = React.useRef(false);
  const ignoreTap = React.useRef(false);
  const frame = React.useRef(0);
  const paintGen = React.useRef(0);
  const flyTimer = React.useRef(0);
  const flyRef = React.useRef<0 | -1 | 1>(0);
  const indexRef = React.useRef(0);
  const still = useReducedMotion();
  const front = deck[index] ?? deck[0];
  indexRef.current = index;
  const ease = `transform ${DECK_FLY_MS}ms ${DECK_EASE}, opacity ${DECK_FLY_MS}ms ${DECK_EASE}`;

  const cardEl = (role: string) =>
    rootRef.current?.querySelector<HTMLElement>(`[data-deck-role="${role}"]`) ??
    null;

  const roleOf = (itemIndex: number) => {
    const len = deck.length;
    if (!len) return null;
    const delta = (itemIndex - indexRef.current + len) % len;
    if (delta === 0) return 'front';
    if (delta === 1) return 'next';
    if (len > 2 && delta === 2) return 'after';
    if (len > 2 && delta === len - 1) return 'prev';
    return null;
  };

  React.useEffect(() => onFront(front), [front, onFront]);
  React.useEffect(() => {
    setIndex(0);
    indexRef.current = 0;
    flyRef.current = 0;
    setFly(0);
    setFade(false);
    drag.current = 0;
    start.current = null;
    paintGen.current += 1;
    cancelAnimationFrame(frame.current);
    window.clearTimeout(flyTimer.current);
  }, [deckKey]);
  React.useEffect(() => {
    if (!deck.length) return;
    for (const offset of [1, -1, 2]) {
      const item = deck[(index + offset + deck.length) % deck.length];
      const src = item ? posterUrl(client, item, { maxWidth: 400 }) : null;
      if (!src) continue;
      const image = new Image();
      image.src = src;
    }
  }, [client, deckKey, index]);

  const cheap = androidPhone();
  const wash = front
    ? (backdropUrl(client, front, { maxWidth: 480 }) ??
      posterUrl(client, front, { maxWidth: 320 }))
    : null;
  const [washA, setWashA] = React.useState(wash);
  const [washB, setWashB] = React.useState<string | null>(null);
  const [washFront, setWashFront] = React.useState<'a' | 'b'>('a');
  React.useEffect(() => {
    if (!wash) return;
    const current = washFront === 'a' ? washA : washB;
    if (wash === current) return;
    if (washFront === 'a') {
      setWashB(wash);
      setWashFront('b');
    } else {
      setWashA(wash);
      setWashFront('a');
    }
  }, [wash, washA, washB, washFront]);

  const stopPaint = () => {
    paintGen.current += 1;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  };

  const pose = (
    el: HTMLElement | null,
    transform: string,
    zIndex: string,
    opacity: string,
    animate: boolean
  ) => {
    if (!el) return;
    el.style.transition = animate ? ease : 'none';
    el.style.transform = transform;
    el.style.zIndex = zIndex;
    el.style.opacity = opacity;
  };

  const restDeck = (animate = false) => {
    pose(cardEl('front'), deckRestTransform(), '5', '1', animate);
    pose(cardEl('next'), deckPeekTransform(1), '3', '0.92', animate);
    pose(cardEl('after'), deckPeekTransform(2), '2', '0.78', animate);
    pose(cardEl('prev'), deckHiddenTransform(), '1', '1', animate);
  };

  React.useLayoutEffect(() => {
    if (flyRef.current) return;
    restDeck(false);
  }, [index, fly, deckKey]);

  const paint = (dx: number, animate = false) => {
    if (!deckPaintAllowed(!!flyRef.current, !!start.current) && !animate)
      return;
    if (flyRef.current) return;
    if (!dx && animate) {
      restDeck(true);
      return;
    }
    const frontEl = cardEl('front');
    if (!frontEl || still) return;
    const sign = dx < 0 ? -1 : dx > 0 ? 1 : 0;
    if (dragSign.current && sign && sign !== dragSign.current) {
      pose(cardEl('next'), deckPeekTransform(1), '3', '0.92', false);
      pose(
        cardEl('prev') ?? (deck.length === 2 ? cardEl('next') : null),
        deck.length === 2 ? deckPeekTransform(1) : deckHiddenTransform(),
        deck.length === 2 ? '3' : '1',
        deck.length === 2 ? '0.92' : '1',
        false
      );
    }
    if (sign) dragSign.current = sign;
    pose(
      frontEl,
      dx ? deckDragTransform(dx) : deckRestTransform(),
      '5',
      '1',
      animate
    );
    const width = frontEl.clientWidth || 300;
    const progress = deckRiseProgress(dx, width);
    if (dx < 0) {
      pose(
        cardEl('next'),
        deckNextRiseTransform(progress),
        '4',
        String(0.92 + 0.08 * progress),
        animate
      );
    } else if (dx > 0) {
      const incoming = cardEl('prev') ?? cardEl('next');
      pose(
        incoming,
        deck.length === 2
          ? deckNextRiseTransform(progress)
          : deckPrevRiseTransform(progress),
        '4',
        '1',
        animate
      );
    }
  };

  const finishFly = (dir: -1 | 1) => {
    window.clearTimeout(flyTimer.current);
    stopPaint();
    const next = nextDeckIndex(indexRef.current, dir, deck.length);
    indexRef.current = next;
    flyRef.current = 0;
    drag.current = 0;
    dragSign.current = 0;
    setIndex(next);
    setFly(0);
    setFade(false);
  };

  const settle = (dir: -1 | 1) => {
    if (deck.length < 2) {
      restDeck(true);
      return;
    }
    stopPaint();
    start.current = null;
    if (flyRef.current) finishFly(flyRef.current);
    if (still) {
      setFade(true);
      flyTimer.current = window.setTimeout(() => finishFly(dir), 180);
      return;
    }
    flyRef.current = dir;
    setFly(dir);
    const dx = drag.current || (dir === 1 ? -1 : 1);
    const frontEl = cardEl('front');
    if (frontEl) {
      pose(frontEl, deckDragTransform(drag.current), '5', '1', false);
      void frontEl.offsetWidth;
      pose(frontEl, deckExitTransform(dx), '5', '1', true);
    }
    const incoming =
      dir === 1 ? cardEl('next') : (cardEl('prev') ?? cardEl('next'));
    pose(incoming, deckRestTransform(), '4', '1', true);
    flyTimer.current = window.setTimeout(() => finishFly(dir), DECK_FLY_MS);
  };

  const release = (dx: number, vx: number, width: number) => {
    stopPaint();
    const dir = deck.length < 2 ? 0 : deckCommit(dx, vx, width);
    if (dir) settle(dir);
    else {
      drag.current = 0;
      dragSign.current = 0;
      paint(0, true);
      if (!moved.current && !ignoreTap.current && front)
        navigate(itemPath(front));
    }
  };

  return (
    <section className="relative overflow-x-hidden overflow-y-visible px-4 pb-3 pt-[max(1.1rem,calc(env(safe-area-inset-top)+0.7rem))]">
      {washA && (
        <img
          src={washA}
          alt=""
          className={
            cheap
              ? 'absolute inset-0 h-full w-full scale-110 object-cover transition-opacity duration-500'
              : 'absolute inset-0 h-full w-full scale-110 object-cover blur-xl transition-opacity duration-500'
          }
          style={{ opacity: washFront === 'a' ? (cheap ? 0.35 : 0.7) : 0 }}
        />
      )}
      {washB && (
        <img
          src={washB}
          alt=""
          className={
            cheap
              ? 'absolute inset-0 h-full w-full scale-110 object-cover transition-opacity duration-500'
              : 'absolute inset-0 h-full w-full scale-110 object-cover blur-xl transition-opacity duration-500'
          }
          style={{ opacity: washFront === 'b' ? (cheap ? 0.35 : 0.7) : 0 }}
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(31,31,31,0.2),#1f1f1f_94%)]" />
      <div
        ref={rootRef}
        data-ui="discover-deck"
        className="relative mx-auto aspect-[2/3] w-[min(80%,20rem)] max-w-full touch-pan-y"
        onPointerDown={(e) => {
          ignoreTap.current = !!flyRef.current;
          if (flyRef.current) finishFly(flyRef.current);
          stopPaint();
          start.current = { x: e.clientX, y: e.clientY, t: e.timeStamp };
          samples.current = [{ x: e.clientX, t: e.timeStamp }];
          moved.current = false;
          drag.current = 0;
          dragY.current = 0;
          dragSign.current = 0;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!start.current || flyRef.current) return;
          const dx = e.clientX - start.current.x;
          const dy = e.clientY - start.current.y;
          if (Math.abs(dx) > DECK_TAP_SLOP || Math.abs(dy) > DECK_TAP_SLOP) {
            moved.current = true;
          }
          drag.current = dx;
          dragY.current = dy;
          samples.current.push({ x: e.clientX, t: e.timeStamp });
          if (samples.current.length > 8) samples.current.shift();
          if (still) return;
          const gen = paintGen.current;
          cancelAnimationFrame(frame.current);
          frame.current = requestAnimationFrame(() => {
            if (gen !== paintGen.current) return;
            paint(dx);
          });
        }}
        onPointerUp={(e) => {
          if (!start.current) return;
          const dx = e.clientX - start.current.x;
          const vx = deckVelocity(samples.current, e.clientX, e.timeStamp);
          const width = (e.currentTarget as HTMLElement).clientWidth;
          start.current = null;
          samples.current = [];
          release(dx, vx, width);
        }}
        onPointerCancel={() => {
          const dx = drag.current;
          const dy = dragY.current;
          start.current = null;
          samples.current = [];
          stopPaint();
          const dir =
            deck.length < 2
              ? 0
              : deckCancelCommit(dx, dy, rootRef.current?.clientWidth ?? 300);
          if (dir) settle(dir);
          else {
            drag.current = 0;
            dragY.current = 0;
            dragSign.current = 0;
            paint(0, true);
          }
        }}
      >
        {deck.map((item, itemIndex) => {
          const role = roleOf(itemIndex);
          if (!role || !item.Id) return null;
          const depth =
            role === 'front'
              ? 0
              : role === 'next'
                ? 1
                : role === 'after'
                  ? 2
                  : undefined;
          return (
            <div
              key={item.Id}
              data-deck-role={role}
              data-deck-depth={depth}
              className="absolute inset-0"
              style={{
                zIndex:
                  role === 'front'
                    ? 5
                    : role === 'next'
                      ? 3
                      : role === 'after'
                        ? 2
                        : 1,
                opacity:
                  still && role === 'front' && (fade || fly)
                    ? 0.25
                    : role === 'next'
                      ? 0.92
                      : role === 'after'
                        ? 0.78
                        : 1,
                transition: `transform ${DECK_FLY_MS}ms ${DECK_EASE}, opacity ${DECK_FLY_MS}ms ${DECK_EASE}`,
              }}
            >
              <DeckCard item={item} client={client} front={role === 'front'} />
            </div>
          );
        })}
        {(loading || !front) && (
          <Skeleton className="absolute inset-0 rounded-[1.45rem]" />
        )}
      </div>
      {front && <DeckActions item={front} />}
      {!loading && !front && (
        <p className="relative z-[1] mt-3 text-center text-sm text-white/65">
          <Trans>Nothing here.</Trans>
        </p>
      )}
      {deck.length > 0 && (
        <p
          data-ui="discover-deck-count"
          className="relative z-[1] mt-2 text-center text-xs font-medium text-white/70"
        >
          {index + 1} / {deck.length}
        </p>
      )}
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
  const row = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    row.current
      ?.querySelector<HTMLElement>('[data-selected]')
      ?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [value]);
  return (
    <div
      data-ui="discover-sticky"
      className={
        androidPhone()
          ? 'sticky top-0 z-10 bg-[#1f1f1f] px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]'
          : 'sticky top-0 z-10 bg-[#1f1f1f]/92 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur-md'
      }
    >
      <div
        ref={row}
        data-ui="discover-chips"
        className="-mx-1.5 flex gap-2 overflow-x-auto px-1.5 py-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
    <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 scroll-px-4 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
            {[
              item.ProductionYear,
              item.Type === 'Series' ? t`Series` : t`Movie`,
            ]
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

function genreWash(name: string) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return `linear-gradient(135deg, hsl(${hue} 42% 28%), hsl(${(hue + 40) % 360} 38% 14%))`;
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
      data-ui="discover-genre-tile"
      data-genre={name}
      onClick={onPick}
      className="relative h-24 w-40 shrink-0 snap-start overflow-hidden rounded-2xl text-left"
      style={{ background: genreWash(name) }}
    >
      {art && (
        <img
          src={art}
          alt=""
          loading="lazy"
          decoding="async"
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

interface RowFallback {
  parentId: string;
  view?: BaseItemDto;
  title: React.ReactNode;
  types: string;
  seeAll: string;
}

function genresSettled(query: { isSuccess: boolean; isError: boolean }) {
  return query.isSuccess || query.isError;
}

function offersGenre(
  query: {
    isSuccess: boolean;
    isError: boolean;
    data?: { Items?: Array<{ Name?: string | null }> | null };
  },
  genre?: string
) {
  if (!genre) return true;
  if (query.isError) return true;
  if (!query.isSuccess) return false;
  return catalogSupportsGenre(
    (query.data?.Items ?? []).map((entry) => entry.Name),
    genre
  );
}

function CatalogRow({
  title,
  parentId,
  view,
  types,
  genre,
  seeAll,
  chip,
  first,
  large,
  excludeId,
  row,
  hideIds,
  fallback,
  seriesFallback,
  onItems,
}: {
  title: React.ReactNode;
  parentId: string;
  view?: BaseItemDto;
  types?: string;
  genre?: string;
  seeAll: string;
  chip: Chip;
  first?: boolean;
  large?: boolean;
  excludeId?: string;
  row?: MovieRowId | SeriesRowId;
  hideIds?: string[];
  fallback?: RowFallback;
  seriesFallback?: RowFallback;
  onItems?(ids: string[]): void;
}) {
  const { client, user } = useSession();
  const kids = isKidsUser(user);
  const [ref, near] = useNear<HTMLElement>('500px', !!first);
  const primaryGenres = useGenres(parentId);
  const fallbackGenres = useGenres(fallback?.parentId ?? '');
  const seriesGenres = useGenres(seriesFallback?.parentId ?? '');
  const primaryOk = offersGenre(primaryGenres, genre);
  const fallbackOk = !!fallback && offersGenre(fallbackGenres, genre);
  const seriesOk = !!seriesFallback && offersGenre(seriesGenres, genre);
  const pendingChoice =
    !!genre &&
    (!genresSettled(primaryGenres) ||
      (!primaryOk && !!fallback && !genresSettled(fallbackGenres)) ||
      (!primaryOk &&
        !fallbackOk &&
        !!seriesFallback &&
        !genresSettled(seriesGenres)));
  const active = pendingChoice
    ? undefined
    : !genre || primaryOk
      ? {
          parentId,
          view,
          title,
          types,
          seeAll,
          genres: primaryGenres,
        }
      : fallbackOk
        ? { ...fallback, genres: fallbackGenres }
        : seriesOk
          ? { ...seriesFallback, genres: seriesGenres }
          : undefined;
  const required = needsGenre(active?.view);
  const opening =
    defaultGenre(active?.genres.data?.Items, required)?.Name ?? undefined;
  const requestGenre = genre ?? (required ? opening : undefined);
  const genreReady =
    !!active &&
    genresSettled(active.genres) &&
    (!required || !!requestGenre || !!genre || active.genres.isError);
  const pages = useItemPages(active?.parentId ?? '', {
    types: active?.types ?? types,
    genre: requestGenre,
    recursive: true,
    pageSize: ROW_LIMIT,
    enabled: near && !!active?.parentId && genreReady,
  });
  const hidden = new Set(hideIds ?? []);
  const loaded = keepRowItems(
    row ?? 'series',
    uniqueItems(pages.data?.pages.flatMap((p) => p.Items ?? []) ?? []).filter(
      (item) => matchesChip(item, chip) && item.Id !== excludeId
    )
  );
  const items = loaded.filter((item) => !hidden.has(item.Id ?? ''));
  const removed = items.length < loaded.length;
  const pageCount = pages.data?.pages.length ?? 0;
  const pageKey = `${active?.parentId ?? ''}:${requestGenre ?? ''}`;
  const triedPages = React.useRef({ key: pageKey, pages: new Set<number>() });
  if (triedPages.current.key !== pageKey)
    triedPages.current = { key: pageKey, pages: new Set() };
  const needsMore =
    ((removed && items.length < 3) || (kids && items.length < ROW_LIMIT)) &&
    !!pages.hasNextPage &&
    pageCount < (kids ? 12 : DEDUPE_PAGES) &&
    !pages.isFetchNextPageError &&
    !triedPages.current.pages.has(pageCount);
  React.useEffect(() => {
    if (
      !needsMore ||
      pages.isFetchingNextPage ||
      triedPages.current.pages.has(pageCount)
    )
      return;
    triedPages.current.pages.add(pageCount);
    void pages.fetchNextPage();
  }, [needsMore, pageCount, pages.isFetchingNextPage, pages.fetchNextPage]);
  const hideRow =
    (!pendingChoice && !!genre && !active) ||
    (near &&
      genreReady &&
      !pages.isLoading &&
      !pages.isFetchingNextPage &&
      !needsMore &&
      hideDedupedRow(items.length, removed));
  const itemKey = `${hideRow ? '' : items.map((item) => item.Id).join('|')}`;
  React.useEffect(() => {
    onItems?.(
      hideRow
        ? []
        : items.map((item) => item.Id).filter((id): id is string => !!id)
    );
    // itemKey is the loaded identity; onItems is a stable setter from the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey]);
  if (hideRow) return null;
  return (
    <section ref={ref} className="pt-5">
      <RowHead
        title={active?.title ?? title}
        seeAll={active?.seeAll ?? seeAll}
      />
      {!near ||
      pendingChoice ||
      !genreReady ||
      pages.isLoading ||
      pages.isFetchingNextPage ||
      needsMore ? (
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
  const allViews = views.data?.Items ?? [];
  const movieRows = pickMovieRows(allViews);
  const seriesRow = pickSeriesRow(allViews);
  const seriesRecentRow = pickSeriesRecentRow(allViews);
  const movieGenreView = pickGenreSource(allViews, 'movies');
  const seriesGenreView = pickGenreSource(allViews, 'tvshows');
  const movies = moviesId ?? movieGenreView?.Id;
  const shows = showsId ?? seriesGenreView?.Id ?? seriesRow?.viewId;
  const movieView = allViews.find((view) => view.Id === movies);
  const showView = allViews.find((view) => view.Id === shows);
  const viewById = React.useMemo(() => {
    const map = new Map<string, BaseItemDto>();
    for (const view of allViews) if (view.Id) map.set(view.Id, view);
    return map;
  }, [allViews]);
  const [rowIds, setRowIds] = React.useState<Record<string, string[]>>({});
  const noteRow = React.useCallback((key: string, ids: string[]) => {
    setRowIds((prev) =>
      prev[key]?.join('|') === ids.join('|') ? prev : { ...prev, [key]: ids }
    );
  }, []);
  const movieGenres = useGenres(movies ?? '');
  const showGenres = useGenres(shows ?? '');
  const [chipId, setChipId] = React.useState('all');
  const rowKey = (id: string) => `${chipId}:${id}`;
  const idsFor = (id: string) => rowIds[rowKey(id)] ?? [];
  const genreNames = React.useMemo(() => {
    const fromServer = [
      ...(movieGenres.data?.Items ?? []),
      ...(showGenres.data?.Items ?? []),
    ]
      .map((g) => g.Name)
      .filter((name): name is string => !!name && isCatalogGenre(name));
    return orderGenreNames(fromServer);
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
  const query = deckQuery(chip);
  const movieOpening =
    defaultGenre(movieGenres.data?.Items, needsGenre(movieView))?.Name ??
    undefined;
  const showOpening =
    defaultGenre(showGenres.data?.Items, needsGenre(showView))?.Name ??
    undefined;
  const movieGenreSettled = !movies || genresSettled(movieGenres);
  const showGenreSettled = !shows || genresSettled(showGenres);
  const movieSupportsGenre = offersGenre(movieGenres, query.genre);
  const showsSupportGenre = offersGenre(showGenres, query.genre);
  const movieDeckGenre =
    query.genre ?? (needsGenre(movieView) ? movieOpening : undefined);
  const showDeckGenre =
    query.genre ?? (needsGenre(showView) ? showOpening : undefined);
  const movieDeckEnabled =
    query.parent === 'movies' &&
    !!movies &&
    movieGenreSettled &&
    movieSupportsGenre &&
    (!needsGenre(movieView) || !!movieDeckGenre || movieGenres.isError);
  const seriesDeckEnabled =
    !!shows &&
    showGenreSettled &&
    (query.parent === 'series' || !!query.genre) &&
    showsSupportGenre &&
    (!needsGenre(showView) || !!showDeckGenre || showGenres.isError);
  const deckPages = useItemPages(movies ?? '', {
    types: 'Movie',
    genre: movieDeckGenre,
    recursive: true,
    pageSize: 10,
    enabled: movieDeckEnabled,
  });
  const deckShows = useItemPages(shows ?? '', {
    types: 'Series',
    genre: showDeckGenre,
    recursive: true,
    pageSize: 10,
    enabled: seriesDeckEnabled,
  });
  const deckPending =
    views.isLoading ||
    (query.parent === 'movies' && !!movies && movieGenres.isLoading) ||
    ((query.parent === 'series' || !!query.genre) &&
      !!shows &&
      showGenres.isLoading) ||
    (movieDeckEnabled && deckPages.isLoading) ||
    (seriesDeckEnabled && deckShows.isLoading);
  const featuredItems = interleaveDeck(
    movieDeckEnabled
      ? uniqueItems(
          deckPages.data?.pages.flatMap((page) => page.Items ?? []) ?? []
        )
      : [],
    seriesDeckEnabled
      ? uniqueItems(
          deckShows.data?.pages.flatMap((page) => page.Items ?? []) ?? []
        )
      : [],
    chip
  );
  const [genreRef, genresNear] = useNear<HTMLElement>('400px');
  const genreMovies = useItemPages(movies ?? '', {
    types: 'Movie',
    genre: needsGenre(movieView) ? movieOpening : undefined,
    recursive: true,
    pageSize: GENRE_ART_LIMIT,
    enabled:
      genresNear &&
      !!movies &&
      movieGenres.isSuccess &&
      (!needsGenre(movieView) || !!movieOpening),
  });
  const genreShows = useItemPages(shows ?? '', {
    types: 'Series',
    genre: needsGenre(showView) ? showOpening : undefined,
    recursive: true,
    pageSize: GENRE_ART_LIMIT,
    enabled:
      genresNear &&
      !!shows &&
      showGenres.isSuccess &&
      (!needsGenre(showView) || !!showOpening),
  });
  const genreArt = React.useMemo(() => {
    const pool = uniqueItems([
      ...(genreMovies.data?.pages.flatMap((page) => page.Items ?? []) ?? []),
      ...(genreShows.data?.pages.flatMap((page) => page.Items ?? []) ?? []),
    ]);
    return assignGenreArt(genreNames, pool);
  }, [genreMovies.data, genreShows.data, genreNames]);
  const movieArtPages = genreMovies.data?.pages.length ?? 0;
  const showArtPages = genreShows.data?.pages.length ?? 0;
  const triedMovieArt = React.useRef({
    key: movies ?? '',
    pages: new Set<number>(),
  });
  const triedShowArt = React.useRef({
    key: shows ?? '',
    pages: new Set<number>(),
  });
  if (triedMovieArt.current.key !== (movies ?? ''))
    triedMovieArt.current = { key: movies ?? '', pages: new Set() };
  if (triedShowArt.current.key !== (shows ?? ''))
    triedShowArt.current = { key: shows ?? '', pages: new Set() };
  React.useEffect(() => {
    if (!genresNear) return;
    if (genreNames.every((name) => genreArt[name])) return;
    const movieCount =
      genreMovies.data?.pages.reduce(
        (n, page) => n + (page.Items?.length ?? 0),
        0
      ) ?? 0;
    const showCount =
      genreShows.data?.pages.reduce(
        (n, page) => n + (page.Items?.length ?? 0),
        0
      ) ?? 0;
    if (
      genreMovies.hasNextPage &&
      !genreMovies.isFetchingNextPage &&
      !genreMovies.isFetchNextPageError &&
      movieCount < GENRE_ART_LIMIT &&
      movieArtPages < GENRE_ART_PAGES &&
      !triedMovieArt.current.pages.has(movieArtPages)
    ) {
      triedMovieArt.current.pages.add(movieArtPages);
      void genreMovies.fetchNextPage();
    }
    if (
      genreShows.hasNextPage &&
      !genreShows.isFetchingNextPage &&
      !genreShows.isFetchNextPageError &&
      showCount < GENRE_ART_LIMIT &&
      showArtPages < GENRE_ART_PAGES &&
      !triedShowArt.current.pages.has(showArtPages)
    ) {
      triedShowArt.current.pages.add(showArtPages);
      void genreShows.fetchNextPage();
    }
  }, [
    genresNear,
    genreNames,
    genreArt,
    movieArtPages,
    showArtPages,
    genreMovies.hasNextPage,
    genreMovies.isFetchingNextPage,
    genreMovies.isFetchNextPageError,
    genreMovies.data,
    genreMovies.fetchNextPage,
    genreShows.hasNextPage,
    genreShows.isFetchingNextPage,
    genreShows.isFetchNextPageError,
    genreShows.data,
    genreShows.fetchNextPage,
  ]);

  return (
    <div
      data-ui="discover-stage"
      data-layout="phone"
      data-discover-skin={skin}
      className="relative -mb-[var(--nav-bar)] min-h-[100dvh] overflow-x-hidden bg-[var(--background,#1f1f1f)] pb-[calc(var(--nav-bar)+1rem)]"
    >
      <CardDeck
        items={featuredItems}
        loading={deckPending}
        resetKey={chip.id}
        onFront={() => undefined}
      />
      <ChipBar chips={chips} value={chip.id} onChange={setChipId} />
      {chip.id !== 'series' &&
        movieRows
          .filter((row) => row.id === 'trending' || row.id === 'recent')
          .map((row) => {
            const earlier = movieRows
              .filter(
                (other) =>
                  other.id !== row.id &&
                  ['trending', 'recent', 'top', 'upcoming'].indexOf(other.id) <
                    ['trending', 'recent', 'top', 'upcoming'].indexOf(row.id)
              )
              .flatMap((other) => idsFor(other.id));
            const deckIds = featuredItems
              .map((item) => item.Id)
              .filter((id): id is string => !!id);
            return (
              <CatalogRow
                key={`${chip.id}:${row.id}`}
                title={
                  row.catalogName ??
                  (row.id === 'trending'
                    ? t`Trending Now`
                    : t`New Release Movies`)
                }
                parentId={row.viewId}
                view={viewById.get(row.viewId)}
                types="Movie"
                genre={genre}
                seeAll={to.discover(row.viewId, { grid: '1', genre })}
                chip={chip}
                first
                large={row.id === 'trending'}
                excludeId={
                  row.id === 'trending' ? featuredItems[0]?.Id : undefined
                }
                hideIds={
                  row.id === 'trending' && genre
                    ? [...earlier, ...deckIds]
                    : earlier
                }
                fallback={
                  row.id === 'trending' && movies && movies !== row.viewId
                    ? {
                        parentId: movies,
                        view: movieView,
                        title:
                          plainCatalogName(movieView?.Name) ??
                          movieView?.Name ??
                          '',
                        types: 'Movie',
                        seeAll: to.discover(movies, { grid: '1', genre }),
                      }
                    : undefined
                }
                seriesFallback={
                  row.id === 'trending' && shows
                    ? {
                        parentId: shows,
                        view: showView,
                        title:
                          plainCatalogName(showView?.Name) ??
                          showView?.Name ??
                          '',
                        types: 'Series',
                        seeAll: to.discover(shows, {
                          grid: '1',
                          kind: 'Series',
                          genre,
                        }),
                      }
                    : undefined
                }
                row={row.id}
                onItems={(ids) => noteRow(rowKey(row.id), ids)}
              />
            );
          })}
      {seriesRecentRow &&
        seriesRecentRow.viewId !== seriesRow?.viewId &&
        chip.id !== 'movies' && (
          <CatalogRow
            key={`${chip.id}:series-recent`}
            title={seriesRecentRow.catalogName ?? t`New Release Series`}
            parentId={seriesRecentRow.viewId}
            view={viewById.get(seriesRecentRow.viewId)}
            types="Series"
            genre={genre}
            seeAll={to.discover(seriesRecentRow.viewId, {
              grid: '1',
              kind: 'Series',
              genre,
            })}
            chip={chip}
            row="series-recent"
            onItems={(ids) => noteRow(rowKey('series-recent'), ids)}
          />
        )}
      <RecommendationRows chip={chip} />
      <section ref={genreRef} className="pt-5">
        <RowHead title={t`Genres`} />
        <SnapRow>
          {genreNames.map((name) => (
            <GenreTile
              key={name}
              name={name === 'Science Fiction' ? t`Sci-Fi` : name}
              item={genresNear ? genreArt[name] : undefined}
              client={client}
              onPick={() => setChipId(`genre:${name}`)}
            />
          ))}
        </SnapRow>
      </section>
      {chip.id !== 'series' &&
        movieRows
          .filter((row) => row.id === 'top')
          .map((row) => {
            const earlier = movieRows
              .filter(
                (other) => other.id === 'trending' || other.id === 'recent'
              )
              .flatMap((other) => idsFor(other.id));
            return (
              <CatalogRow
                key={`${chip.id}:${row.id}`}
                title={row.catalogName ?? t`Top Rated`}
                parentId={row.viewId}
                view={viewById.get(row.viewId)}
                types="Movie"
                genre={genre}
                seeAll={to.discover(row.viewId, { grid: '1', genre })}
                chip={chip}
                hideIds={earlier}
                row={row.id}
                onItems={(ids) => noteRow(rowKey(row.id), ids)}
              />
            );
          })}
      {seriesRow && chip.id !== 'movies' && (
        <CatalogRow
          key={`${chip.id}:series`}
          title={seriesRow.catalogName ?? t`Popular Series`}
          parentId={seriesRow.viewId}
          view={viewById.get(seriesRow.viewId)}
          types="Series"
          genre={genre}
          seeAll={to.discover(seriesRow.viewId, {
            grid: '1',
            kind: 'Series',
            genre,
          })}
          chip={chip}
          hideIds={[...idsFor('trending'), ...idsFor('series-recent')]}
          row="series"
          onItems={(ids) => noteRow(rowKey('series'), ids)}
        />
      )}
      {chip.id !== 'series' &&
        movieRows
          .filter((row) => row.id === 'upcoming')
          .map((row) => {
            const earlier = movieRows
              .filter((other) => other.id !== 'upcoming')
              .flatMap((other) => idsFor(other.id));
            return (
              <CatalogRow
                key={`${chip.id}:${row.id}`}
                title={row.catalogName ?? t`Coming Soon`}
                parentId={row.viewId}
                view={viewById.get(row.viewId)}
                types="Movie"
                genre={genre}
                seeAll={to.discover(row.viewId, { grid: '1', genre })}
                chip={chip}
                hideIds={earlier}
                row={row.id}
                onItems={(ids) => noteRow(rowKey(row.id), ids)}
              />
            );
          })}
      <CollectionCatalogRows views={allViews} />
    </div>
  );
}

/** Collection catalogs skipped by the movie and series rows, each with its own list. */
function CollectionCatalogRows({ views }: { views: BaseItemDto[] }) {
  const rows = views.filter(isCollectionCatalog);
  if (!rows.length) return null;
  return (
    <div data-ui="discover-collection-rows" className="space-y-8 pt-6">
      {rows.map((view, i) => (
        <CollectionCatalogRow key={view.Id} view={view} first={i === 0} />
      ))}
    </div>
  );
}

function CollectionCatalogRow({
  view,
  first,
}: {
  view: BaseItemDto;
  first: boolean;
}) {
  const required = needsGenre(view);
  const genres = useGenres(required ? (view.Id ?? '') : '');
  const opening = defaultGenre(genres.data?.Items, required)?.Name;
  const title = displayCatalogName(view.Name);
  const label = libraryLabel(view);
  const link = catalogBrowsePath(view, { phone: true });
  // A genre-required library lists nothing until a genre is sent. Wait for the
  // opening genre so the row, and its Collections link, stay on screen.
  if (required && !genres.isSuccess && !genres.isError) {
    return (
      <MediaRow
        id={`discover-view:${view.Id}`}
        title={title}
        shape="poster"
        loading
      />
    );
  }
  return (
    <ItemsRow
      id={`discover-view:${view.Id}`}
      parentId={view.Id!}
      query={{
        types: libraryTypes(view),
        recursive: true,
        ...(opening && { genre: opening }),
      }}
      title={title}
      label={label}
      link={link}
      first={first}
    />
  );
}
