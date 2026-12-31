import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { BiChevronLeft, BiChevronRight, BiInfoCircle } from 'react-icons/bi';
import { IoPlay } from 'react-icons/io5';
import { cn } from '@aiostreams/ui/core/styling';
import { useSession } from '@/lib/jellyfin/session';
import { useFetchNextUp } from '@/lib/jellyfin/queries';
import { offersFavourite, useSetFavorite } from '@/lib/jellyfin/watch-state';
import {
  backdropUrl,
  cardImages,
  cardShape,
  posterUrl,
} from '@/lib/artwork/urls';
import { itemTitle, ticksToMs } from '@/lib/format';
import { itemPath, navigate } from '@/lib/paths';
import { tvLayout } from '@/lib/device';
import { useVersionPicker } from '@/features/versions/version-picker';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import {
  DECK_EASE,
  DECK_FLY_MS,
  deckExitTransform,
  deckHiddenTransform,
  deckPeekTransform,
  deckRestTransform,
} from './deck';
import { nextDeckIndex } from './phone-filter';
import type { DeckControl } from './nav';

export function deckPlayable(item: BaseItemDto): boolean {
  return (
    item.Type === 'Series' ||
    ((item.Type === 'Movie' || item.Type === 'Episode') &&
      item.LocationType !== 'Virtual')
  );
}

function deckMeta(item: BaseItemDto) {
  const genre = (item.Genres ?? [])[0];
  return [item.ProductionYear, genre].filter(Boolean).join('  •  ');
}

