import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { IoPlay } from 'react-icons/io5';
import { Skeleton } from '@aiostreams/ui/skeleton';
import { cn } from '@aiostreams/ui/core/styling';
import { useMediaQuery } from '@aiostreams/ui/hooks/media-query';
import { tvLayout } from '@/lib/device';
import { useSession } from '@/lib/jellyfin/session';
import {
  useFetchNextUp,
  useItem,
  usePrefetchCollection,
} from '@/lib/jellyfin/queries';
import { offersFavourite, useSetFavorite } from '@/lib/jellyfin/watch-state';
import {
  backdropUrl,
  cardImages,
  cardShape,
  collectionHeroImage,
  collectionHeroLayout,
} from '@/lib/artwork/urls';
import { duration, itemTitle, ticksToMs } from '@/lib/format';
import { href, itemPath, navigate } from '@/lib/paths';
import { Artwork } from '@/components/media/cards';
import { ItemMenu } from '@/components/media/item-menu';
import { Anchor } from '@/components/anchor';
import { FilterChip } from '@/components/filter-bar';
import { useVersionPicker } from '@/features/versions/version-picker';
import { useInView } from '@/hooks/use-in-view';
import { settings, useSetting } from '@/lib/settings';
import {
  dialogOpen,
  focusOn,
  overlayOpen,
  useAction,
  useStart,
} from '@/lib/input';
import type { MenuSection } from '@/components/option-menu';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { JellyfinClient } from '@/lib/jellyfin/client';
import type { Kind } from '../page';
import type { DeckControl } from './nav';
import { PhoneDiscover } from './phone';
import { TvDeck } from './tv-deck';
import {
  TV_COLS,
  TV_LANDSCAPE_COLS,
  TV_PAGE,
  TV_ROW_GAP,
  clampPage,
  landscapeRowsThatFit,
  stageCards,
  readDiscoverSpot,
  rememberDiscoverSpot,
  tvFocusSlot,
  tvPageCount,
  tvPageOf,
  tvPageSlice,
  tvSlotOnPage,
} from './tv-grid';
import './apple.css';

export function useDiscoverStage() {
  const phone = useMediaQuery('(max-width: 767px)');
  return tvLayout() || !phone;
}

export function useDiscoverPhone() {
  const phone = useMediaQuery('(max-width: 767px)');
  return phone && !tvLayout();
}

function useDiscoverSkin() {
  const [skin] = useSetting(settings.theme.skin);
  return skin === 'default' || skin === 'apple-tv' ? 'apple-tv' : skin;
}

function metaLine(item: BaseItemDto) {
  const year = item.ProductionYear ? String(item.ProductionYear) : '';
  const runtime = duration(ticksToMs(item.RunTimeTicks));
  return [year, runtime].filter(Boolean).join('  ·  ');
}

function genreLine(item: BaseItemDto) {
  return (item.Genres ?? []).slice(0, 3).join('  /  ');
}

