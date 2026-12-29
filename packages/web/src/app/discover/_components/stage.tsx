import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { IoPlay } from 'react-icons/io5';
import { Button } from '@aiostreams/ui/button';
import { Skeleton } from '@aiostreams/ui/skeleton';
import { cn } from '@aiostreams/ui/core/styling';
import { useMediaQuery } from '@aiostreams/ui/hooks/media-query';
import { tvLayout } from '@/lib/device';
import { useSession } from '@/lib/jellyfin/session';
import { useItem } from '@/lib/jellyfin/queries';
import { cardImages, backdropUrl } from '@/lib/artwork/urls';
import { duration, itemTitle, ticksToMs } from '@/lib/format';
import { href, itemPath, navigate } from '@/lib/paths';
import { Artwork } from '@/components/media/cards';
import { ItemMenu } from '@/components/media/item-menu';
import { Anchor } from '@/components/anchor';
import { FilterChip } from '@/components/filter-bar';
import { useVersionPicker } from '@/features/versions/version-picker';
import { useInView } from '@/hooks/use-in-view';
import type { MenuSection } from '@/components/option-menu';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { JellyfinClient } from '@/lib/jellyfin/client';
import type { Kind } from '../page';

const FOLLOW_MS = 220;
const TV_PAGE = 8;

export function useDiscoverStage() {
  const wide = useMediaQuery(
    '(min-width: 1024px) and (min-height: 560px) and (orientation: landscape)'
  );
  return tvLayout() || wide;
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
  const src = item
    ? (backdropUrl(client, item, { maxWidth: 1280 }) ??
      cardImages(client, item, 'poster', { maxWidth: 640 })[0])
    : null;
  const [shown, setShown] = React.useState(src);
  const [prev, setPrev] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!src || src === shown) return;
    setPrev(shown);
    setShown(src);
  }, [src, shown]);
  return (
    <div data-ui="discover-hero-art" className="absolute inset-0 overflow-hidden">
      {prev && (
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
          className="absolute inset-0 h-full w-full object-cover animate-[discover-fade_500ms_ease]"
        />
      )}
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
  const picker = useVersionPicker();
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
      {compact ? (
        <div className="flex gap-2 pt-2">
          <Button
            intent="white"
            className="h-11 min-w-28 rounded-full px-5"
            onClick={() => picker.play(shown)}
          >
            <IoPlay className="size-5" />
            <Trans>Play</Trans>
          </Button>
          <Button
            intent="gray"
            className="h-11 min-w-28 rounded-full px-5"
            onClick={() => navigate(itemPath(shown))}
          >
            <Trans>Details</Trans>
          </Button>
        </div>
      ) : (
        <p
          data-ui="discover-remote-hints"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-3 text-sm text-white/80"
        >
          <span>
            <kbd className="me-1.5 rounded-md bg-white px-1.5 py-0.5 text-xs font-bold text-black">
              OK
            </kbd>
            <Trans>Details</Trans>
          </span>
          <span>
            <kbd className="me-1.5 rounded-md bg-white/15 px-1.5 py-0.5 text-xs font-semibold text-white">
              <Trans>Hold OK</Trans>
            </kbd>
            <Trans>Options</Trans>
          </span>
        </p>
      )}
    </div>
  );
}