export function TvDeck({
  items,
  frontId,
  onFront,
  onLeaveToGrid,
  controlRef,
}: {
  items: BaseItemDto[];
  frontId?: string;
  onFront(item: BaseItemDto | undefined): void;
  onLeaveToGrid(): void;
  controlRef: React.MutableRefObject<DeckControl | null>;
}) {
  const { client } = useSession();
  const deck = items.slice(0, 8);
  const deckKey = deck.map((item) => item.Id).join('|');
  const found = Math.max(
    0,
    deck.findIndex((item) => item.Id === frontId)
  );
  const [index, setIndex] = React.useState(found);
  const [fly, setFly] = React.useState<0 | -1 | 1>(0);
  const indexRef = React.useRef(index);
  const flyRef = React.useRef(fly);
  const flyTimer = React.useRef(0);
  const fromDeck = React.useRef(false);
  const rootRef = React.useRef<HTMLElement>(null);
  indexRef.current = index;
  flyRef.current = fly;
  const front = deck[index] ?? deck[0];

  const clearFly = React.useCallback(() => {
    window.clearTimeout(flyTimer.current);
    flyTimer.current = 0;
    flyRef.current = 0;
    setFly(0);
  }, []);

  React.useEffect(() => () => window.clearTimeout(flyTimer.current), []);

  React.useEffect(() => {
    clearFly();
    const next = Math.max(
      0,
      deck.findIndex((item) => item.Id === frontId)
    );
    indexRef.current = next;
    setIndex(next);
    // Catalog pages replace the stack; the front id is applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckKey, clearFly]);

  React.useEffect(() => {
    if (fromDeck.current) return;
    if (flyRef.current) return;
    if (found === indexRef.current) return;
    indexRef.current = found;
    setIndex(found);
  }, [found]);

  React.useEffect(() => {
    if (!fromDeck.current) return;
    fromDeck.current = false;
    onFront(front);
  }, [front, onFront]);

  const turn = React.useCallback(
    (dir: -1 | 1) => {
      if (flyRef.current) return;
      if (dir === 1 && indexRef.current >= deck.length - 1) {
        onLeaveToGrid();
        return;
      }
      if (deck.length < 2) return;
      if (dir === -1 && indexRef.current === 0) return;
      flyRef.current = dir;
      setFly(dir);
      window.clearTimeout(flyTimer.current);
      flyTimer.current = window.setTimeout(() => {
        const next = nextDeckIndex(indexRef.current, dir, deck.length);
        fromDeck.current = true;
        indexRef.current = next;
        setIndex(next);
        flyRef.current = 0;
        setFly(0);
      }, DECK_FLY_MS);
    },
    [deck.length, onLeaveToGrid]
  );

  const openFront = React.useCallback(() => {
    if (!front) return;
    navigate(itemPath(front));
  }, [front]);

  React.useEffect(() => {
    controlRef.current = { turn, select: openFront };
    return () => {
      if (controlRef.current?.turn === turn) controlRef.current = null;
    };
  }, [controlRef, turn, openFront]);

  const wash = front
    ? (backdropUrl(client, front, { maxWidth: 480 }) ??
      posterUrl(client, front, { maxWidth: 320 }))
    : null;

  return (
    <section
      ref={rootRef}
      data-ui="discover-tv-deck"
      className="relative flex h-full min-h-0 flex-col items-center justify-center overflow-hidden px-3 py-3"
    >
      {wash && (
        <img
          src={wash}
          alt=""
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-xl"
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(9,9,11,0.25),#09090b_92%)]" />
      <div className="relative flex min-h-0 w-full flex-1 items-center justify-center pt-5">
        <button
          type="button"
          data-ui="discover-deck"
          data-focus="own"
          aria-label={front ? itemTitle(front) : t`Discover`}
          className={cn(
            'relative max-h-full max-w-[calc(100%-3.5rem)] rounded-[1.2rem] outline-none',
            front?.Type === 'BoxSet' && cardShape(front) === 'landscape'
              ? 'aspect-video w-full'
              : front?.Type === 'BoxSet' && cardShape(front) === 'square'
                ? 'aspect-square h-full w-auto'
                : 'aspect-[2/3] h-full w-auto'
          )}
          onClick={openFront}
        >
          {deck.map((item, itemIndex) => {
            const delta = (itemIndex - index + deck.length) % deck.length;
            const role =
              delta === 0
                ? 'front'
                : delta === 1
                  ? 'next'
                  : delta === 2
                    ? 'after'
                    : delta === deck.length - 1
                      ? 'prev'
                      : null;
            if (!role) return null;
            const shape = item.Type === 'BoxSet' ? cardShape(item) : 'poster';
            const poster =
              shape === 'landscape'
                ? (cardImages(client, item, 'landscape', {
                    maxWidth: 640,
                  })[0] ?? posterUrl(client, item, { maxWidth: 400 }))
                : posterUrl(client, item, { maxWidth: 400 });
            const hiddenPrev = role === 'prev' && fly !== -1;
            const transform =
              role === 'front' && fly
                ? deckExitTransform(fly === 1 ? -1 : 1)
                : role === 'front'
                  ? deckRestTransform()
                  : role === 'prev'
                    ? fly === -1
                      ? deckRestTransform()
                      : deckHiddenTransform()
                    : deckPeekTransform(role === 'next' ? 1 : 2);
            return (
              <div
                key={item.Id}
                data-deck-role={role}
                data-focus-frame={role === 'front' ? '' : undefined}
                className="absolute inset-0 overflow-hidden rounded-[1.2rem] bg-zinc-900 shadow-[0_8px_18px_rgba(0,0,0,0.38)]"
                style={{
                  transform,
                  zIndex:
                    role === 'front'
                      ? 5
                      : role === 'prev' && fly === -1
                        ? 6
                        : role === 'next'
                          ? 3
                          : 2,
                  opacity: hiddenPrev ? 0 : role === 'front' ? 1 : 0.9,
                  transition: `transform ${DECK_FLY_MS}ms ${DECK_EASE}, opacity ${DECK_FLY_MS}ms ${DECK_EASE}`,
                }}
              >
                {poster && (
                  <img
                    src={poster}
                    alt=""
                    className={
                      item.Type === 'BoxSet'
                        ? 'h-full w-full object-contain'
                        : 'h-full w-full object-cover'
                    }
                  />
                )}
                {role === 'front' && (
                  <>
                    <div className="absolute inset-x-0 bottom-0 h-[52%] bg-[linear-gradient(to_top,rgba(0,0,0,0.94),rgba(0,0,0,0.55)_48%,transparent)]" />
                    <div className="absolute inset-x-0 bottom-0 p-3 text-left">
                      <p className="truncate text-base font-semibold text-white">
                        <bdi>{itemTitle(item)}</bdi>
                      </p>
                      <p className="mt-0.5 truncate text-xs text-white/75">
                        {deckMeta(item)}
                      </p>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </button>
        {!tvLayout() && (
          <>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t`Previous card`}
              className="absolute left-1 top-1/2 z-[7] hidden size-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white md:flex"
              onClick={() => turn(-1)}
            >
              <BiChevronLeft className="size-6" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t`Next card`}
              className="absolute right-1 top-1/2 z-[7] hidden size-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white md:flex"
              onClick={() => turn(1)}
            >
              <BiChevronRight className="size-6" />
            </button>
          </>
        )}
      </div>
      {front && <TvDeckActions item={front} onLeaveToGrid={onLeaveToGrid} />}
    </section>
  );
}

function TvDeckActions({
  item,
  onLeaveToGrid,
}: {
  item: BaseItemDto;
  onLeaveToGrid(): void;
}) {
  const picker = useVersionPicker();
  const fetchNextUp = useFetchNextUp();
  const setFavorite = useSetFavorite();
  const favorite = !!item.UserData?.IsFavorite;
  const watchlist = offersFavourite(item.Type, favorite);
  const playable = deckPlayable(item);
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
      data-nav-group
      className="relative z-[1] mt-2 flex w-full max-w-full items-center justify-center gap-1.5 px-1"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowRight') return;
        const actions = [
          ...e.currentTarget.querySelectorAll<HTMLElement>(
            '[data-ui="discover-hero-action"]'
          ),
        ];
        if (document.activeElement !== actions.at(-1)) return;
        e.preventDefault();
        onLeaveToGrid();
      }}
    >
      {playable && (
        <button
          type="button"
          data-ui="discover-hero-action"
          data-name="play"
          data-focus="own"
          className="inline-flex h-9 min-w-0 items-center gap-1 whitespace-nowrap rounded-full bg-white px-2.5 text-[12px] font-bold text-black"
          onClick={play}
        >
          <IoPlay className="size-3.5 shrink-0" />
          <Trans>Play Instant</Trans>
        </button>
      )}
      {watchlist && (
        <button
          type="button"
          data-ui="discover-hero-action"
          data-name="watchlist"
          data-focus="own"
          className="inline-flex h-9 min-w-0 items-center whitespace-nowrap rounded-full bg-white/10 px-2.5 text-[12px] font-semibold text-white"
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
        data-focus="own"
        className="inline-flex h-9 min-w-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/10 px-2.5 text-[12px] font-semibold text-white"
        onClick={() => navigate(itemPath(item))}
      >
        <BiInfoCircle className="size-3.5 shrink-0" />
        <Trans>Details</Trans>
      </button>
    </div>
  );
}