function HeroArt({
  item,
  client,
}: {
  item: BaseItemDto | undefined;
  client: JellyfinClient;
}) {
  const art = item
    ? item.Type === 'BoxSet'
      ? collectionHeroImage(client, item, {
          maxWidth: tvLayout() ? 800 : 1280,
        })
      : {
          src:
            backdropUrl(client, item, { maxWidth: tvLayout() ? 800 : 1280 }) ??
            cardImages(client, item, 'poster', { maxWidth: 640 })[0] ??
            '',
          fit: 'cover' as const,
        }
    : null;
  const src = art?.src || null;
  const fit = art?.fit ?? 'cover';
  const [shown, setShown] = React.useState(src);
  const [shownFit, setShownFit] = React.useState(fit);
  const [prev, setPrev] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!src) {
      setPrev(null);
      setShown(null);
      setShownFit('cover');
      return;
    }
    if (src === shown) {
      if (fit !== shownFit) setShownFit(fit);
      return;
    }
    setPrev(shown);
    setShown(src);
    setShownFit(fit);
  }, [src, shown, fit, shownFit]);
  const [artRatio, setArtRatio] = React.useState<number | null>(null);
  React.useEffect(() => {
    setArtRatio(null);
    if (!shown) return;
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (!cancelled && image.naturalHeight)
        setArtRatio(image.naturalWidth / image.naturalHeight);
    };
    image.src = shown;
    return () => {
      cancelled = true;
    };
  }, [shown]);
  const layout = !item
    ? 'cover'
    : item.Type === 'BoxSet'
      ? collectionHeroLayout(item, artRatio)
      : shownFit === 'contain'
        ? 'logo'
        : 'cover';
  const contain = layout !== 'cover';
  return (
    <div
      data-ui="discover-hero-art"
      data-fit={shownFit}
      data-layout={layout}
      className={
        layout === 'banner'
          ? 'relative w-full overflow-hidden bg-[#09090b]'
          : layout === 'logo'
            ? 'relative flex min-h-[11.5rem] w-full items-center justify-center overflow-hidden bg-[#09090b] px-8 pb-3 pt-[max(2.25rem,calc(env(safe-area-inset-top)+1rem))]'
            : 'absolute inset-0 overflow-hidden bg-[#09090b]'
      }
    >
      {shown && contain && (
        <img
          src={shown}
          alt=""
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-45 blur-2xl"
        />
      )}
      {prev && !contain && (
        <img
          src={prev}
          alt=""
          className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-500"
        />
      )}
      {shown && (
        <img
          key={shown}
          src={shown}
          alt=""
          className={
            layout === 'banner'
              ? 'relative z-[1] block h-auto w-full object-cover animate-[discover-fade_500ms_ease]'
              : layout === 'logo'
                ? 'relative z-[1] max-h-36 max-w-[min(20rem,78%)] object-contain animate-[discover-fade_500ms_ease]'
                : 'absolute inset-0 h-full w-full object-cover animate-[discover-fade_500ms_ease]'
          }
        />
      )}
      {layout !== 'cover' && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] h-16 bg-[linear-gradient(to_top,#09090b,transparent)]" />
      )}
    </div>
  );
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
  const watchlist = offersFavourite(item.Type, favorite);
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
      data-nav-group
      className={cn('flex flex-wrap gap-2 pt-3', compact && 'gap-1.5')}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowRight') return;
        const actions = [
          ...e.currentTarget.querySelectorAll<HTMLElement>(
            '[data-ui="discover-hero-action"]'
          ),
        ];
        if (document.activeElement !== actions.at(-1)) return;
        const card = e.currentTarget
          .closest('[data-ui="discover-stage"]')
          ?.querySelector<HTMLElement>(
            '[data-ui="discover-tv-grid"] [data-ui="poster-card"], [data-ui="poster-card"]'
          );
        if (card) {
          e.preventDefault();
          card.focus();
        }
      }}
    >
      {playable && (
        <button
          type="button"
          data-ui="discover-hero-action"
          data-name="play"
          data-focus="own"
          className={cn(
            'inline-flex h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-bold text-black',
            compact && 'h-10 gap-1.5 px-3 text-[13px]'
          )}
          onClick={play}
        >
          <IoPlay className="size-5" />
          <Trans>Play Instant</Trans>
        </button>
      )}
      {watchlist && (
        <button
          type="button"
          data-ui="discover-hero-action"
          data-name="watchlist"
          data-focus="own"
          className={cn(
            'inline-flex h-11 items-center rounded-full bg-white/10 px-4 text-sm font-semibold text-white/75 backdrop-blur-md',
            compact && 'h-10 px-3 text-[13px]'
          )}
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
        className={cn(
          'inline-flex h-11 items-center rounded-full bg-white/10 px-4 text-sm font-semibold text-white/75 backdrop-blur-md',
          compact && 'h-10 px-3 text-[13px]'
        )}
        onClick={() => navigate(itemPath(item))}
      >
        <Trans>Details</Trans>
      </button>
    </div>
  );
}

function HeroCopy({
  item,
  compact,
}: {
  item: BaseItemDto | undefined;
  compact?: boolean;
}) {
  const details = useItem(item?.Id ?? '');
  const shown = details.data ?? item;
  if (!shown) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-12 w-full max-w-md" />
      </div>
    );
  }
  return (
    <div data-ui="discover-hero-copy" className="relative z-[1] space-y-2">
      <h1
        className={cn(
          'font-bold tracking-tight text-white drop-shadow',
          compact ? 'text-3xl' : 'text-4xl xl:text-5xl'
        )}
      >
        <bdi>{itemTitle(shown)}</bdi>
      </h1>
      <p className="text-sm text-white/80 sm:text-base">{metaLine(shown)}</p>
      {!!genreLine(shown) && (
        <p className="text-sm text-white/70">{genreLine(shown)}</p>
      )}
      {shown.Overview && (
        <p className="line-clamp-2 max-w-xl text-sm leading-relaxed text-white/85 sm:text-base">
          {shown.Overview}
        </p>
      )}
      <HeroActions item={shown} compact={compact} />
    </div>
  );
}

