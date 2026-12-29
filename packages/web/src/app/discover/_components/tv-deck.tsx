import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { BiInfoCircle } from 'react-icons/bi';
import { IoPlay } from 'react-icons/io5';
import { useSession } from '@/lib/jellyfin/session';
import { useFetchNextUp } from '@/lib/jellyfin/queries';
import { useSetFavorite } from '@/lib/jellyfin/watch-state';
import { backdropUrl, posterUrl } from '@/lib/artwork/urls';
import { itemTitle, ticksToMs } from '@/lib/format';
import { itemPath, navigate } from '@/lib/paths';
import { useVersionPicker } from '@/features/versions/version-picker';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import {
  DECK_EASE,
  DECK_FLY_MS,
  deckExitTransform,
  deckPeekTransform,
  deckRestTransform,
} from './deck';
import { nextDeckIndex } from './phone-filter';
import { setDeckTurn } from './nav';

export function TvDeck({
  items,
  frontId,
  onFront,
  onLeaveToGrid,
}: {
  items: BaseItemDto[];
  frontId?: string;
  onFront(item: BaseItemDto | undefined): void;
  onLeaveToGrid(): void;
}) {
  const { client } = useSession();
  const deck = items.slice(0, 8);
  const found = Math.max(
    0,
    deck.findIndex((item) => item.Id === frontId)
  );
  const [index, setIndex] = React.useState(found);
  const [fly, setFly] = React.useState<0 | -1 | 1>(0);
  const indexRef = React.useRef(index);
  const flyTimer = React.useRef(0);
  const rootRef = React.useRef<HTMLDivElement>(null);
  indexRef.current = index;
  const front = deck[index] ?? deck[0];

  React.useEffect(() => {
    if (found !== indexRef.current) {
      setIndex(found);
      indexRef.current = found;
    }
  }, [found]);
  React.useEffect(() => onFront(front), [front, onFront]);

  const turn = React.useCallback(
    (dir: -1 | 1) => {
      if (deck.length < 2 || fly) return;
      if (dir === 1 && indexRef.current === deck.length - 1) {
        onLeaveToGrid();
        return;
      }
      if (dir === -1 && indexRef.current === 0) return;
      setFly(dir);
      window.clearTimeout(flyTimer.current);
      flyTimer.current = window.setTimeout(() => {
        const next = nextDeckIndex(indexRef.current, dir, deck.length);
        indexRef.current = next;
        setIndex(next);
        setFly(0);
      }, DECK_FLY_MS);
    },
    [deck.length, fly, onLeaveToGrid]
  );

  React.useEffect(() => {
    setDeckTurn(turn);
    return () => setDeckTurn(null);
  }, [turn]);

  const wash = front
    ? (backdropUrl(client, front, { maxWidth: 480 }) ??
      posterUrl(client, front, { maxWidth: 320 }))
    : null;

  return (
    <section
      ref={rootRef}
      data-ui="discover-tv-deck"
      className="relative flex h-full min-h-0 flex-col items-center justify-center overflow-hidden px-4 py-3"
    >
      {wash && (
        <img
          src={wash}
          alt=""
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-xl"
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(9,9,11,0.25),#09090b_92%)]" />
      <div
        data-ui="discover-deck"
        tabIndex={0}
        data-focus="own"
        aria-label={front ? itemTitle(front) : t`Discover`}
        className="relative aspect-[2/3] h-[min(100%,calc(100%-4.5rem))] max-h-[22rem] w-auto outline-none"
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
          const poster = posterUrl(client, item, { maxWidth: 400 });
          const transform =
            role === 'front' && fly
              ? deckExitTransform(fly === 1 ? -1 : 1)
              : role === 'front'
                ? deckRestTransform()
                : role === 'prev'
                  ? 'translate3d(-18px, 8px, 0) scale(0.92)'
                  : deckPeekTransform(role === 'next' ? 1 : 2);
          return (
            <div
              key={item.Id}
              data-deck-role={role}
              className="absolute inset-0 overflow-hidden rounded-[1.2rem] bg-zinc-900 shadow-[0_8px_18px_rgba(0,0,0,0.38)]"
              style={{
                transform,
                zIndex: role === 'front' ? 5 : role === 'next' ? 3 : 2,
                opacity: role === 'front' ? 1 : 0.9,
                transition: `transform ${DECK_FLY_MS}ms ${DECK_EASE}`,
              }}
            >
              {poster && (
                <img
                  src={poster}
                  alt=""
                  className="h-full w-full object-cover"
                />
              )}
            </div>
          );
        })}
      </div>
      {front && <TvDeckActions item={front} onLeaveToGrid={onLeaveToGrid} />}
      <p className="relative z-[1] mt-2 text-center text-[11px] text-white/55">
        <Trans>
          Left and Right flip. Right from the last card opens the grid.
        </Trans>
      </p>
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
      className="relative z-[1] mt-3 flex items-center justify-center gap-2"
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
      <button
        type="button"
        data-ui="discover-hero-action"
        data-name="play"
        data-focus="own"
        className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3 text-sm font-bold text-black"
        onClick={play}
      >
        <IoPlay className="size-4" />
        <Trans>Play Instant</Trans>
      </button>
      <button
        type="button"
        data-ui="discover-hero-action"
        data-name="watchlist"
        data-focus="own"
        className="inline-flex h-10 items-center whitespace-nowrap rounded-full bg-white/10 px-3 text-sm font-semibold text-white"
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
        data-focus="own"
        className="inline-flex h-10 items-center rounded-full bg-white/10 px-3 text-sm font-semibold text-white"
        onClick={() => navigate(itemPath(item))}
      >
        <BiInfoCircle className="size-4" />
        <Trans>Details</Trans>
      </button>
    </div>
  );
}