const DiscoverPoster = React.memo(function DiscoverPoster({
  item,
  client,
  showTitle,
  start,
  onFocus,
}: {
  item: BaseItemDto;
  client: JellyfinClient;
  showTitle?: boolean;
  start?: boolean;
  onFocus(item: BaseItemDto): void;
}) {
  return (
    <ItemMenu item={item}>
      <Anchor
        data-ui="poster-card"
        data-shape="poster"
        data-focus="own"
        data-nav-start={start || undefined}
        href={href(itemPath(item))}
        title={item.Name ?? ''}
        className="group/poster block space-y-1.5"
        onFocus={() => onFocus(item)}
        onPointerEnter={() => onFocus(item)}
      >
        <div
          data-ui="poster-card-image"
          data-focus-frame
          className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-white/10"
        >
          <Artwork
            src={(width) => cardImages(client, item, 'poster', { maxWidth: width })}
            alt={item.Name ?? ''}
            className="group-hover/poster:scale-[1.04] group-focus-visible/poster:scale-[1.04]"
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
}: {
  catalogName: string;
  catalogSections: MenuSection<string>[];
  viewId: string;
  onCatalog(id: string): void;
  kinds: { kind: Kind; label: string }[];
  current: Kind;
  onKind(kind: Kind): void;
  extra?: React.ReactNode;
}) {
  return (
    <div
      data-ui="discover-pickers"
      data-nav-group
      className="flex flex-wrap items-center gap-2"
    >
      {catalogSections.some((s) => s.options.length) && (
        <FilterChip
          name="catalog"
          label={t`Catalog`}
          bare
          sections={catalogSections}
          value={viewId}
          onChange={onCatalog}
          className="h-11 min-w-[10rem] justify-between rounded-full px-4 text-base"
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
          className="h-11 min-w-[7.5rem] justify-between rounded-full px-4 text-base"
        />
      )}
      {extra}
      <span className="sr-only">{catalogName}</span>
    </div>
  );
}

export function DiscoverStage({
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
  const { client } = useSession();
  const [hero, setHero] = React.useState<BaseItemDto | undefined>(items[0]);
  const [focusId, setFocusId] = React.useState<string | undefined>(items[0]?.Id);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const follow = React.useCallback((item: BaseItemDto) => {
    setFocusId(item.Id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHero(item), FOLLOW_MS);
  }, []);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  React.useEffect(() => {
    if (!items.length) {
      setHero(undefined);
      setFocusId(undefined);
      return;
    }
    if (!items.some((item) => item.Id === hero?.Id)) {
      setHero(items[0]);
      setFocusId(items[0]?.Id);
    }
  }, [items, hero?.Id]);

  const focusIndex = Math.max(
    0,
    items.findIndex((item) => item.Id === focusId)
  );
  const page = Math.floor(focusIndex / TV_PAGE) + 1;
  const pages = Math.max(1, Math.ceil((total ?? items.length) / TV_PAGE));

  React.useEffect(() => {
    if (hasMore && focusIndex >= items.length - TV_PAGE) onNeedMore();
  }, [hasMore, focusIndex, items.length, onNeedMore]);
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
    />
  );

  const posters = (list: BaseItemDto[], titles: boolean) =>
    list.map((item, i) => (
      <DiscoverPoster
        key={item.Id}
        item={item}
        client={client}
        showTitle={titles}
        start={i === 0}
        onFocus={follow}
      />
    ));

  if (stage) {
    return (
      <div
        data-ui="discover-stage"
        data-layout="stage"
        className="relative flex h-[calc(100dvh-var(--top-bar,0px))] overflow-hidden bg-[#09090b]"
      >
        <section className="relative w-[40%] min-w-[18rem] shrink-0">
          <HeroArt item={hero} client={client} />
          <div className="absolute inset-0 bg-[linear-gradient(to_right,transparent_35%,#09090b_100%),linear-gradient(to_top,#09090b_0%,rgba(9,9,11,0.55)_28%,transparent_62%)]" />
          <div className="absolute inset-x-0 bottom-0 p-8 pb-10 lg:ps-[var(--page-start,2rem)]">
            <HeroCopy item={hero} />
          </div>
        </section>
        <section className="flex min-w-0 flex-1 flex-col px-5 pb-4 pt-[calc(1rem+env(safe-area-inset-top))] lg:pe-8">
          {pickers}
          <div
            data-nav-group
            data-nav-wrap
            className="mt-4 grid min-h-0 flex-1 grid-cols-4 content-start gap-3 overflow-y-auto pe-1"
          >
            {loading &&
              Array.from({ length: TV_PAGE }, (_, i) => (
                <Skeleton key={i} className="aspect-[2/3] rounded-xl" />
              ))}
            {!loading && posters(items, false)}
          </div>
          {!loading && !items.length && (
            <p className="py-8 text-[--muted]">
              <Trans>Nothing here.</Trans>
            </p>
          )}
          <footer
            data-ui="discover-footer"
            className="mt-3 flex items-center gap-3 text-sm text-white/70"
          >
            <span>
              {page} / {pages}
            </span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[--sb-berry] transition-[width] duration-300"
                style={{ width: `${(page / pages) * 100}%` }}
              />
            </div>
            <span className="truncate text-white/55">{catalogName}</span>
          </footer>
          <div ref={sentinel} />
        </section>
      </div>
    );
  }

  return (
    <div
      data-ui="discover-stage"
      data-layout="phone"
      className="relative min-h-[100dvh] bg-[#09090b] pb-[calc(var(--nav-bar)+1rem)]"
    >
      <section className="relative h-[min(34rem,72svh)] overflow-hidden">
        <HeroArt item={hero} client={client} />
        <div className="absolute inset-0 bg-[linear-gradient(to_top,#09090b_0%,rgba(9,9,11,0.55)_38%,transparent_70%)]" />
        <div className="absolute inset-x-0 bottom-0 px-4 pb-5 pt-16">
          <HeroCopy item={hero} compact />
        </div>
      </section>
      <div className="sticky top-0 z-10 border-b border-white/5 bg-[#09090b]/92 px-4 py-2 backdrop-blur-md pt-[max(0.5rem,env(safe-area-inset-top))]">
        {pickers}
      </div>
      <div data-nav-group className="grid grid-cols-3 gap-2.5 px-3 pt-3">
        {loading &&
          Array.from({ length: 9 }, (_, i) => (
            <Skeleton key={i} className="aspect-[2/3] rounded-xl" />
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