const DiscoverPoster = React.memo(function DiscoverPoster({
  item,
  client,
  showTitle,
  start,
  fill,
  onFocus,
}: {
  item: BaseItemDto;
  client: JellyfinClient;
  showTitle?: boolean;
  start?: boolean;
  fill?: boolean;
  onFocus(item: BaseItemDto): void;
}) {
  const shape = item.Type === 'BoxSet' ? cardShape(item) : 'poster';
  const wide = shape === 'landscape';
  const sources = cardImages(client, item, wide ? 'landscape' : shape, {
    maxWidth: 320,
  });
  const [imageRatio, setImageRatio] = React.useState<number | null>(null);
  React.useEffect(() => {
    const src = sources[0];
    setImageRatio(null);
    if (!src) return;
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (!cancelled && image.naturalHeight)
        setImageRatio(image.naturalWidth / image.naturalHeight);
    };
    image.src = src;
    return () => {
      cancelled = true;
    };
  }, [sources[0]]);
  const logoTile =
    !!showTitle &&
    wide &&
    item.Type === 'BoxSet' &&
    (imageRatio ?? item.PrimaryImageAspectRatio ?? 1) < 1.15;
  const square = shape === 'square';
  const frame = wide
    ? 'aspect-video'
    : square
      ? 'aspect-square'
      : 'aspect-[2/3]';
  return (
    <ItemMenu item={item}>
      <Anchor
        data-ui="poster-card"
        data-shape={shape}
        data-focus="own"
        data-nav-start={start || undefined}
        data-item-id={item.Id}
        data-row="discover-tv"
        href={href(itemPath(item))}
        title={item.Name ?? ''}
        className={cn(
          'group/poster block space-y-1.5',
          fill &&
            'flex h-full min-h-0 flex-col items-center justify-center p-0.5'
        )}
        onFocus={() => onFocus(item)}
        onPointerEnter={() => onFocus(item)}
        onPointerDown={() => onFocus(item)}
      >
        <div
          data-ui="poster-card-image"
          data-focus-frame
          className={cn(
            'relative overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-white/10',
            fill && wide
              ? 'aspect-video w-full max-h-full max-w-full'
              : fill
                ? `${frame} h-full max-h-full w-auto max-w-full`
                : `${frame} w-full`
          )}
        >
          <Artwork
            src={(width) =>
              cardImages(client, item, wide ? 'landscape' : shape, {
                maxWidth: width,
              })
            }
            alt={item.Name ?? ''}
            className={cn(
              'group-hover/poster:scale-[1.04] group-focus-visible/poster:scale-[1.04]',
              logoTile
                ? 'object-contain p-3'
                : showTitle && wide && item.Type === 'BoxSet'
                  ? 'object-cover'
                  : item.Type === 'BoxSet' && 'object-contain'
            )}
          />
        </div>
        {showTitle && (
          <p className="truncate px-0.5 text-xs font-medium text-white/90">
            <bdi>{item.Name}</bdi>
          </p>
        )}
      </Anchor>
    </ItemMenu>
  );
});

function Pickers({
  catalogName,
  catalogSections,
  viewId,
  onCatalog,
  kinds,
  current,
  onKind,
  extra,
  phone,
}: {
  catalogName: string;
  catalogSections: MenuSection<string>[];
  viewId: string;
  onCatalog(id: string): void;
  kinds: { kind: Kind; label: string }[];
  current: Kind;
  onKind(kind: Kind): void;
  extra?: React.ReactNode;
  phone?: boolean;
}) {
  return (
    <div
      data-ui="discover-pickers"
      data-nav-group
      className={
        phone
          ? 'flex min-w-0 flex-wrap items-center gap-2 py-0.5'
          : '-m-1.5 flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
      }
    >
      {catalogSections.some((s) => s.options.length) && (
        <FilterChip
          name="catalog"
          label={t`Catalog`}
          bare
          sections={catalogSections}
          value={viewId}
          onChange={onCatalog}
          className={
            phone
              ? 'h-9 max-w-[min(15rem,58vw)] min-w-0 overflow-hidden justify-between rounded-full px-3 text-sm'
              : 'h-9 shrink-0 justify-between rounded-full px-3 text-sm'
          }
        />
      )}
      {kinds.length > 1 && (
        <FilterChip
          name="kind"
          label={t`Type`}
          bare
          sections={[
            {
              options: kinds.map((k) => ({ value: k.kind, label: k.label })),
            },
          ]}
          value={current}
          onChange={onKind}
          className="h-9 shrink-0 justify-between rounded-full px-3 text-sm"
        />
      )}
      {extra}
      <span className="sr-only">{catalogName}</span>
    </div>
  );
}

const SEEK_EXTRA_PAGES = 3;
const SEEK_MS = 1000;

function PhoneCollectionHero({
  hero,
  client,
}: {
  hero: BaseItemDto | undefined;
  client: JellyfinClient;
}) {
  const [artRatio, setArtRatio] = React.useState<number | null>(null);
  const art =
    hero?.Type === 'BoxSet'
      ? collectionHeroImage(client, hero, { maxWidth: 1280 })
      : null;
  React.useEffect(() => {
    setArtRatio(null);
    if (!art?.src) return;
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (!cancelled && image.naturalHeight)
        setArtRatio(image.naturalWidth / image.naturalHeight);
    };
    image.src = art.src;
    return () => {
      cancelled = true;
    };
  }, [art?.src]);
  const layout =
    hero?.Type === 'BoxSet' ? collectionHeroLayout(hero, artRatio) : 'cover';
  if (layout === 'cover') {
    return (
      <section className="relative flex min-h-[13.5rem] flex-col justify-end overflow-hidden">
        <HeroArt item={hero} client={client} />
        <div className="absolute inset-0 bg-[linear-gradient(to_top,#09090b_0%,rgba(9,9,11,0.45)_42%,transparent_72%)]" />
        <div className="relative px-4 pb-4 pt-16">
          <HeroCopy item={hero} compact />
        </div>
      </section>
    );
  }
  return (
    <section className="relative overflow-hidden">
      <HeroArt item={hero} client={client} />
      <div className="px-4 pb-4 pt-3">
        <HeroCopy item={hero} compact />
      </div>
    </section>
  );
}

export function DiscoverStage({
  grid,
  items,
  loading,
  catalogName,
  catalogSections,
  viewId,
  onCatalog,
  kinds,
  current,
  onKind,
  extra,
  total,
  hasMore,
  onNeedMore,
}: {
  grid?: string;
  items: BaseItemDto[];
  loading: boolean;
  catalogName: string;
  catalogSections: MenuSection<string>[];
  viewId: string;
  onCatalog(id: string): void;
  kinds: { kind: Kind; label: string }[];
  current: Kind;
  onKind(kind: Kind): void;
  extra?: React.ReactNode;
  total?: number;
  hasMore?: boolean;
  onNeedMore(): void;
}) {
  const stage = useDiscoverStage();
  const phone = useDiscoverPhone();
  const skin = useDiscoverSkin();
  const { client } = useSession();
  const prefetch = usePrefetchCollection();
  const wide =
    current === 'BoxSet' &&
    items.length > 0 &&
    items.filter(
      (item) => item.Type === 'BoxSet' && cardShape(item) === 'landscape'
    ).length >
      items.length / 2;
  const cols = wide ? TV_LANDSCAPE_COLS : TV_COLS;
  const root = React.useRef<HTMLDivElement>(null);
  const gridRef = React.useRef<HTMLDivElement>(null);
  const [landscapeRows, setLandscapeRows] = React.useState(2);
  const rows = wide ? landscapeRows : 2;
  const pageSize = wide ? cols * rows : TV_PAGE;
  const [railInset, setRailInset] = React.useState(0);
  React.useLayoutEffect(() => {
    if (!stage) return;
    const measure = () => {
      const rail = document.querySelector<HTMLElement>('[data-ui="tv-rail"]');
      if (!rail) {
        setRailInset(0);
        return;
      }
      // The focus shade is wider than the rail and must not push the deck.
      const panel =
        rail.querySelector<HTMLElement>(':scope > [data-surface]') ?? rail;
      const box = panel.getBoundingClientRect();
      // The rail sits on the start edge, which is the right side in RTL.
      const rtl = document.documentElement.dir === 'rtl';
      const edge = rtl ? window.innerWidth - box.left : box.right;
      const visible = box.width > 1 && edge > 0 && edge < window.innerWidth;
      // Leave room for the deck card's focus ring past the rail.
      setRailInset(visible ? Math.ceil(edge + 12) : 0);
    };
    measure();
    const rail = document.querySelector('[data-ui="tv-rail"]');
    const observer = new ResizeObserver(measure);
    if (rail) {
      observer.observe(rail);
      const panel = rail.querySelector('[data-surface]');
      if (panel) observer.observe(panel);
    }
    const later = window.setTimeout(measure, 240);
    window.addEventListener('focusin', measure);
    window.addEventListener('focusout', measure);
    return () => {
      observer.disconnect();
      window.clearTimeout(later);
      window.removeEventListener('focusin', measure);
      window.removeEventListener('focusout', measure);
    };
  }, [stage]);
  const saved = viewId ? readDiscoverSpot(viewId) : null;
  const [hero, setHero] = React.useState<BaseItemDto | undefined>(items[0]);
  const restoreIndex = React.useRef<number | null>(saved?.index ?? null);
  const restoreItemId = React.useRef<string | null>(saved?.itemId ?? null);
  const seenList = React.useRef(false);
  const seekingItem = React.useRef(false);
  const seekTargetId = React.useRef<string | null>(null);
  const seekAnchorId = React.useRef<string | null>(null);
  const seekFetches = React.useRef(0);
  const seekSeenLength = React.useRef(0);
  const seekTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopSeek = React.useCallback(() => {
    seekingItem.current = false;
    seekTargetId.current = null;
    seekAnchorId.current = null;
    seekFetches.current = 0;
    seekSeenLength.current = 0;
    if (seekTimer.current != null) {
      clearTimeout(seekTimer.current);
      seekTimer.current = null;
    }
  }, []);
  React.useEffect(() => () => stopSeek(), [stopSeek]);
  const [page, setPage] = React.useState(() =>
    saved?.index != null ? tvPageOf(saved.index, pageSize) : (saved?.page ?? 0)
  );
  const pendingSlot = React.useRef<number | null>(
    saved?.index != null ? tvSlotOnPage(saved.index, pageSize) : null
  );
  const [focusEpoch, setFocusEpoch] = React.useState(0);
  const follow = React.useCallback(
    (item: BaseItemDto | undefined) => {
      if (!item) return;
      setHero(item);
      prefetch(item);
      if (!viewId || !item.Id) return;
      const index = items.findIndex((entry) => entry.Id === item.Id);
      if (index >= 0) restoreIndex.current = index;
      restoreItemId.current = item.Id;
      if (
        seekingItem.current &&
        item.Id !== seekAnchorId.current &&
        item.Id !== seekTargetId.current
      ) {
        stopSeek();
      }
      rememberDiscoverSpot({
        viewId,
        page: index >= 0 ? tvPageOf(index, pageSize) : page,
        itemId: item.Id,
        index: index >= 0 ? index : undefined,
      });
    },
    [items, page, pageSize, prefetch, stopSeek, viewId]
  );
  const catalog = `${viewId ?? ''}:${current}`;
  const catalogRef = React.useRef(catalog);
  const restoreCatalog = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (catalogRef.current === catalog) return;
    catalogRef.current = catalog;
    setPage(0);
    pendingSlot.current = 0;
    restoreIndex.current = null;
    restoreItemId.current = null;
    seenList.current = false;
    stopSeek();
    restoreCatalog.current = catalog;
  }, [catalog, stopSeek]);
  React.useEffect(() => {
    if (!items.length) {
      setHero(undefined);
      return;
    }
    if (!items.some((item) => item.Id === hero?.Id)) {
      setHero(items[0]);
    }
  }, [items, hero?.Id]);

  const pages = tvPageCount(total ?? items.length, pageSize);
  const pageLabel = total == null ? `${page + 1}` : `${page + 1} / ${pages}`;
  const pageItems = tvPageSlice(items, page, pageSize);
  const rowAspect = pageItems.reduce((aspect, item) => {
    const shape = item.Type === 'BoxSet' ? cardShape(item) : 'poster';
    const next =
      shape === 'landscape' ? 16 / 9 : shape === 'square' ? 1 : 2 / 3;
    return Math.min(aspect, next);
  }, 16 / 9);
  React.useLayoutEffect(() => {
    if (!stage || !wide) return;
    const grid = gridRef.current;
    if (!grid) return;
    const measure = () => {
      const style = getComputedStyle(grid);
      const padY =
        parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const padX =
        parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const gap = parseFloat(style.rowGap) || TV_ROW_GAP;
      setLandscapeRows(
        landscapeRowsThatFit(
          grid.clientHeight - padY,
          grid.clientWidth - padX,
          TV_LANDSCAPE_COLS,
          gap,
          rowAspect
        )
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [stage, wide, rowAspect]);
  const pageSizeReady = React.useRef(pageSize);
  const restorePending = React.useRef(loading);
  React.useEffect(() => {
    if (loading) {
      restorePending.current = true;
      stopSeek();
      return;
    }
    const pageSizeChanged = pageSizeReady.current !== pageSize;
    const reloadSettled = restorePending.current;
    const queryReload = seenList.current && reloadSettled;
    if (items.length) seenList.current = true;
    if (!pageSizeChanged && !reloadSettled && !seekingItem.current) return;
    pageSizeReady.current = pageSize;
    restorePending.current = false;
    if (queryReload || seekingItem.current) {
      const targetId = seekingItem.current
        ? seekTargetId.current
        : restoreItemId.current;
      const found = targetId
        ? items.findIndex((entry) => entry.Id === targetId)
        : -1;
      if (found >= 0) {
        stopSeek();
        restoreIndex.current = found;
        restoreItemId.current = targetId;
        setPage(clampPage(tvPageOf(found, pageSize), pages));
        pendingSlot.current = tvSlotOnPage(found, pageSize);
        setFocusEpoch((epoch) => epoch + 1);
        return;
      }
      if (queryReload) {
        setPage(0);
        pendingSlot.current = 0;
        seekAnchorId.current = items[0]?.Id ?? null;
        setFocusEpoch((epoch) => epoch + 1);
      }
      if (seekingItem.current && items.length > seekSeenLength.current) {
        seekFetches.current += 1;
        seekSeenLength.current = items.length;
      }
      const canSeek =
        !!targetId && !!hasMore && seekFetches.current < SEEK_EXTRA_PAGES;
      if (!canSeek) {
        stopSeek();
        return;
      }
      if (!seekingItem.current) {
        seekingItem.current = true;
        seekTargetId.current = targetId;
        seekFetches.current = 0;
        seekSeenLength.current = items.length;
        seekTimer.current = setTimeout(() => {
          seekTimer.current = null;
          if (!seekingItem.current) return;
          stopSeek();
        }, SEEK_MS);
      }
      onNeedMore();
      return;
    }
    const index = restoreIndex.current;
    if (index == null || !items.length) {
      setPage((currentPage) => clampPage(currentPage, pages));
      setFocusEpoch((epoch) => epoch + 1);
      return;
    }
    setPage(clampPage(tvPageOf(index, pageSize), pages));
    pendingSlot.current = tvSlotOnPage(index, pageSize);
    setFocusEpoch((epoch) => epoch + 1);
  }, [
    hasMore,
    items,
    items.length,
    loading,
    onNeedMore,
    pageSize,
    pages,
    stopSeek,
  ]);

  React.useEffect(() => {
    if (!items.length && total == null) return;
    setPage((currentPage) => clampPage(currentPage, pages));
  }, [items.length, pages, total]);
  React.useEffect(() => {
    if (hasMore && (page + 1) * pageSize >= items.length) onNeedMore();
  }, [hasMore, page, pageSize, items.length, onNeedMore]);
  React.useEffect(() => {
    if (!stage) return;
    for (const item of tvPageSlice(items, page + 1, pageSize)) {
      const src = cardImages(
        client,
        item,
        item.Type === 'BoxSet' && cardShape(item) === 'landscape'
          ? 'landscape'
          : 'poster',
        { maxWidth: 320 }
      )[0];
      if (!src) continue;
      const image = new Image();
      image.src = src;
    }
  }, [client, items, page, pageSize, stage]);
  React.useLayoutEffect(() => {
    if (loading) return;
    if (restorePending.current || pageSizeReady.current !== pageSize) return;
    const cards = stageCards(root.current);
    if (!cards.length) return;
    if (restoreCatalog.current === catalog) {
      restoreCatalog.current = null;
      pendingSlot.current = null;
      const active = document.activeElement;
      const keep =
        active instanceof HTMLElement &&
        !!active.closest(
          '[data-ui="discover-pickers"], [data-ui="sidebar"], [data-ui="top-tabs"], [role="dialog"]'
        );
      if (!keep) {
        focusOn(cards[0]!);
        if (pageItems[0]) follow(pageItems[0]);
      }
      return;
    }
    if (pendingSlot.current == null) return;
    const slot = tvFocusSlot(pendingSlot.current, cards.length, cols);
    const card = cards[slot];
    pendingSlot.current = null;
    if (card) {
      focusOn(card);
      const item = pageItems[slot];
      if (item) follow(item);
    }
  }, [catalog, follow, focusEpoch, loading, page, pageItems, pageSize]);
  useStart(root, stage && !loading && pageItems.length > 0);
  React.useEffect(() => {
    if (!stage || loading || !pageItems.length) return;
    if (restorePending.current || pageSizeReady.current !== pageSize) return;
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body) return;
    const start =
      root.current?.querySelector<HTMLElement>(
        '[data-ui="poster-card"][data-nav-start]'
      ) ?? root.current?.querySelector<HTMLElement>('[data-ui="poster-card"]');
    if (start) focusOn(start);
  }, [stage, loading, pageItems.length, page, pageSize, focusEpoch]);
  const sentinel = useInView<HTMLDivElement>(
    () => {
      if (hasMore) onNeedMore();
    },
    '800px',
    [items.length, hasMore]
  );

  const pickers = (
    <Pickers
      catalogName={catalogName}
      catalogSections={catalogSections}
      viewId={viewId}
      onCatalog={onCatalog}
      kinds={kinds}
      current={current}
      onKind={onKind}
      extra={extra}
      phone={phone}
    />
  );

  const posters = (list: BaseItemDto[], titles: boolean, fill = false) =>
    list.map((item, i) => (
      <DiscoverPoster
        key={item.Id}
        item={item}
        client={client}
        showTitle={titles}
        start={i === 0 && pendingSlot.current == null}
        fill={fill}
        onFocus={follow}
      />
    ));

  const turnPage = React.useCallback(
    (next: number, slot: number) => {
      const target = clampPage(next, pages);
      if (target === page) return false;
      if (target * pageSize >= items.length && hasMore) onNeedMore();
      pendingSlot.current = slot;
      setPage(target);
      return true;
    },
    [hasMore, items.length, onNeedMore, page, pageSize, pages]
  );

  const deckControl = React.useRef<DeckControl | null>(null);

  const leaveToGrid = React.useCallback(() => {
    const cards = stageCards(root.current);
    const match =
      cards.find((card) => card.dataset.itemId === hero?.Id) ?? cards[0];
    if (match) focusOn(match);
  }, [hero?.Id]);

  const discoverMove = React.useCallback(
    (dir: 'up' | 'down' | 'left' | 'right') => {
      if (!stage || dialogOpen() || overlayOpen()) return false;
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return false;
      if (active.closest('[data-ui="sidebar"], [data-ui="tv-rail"]'))
        return false;
      if (active.closest('[role="dialog"], [role="menu"], [role="listbox"]'))
        return false;
      const host = active.closest('[data-ui="discover-stage"]');
      if (host && host !== root.current) return false;
      const scope = root.current;
      if (!scope) return false;
      const cards = stageCards(scope);
      const at = cards.indexOf(active);
      const deck = scope.querySelector<HTMLElement>(
        '[data-ui="discover-deck"]'
      );
      const play = scope.querySelector<HTMLElement>(
        '[data-ui="discover-hero-action"][data-name="play"]'
      );
      const details = scope.querySelector<HTMLElement>(
        '[data-ui="discover-hero-action"][data-name="details"]'
      );
      const picker = scope.querySelector<HTMLElement>(
        '[data-ui="discover-pickers"] button, [data-ui="discover-pickers"] [data-ui="filter-chip"]'
      );
      const rail = document.querySelector<HTMLElement>(
        '[data-ui="sidebar"] [aria-current="page"], [data-nav-back] [aria-current="page"]'
      );
      if (dir === 'left' || dir === 'right') {
        if (active.closest('[data-ui="discover-deck"]')) {
          deckControl.current?.turn(dir === 'right' ? 1 : -1);
          return true;
        }
        if (dir === 'left' && at >= 0 && at % cols === 0) {
          const button = details ?? play ?? deck;
          if (!button) return false;
          focusOn(button);
          return true;
        }
        if (
          dir === 'left' &&
          active.matches('[data-ui="discover-hero-action"]') &&
          active === scope.querySelector('[data-ui="discover-hero-action"]') &&
          rail
        ) {
          focusOn(rail);
          return true;
        }
        if (dir === 'right') {
          const actions = [
            ...scope.querySelectorAll<HTMLElement>(
              '[data-ui="discover-hero-action"]'
            ),
          ];
          if (active === actions.at(-1)) {
            leaveToGrid();
            return true;
          }
        }
        return false;
      }
      if (dir === 'up') {
        if (active.closest('[data-ui="discover-hero-action"]')) {
          if (!deck) return false;
          focusOn(deck);
          return true;
        }
        if (at >= cols) {
          const above = cards[at - cols];
          if (!above) return false;
          focusOn(above);
          return true;
        }
        if (at >= 0 && at < cols) {
          if (page > 0) {
            turnPage(page - 1, at + cols * (rows - 1));
            return true;
          }
          if (!picker) return false;
          focusOn(picker);
          return true;
        }
        return false;
      }
      if (active.closest('[data-ui="top-tabs"]')) {
        const next = picker ?? cards[0] ?? deck;
        if (!next) return false;
        focusOn(next);
        return true;
      }
      if (active.closest('[data-ui="discover-deck"]')) {
        const button = play ?? details;
        if (!button) return false;
        focusOn(button);
        return true;
      }
      if (active.closest('[data-ui="discover-pickers"]')) {
        const card = cards[0] ?? deck;
        if (!card) return false;
        focusOn(card);
        return true;
      }
      if (at >= 0) {
        const below = cards[at + cols];
        if (below) {
          focusOn(below);
          return true;
        }
        const nextRow = (Math.floor(at / cols) + 1) * cols;
        if (nextRow < cards.length) {
          focusOn(cards[cards.length - 1]!);
          return true;
        }
        if (hasMore && pageItems.length < pageSize) {
          onNeedMore();
          return true;
        }
        if (at >= pageSize - cols && page < pages - 1) {
          turnPage(page + 1, at % cols);
          return true;
        }
        return true;
      }
      return false;
    },
    [
      cols,
      hasMore,
      leaveToGrid,
      onNeedMore,
      page,
      pageItems.length,
      pageSize,
      pages,
      rows,
      stage,
      turnPage,
    ]
  );

  useAction('nav.up', () => discoverMove('up'), stage);
  useAction('nav.down', () => discoverMove('down'), stage);
  useAction('nav.left', () => discoverMove('left'), stage);
  useAction('nav.right', () => discoverMove('right'), stage);
  useAction(
    'nav.select',
    () => {
      if (!stage || dialogOpen() || overlayOpen()) return false;
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return false;
      if (!root.current?.contains(active)) return false;
      if (!active.closest('[data-ui="discover-deck"]')) return false;
      deckControl.current?.select();
      return true;
    },
    stage
  );

  useAction(
    'back',
    () => {
      if (!stage || page <= 0) return false;
      const cards = stageCards(root.current);
      const at = cards.indexOf(document.activeElement as HTMLElement);
      turnPage(page - 1, at >= 0 ? at : 0);
      return true;
    },
    stage
  );

  const onGridKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      const cards = [
        ...e.currentTarget.querySelectorAll<HTMLElement>(
          '[data-ui="poster-card"]'
        ),
      ];
      const at = cards.indexOf(document.activeElement as HTMLElement);
      if (at >= 0 && at % cols === 0) {
        const button = root.current?.querySelector<HTMLElement>(
          '[data-ui="discover-hero-action"][data-name="details"], [data-ui="discover-hero-action"][data-name="play"]'
        );
        if (button) {
          e.preventDefault();
          focusOn(button);
        }
      }
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const cards = [
      ...e.currentTarget.querySelectorAll<HTMLElement>(
        '[data-ui="poster-card"]'
      ),
    ];
    const at = cards.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    if (e.key === 'ArrowDown') {
      const below = cards[at + cols];
      if (below) {
        e.preventDefault();
        focusOn(below);
        return;
      }
      const nextRow = (Math.floor(at / cols) + 1) * cols;
      if (nextRow < cards.length) {
        e.preventDefault();
        focusOn(cards[cards.length - 1]!);
        return;
      }
      if (hasMore && pageItems.length < pageSize) {
        e.preventDefault();
        onNeedMore();
        return;
      }
      if (at >= pageSize - cols && page < pages - 1) {
        e.preventDefault();
        turnPage(page + 1, at % cols);
      }
      return;
    }
    if (e.key === 'ArrowUp' && at < cols && page > 0) {
      e.preventDefault();
      turnPage(page - 1, at + cols * (rows - 1));
    }
  };

  if (phone && !grid) {
    return <PhoneDiscover skin={skin} />;
  }

  if (stage) {
    return (
      <div
        ref={root}
        data-ui="discover-stage"
        data-layout="stage"
        data-discover-skin={skin}
        data-nav-start
        className="relative flex h-[calc(100dvh-var(--top-bar,0px))] overflow-hidden bg-[var(--background,#09090b)]"
      >
        <section
          className="relative h-full w-[38%] min-w-[16rem] shrink-0"
          style={
            railInset
              ? {
                  width: `calc(38% + ${railInset}px)`,
                  paddingInlineStart: railInset,
                }
              : undefined
          }
        >
          <TvDeck
            items={pageItems}
            frontId={hero?.Id}
            onFront={follow}
            onLeaveToGrid={leaveToGrid}
            controlRef={deckControl}
          />
        </section>
        <section className="flex min-h-0 min-w-0 flex-1 flex-col px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] lg:pe-6">
          {pickers}
          <div
            ref={gridRef}
            data-ui="discover-tv-grid"
            data-nav-group
            data-row="discover-tv"
            data-rows={rows}
            onKeyDown={onGridKey}
            className={cn(
              'mt-2 grid min-h-0 min-w-0 flex-1 overflow-visible p-0.5',
              wide
                ? 'content-start grid-cols-3 gap-5'
                : 'grid-cols-4 grid-rows-2 gap-1.5'
            )}
          >
            {loading &&
              Array.from({ length: pageSize }, (_, i) => (
                <div
                  key={i}
                  className={cn(
                    'flex min-h-0 items-center justify-center p-0.5',
                    !wide && 'h-full'
                  )}
                >
                  <Skeleton
                    className={cn(
                      'rounded-xl',
                      wide
                        ? 'aspect-video w-full'
                        : 'h-full max-h-full w-auto max-w-full aspect-[2/3]'
                    )}
                  />
                </div>
              ))}
            {!loading && posters(pageItems, false, !wide)}
          </div>
          {!loading && !items.length && (
            <p className="py-8 text-[--muted]">
              <Trans>Nothing here.</Trans>
            </p>
          )}
          <footer
            data-ui="discover-footer"
            className="mt-2 flex items-center gap-3 text-sm text-white/70"
          >
            <span>{pageLabel}</span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-white transition-[width] duration-300"
                style={{ width: `${((page + 1) / pages) * 100}%` }}
              />
            </div>
            <span className="truncate text-white/55">{catalogName}</span>
          </footer>
        </section>
      </div>
    );
  }

  return (
    <div
      data-ui="discover-stage"
      data-layout="phone"
      data-discover-skin={skin}
      className="relative min-h-[100dvh] bg-[var(--background,#09090b)] pb-[calc(var(--nav-bar)+2.75rem)]"
    >
      <PhoneCollectionHero hero={hero} client={client} />
      <div
        data-ui="discover-sticky"
        className="sticky top-0 z-10 border-b border-white/5 bg-[#09090b]/92 px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur-md"
      >
        {pickers}
      </div>
      <div
        data-nav-group
        className={cn(
          'grid gap-2.5 px-3 pt-3',
          wide ? 'grid-cols-2' : 'grid-cols-3'
        )}
      >
        {loading &&
          Array.from({ length: wide ? 6 : 9 }, (_, i) => (
            <Skeleton
              key={i}
              className={cn(
                'rounded-xl',
                wide ? 'aspect-video' : 'aspect-[2/3]'
              )}
            />
          ))}
        {!loading && posters(items, true)}
      </div>
      {!loading && !items.length && (
        <p className="px-4 py-8 text-[--muted]">
          <Trans>Nothing here.</Trans>
        </p>
      )}
      <div ref={sentinel} />
    </div>
  );
}
