import React from 'react';
import { t } from '@lingui/core/macro';
import {
  Outlet,
  useChildMatches,
  useRouterState,
  type AnyRouter,
} from '@tanstack/react-router';
import {
  BiCalendar,
  BiTv,
  BiGroup,
  BiDownload,
  BiCompass,
  BiHeart,
  BiHistory,
  BiHomeAlt2,
  BiListUl,
  BiCog,
  BiPalette,
  BiSearch,
  BiTransferAlt,
} from 'react-icons/bi';
import {
  AppLayout,
  AppLayoutContent,
  AppLayoutSidebar,
  AppSidebarProvider,
} from '@aiostreams/ui/app-layout';
import { Sidebar, type SidebarItem } from '@aiostreams/ui/shared/sidebar';
import { cn } from '@aiostreams/ui/core/styling';
import { androidPhone, tvLayout, useTouchScreen } from '@/lib/device';
import { useSession } from '@/lib/jellyfin/session';
import { useLiveTvShown } from '@/features/live-tv/live-tv';
import { useCanSwitch } from '@/lib/profiles';
import { navigate, to } from '@/lib/paths';
import { useNavTab } from '@/lib/nav-tab';
import { currentHost } from '@/lib/hosts';
import { useDiscordBrowsing } from '@/lib/discord';
import { useServerEvents } from '@/features/remote/server-events';
import { downloadsHost, useDownloadRunner } from '@/lib/downloads';
import { ArtsitePanelHost, openThemesPanel } from '@/components/artsite-panel';
import { usePendingStops } from '@/lib/playback/reporter';
import {
  closePlayback,
  leftPlayback,
  playbackKey,
  playbackNow,
  usePlayback,
} from '@/lib/playback/session';
import { askGpuAdapter, playsWithWebGpu } from '@/lib/playback/player-choice';
import { warmWebGpu } from '@/lib/playback/webgpu';
import { settings, useSetting } from '@/lib/settings';
import { useAction, usingKeys } from '@/lib/input';
import { navSelecting } from '@/lib/input/selecting';
import { VersionPickerProvider } from '@/features/versions/version-picker';
import { RemoteTarget } from '@/features/remote/remote-target';
import { RemoteSheet } from '@/features/remote/remote-sheet';
import { WatchNextSync } from './watch-next';
import { ReminderHost } from '@/features/live-tv/live-reminders';
import { RandomPick } from '@/components/media/random-pick';
import { ItemMenuHost } from '@/components/media/item-menu';
import { PlayerPage } from '@/app/player/page';
import { LinkPage } from '@/app/link/page';
import { GlideLayers } from './glide-layers';
import { NewAppNotice, packagedTv } from './new-app-notice';
import { UpdatePrompt } from './update-prompt';
import { UsageStats } from './usage-stats';
import { usageStatsOffered } from '@/lib/usage-stats';
import { PartyHost } from '@/features/party/party-host';
import { openPartySheet } from '@/features/party/sheet-state';
import { openPlaylists, PlaylistsHost } from '@/features/playlists/playlists';
import { useParty } from '@/lib/party/party';
import { useTrailerCovers } from '@/features/trailers/preview';
import { PageStack } from './page-stack';
import { ArtWash } from './art-wash';
import {
  artPageOf,
  setWashPaused,
  setWashVisible,
} from '@/lib/artwork/background';
import { HistoryButtons } from './history-buttons';
import { ConnectionNote } from './unreachable';
import { ENTER_CURRENT, Logo, onBar } from './nav/common';
import { SidebarAccount } from './nav/account';
import { MobileNav } from './nav/mobile-nav';
import { TouchRail } from './nav/touch-rail';
import { TvRail } from './nav/tv-rail';
import { CornerMenu } from './nav/corner-menu';
import { TOP_BAR_HEIGHT, TopTabs } from './nav/top-tabs';

/**
 * The backdrop as one element that never fades with the screens, so a
 * transparent page shows nothing beneath it; the player hides it.
 */
export function PageBackground({ router }: { router: AnyRouter }) {
  const [pages] = useSetting(settings.theme.artBackground);
  const [glass] = useSetting(settings.theme.artGlass);
  const [surface] = useSetting(settings.theme.glassSurface);
  const pathname = useRouterState({
    router,
    select: (s) => s.location.pathname,
  });
  const shown = pages.includes(artPageOf(pathname));
  const playing = !!usePlayback();
  React.useEffect(() => setWashPaused(playing), [playing]);
  React.useLayoutEffect(() => setWashVisible(shown), [shown]);
  React.useEffect(() => {
    const root = document.documentElement;
    if (glass && surface !== 'off') root.dataset.artGlass = surface;
    else delete root.dataset.artGlass;
  }, [glass, surface]);
  return (
    <div
      aria-hidden
      data-ui="page-background"
      // The tallest the viewport gets: a browser's bars slide away mid-scroll before it grows to match.
      className="page-background pointer-events-none fixed inset-x-0 top-0 -z-10 h-screen bg-[--background]"
    >
      {pages.length > 0 && <ArtWash className={cn(!shown && 'hidden')} />}
    </div>
  );
}

/** Phones leave the warm-up to their first video. */
function useWebGpuWarmUp() {
  React.useEffect(() => {
    if (!playsWithWebGpu()) return;
    void askGpuAdapter();
    if (!matchMedia('(pointer: fine)').matches) return;
    const timer = setTimeout(
      () => void warmWebGpu(() => !!playbackNow()),
      WARM_UP_AFTER_MS
    );
    return () => clearTimeout(timer);
  }, []);
}

/** After the app's first pages have loaded what they need. */
const WARM_UP_AFTER_MS = 10_000;

// A page takes the keys only from nothing focused, and a field's keyboard would stay up.
const go = (path: string) => (e?: { detail?: number }) => {
  // A TV remote moving onto a tab must not open that page; Select does.
  if (
    (currentHost().tv || tvLayout()) &&
    usingKeys() &&
    !navSelecting() &&
    (e?.detail ?? 0) === 0
  )
    return;
  // Let the search field take focus directly without dismissing the IME.
  if (!androidPhone() || path !== to.search())
    (document.activeElement as HTMLElement | null)?.blur();
  navigate(path);
};

export function WebLayout() {
  const { switchUser, user } = useSession();
  const several = useCanSwitch();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const historyIndex = useRouterState({
    select: (s) => s.location.state.__TSR_index ?? 0,
  });
  const navTab = useNavTab(pathname, historyIndex);
  // From the match the outlet shows, which can trail the location for a render.
  const playing = useChildMatches({
    select: (matches) => !!matches[0]?.pathname.startsWith('/play/'),
  });
  useServerEvents(playing);
  const playback = usePlayback();
  const trailerCovers = useTrailerCovers();
  usePlayerLeaving();
  // Another user, or signing out, takes what played with the pages.
  React.useEffect(() => closePlayback, [user.Id]);
  const activity: SidebarItem = {
    id: 'activity',
    name: t`Activity`,
    iconType: BiHistory,
    isCurrent: navTab === 'history',
    onClick: go(to.history),
  };
  const downloads: SidebarItem | null = downloadsHost()
    ? {
        id: 'downloads',
        name: t`Downloads`,
        iconType: BiDownload,
        isCurrent: navTab === 'downloads',
        onClick: go(to.downloads),
      }
    : null;
  const touch = useTouchScreen();
  const [touchNavigation] = useSetting(settings.interface.touchNavigation);
  const [tvNavigation] = useSetting(settings.interface.tvNavigation);
  const [desktopNavigation] = useSetting(settings.interface.desktopNavigation);
  const [topBar] = useSetting(settings.interface.topBar);
  const [tabNames] = useSetting(settings.interface.tabNames);
  const [railShape] = useSetting(settings.interface.railShape);
  const [railNames] = useSetting(settings.interface.railNames);
  // What wide screens show; narrow ones always have the bar.
  const nav = tvLayout()
    ? (`tv-${tvNavigation}` as const)
    : touch
      ? touchNavigation
      : desktopNavigation;
  const top = nav === 'tv-top' || nav === 'top';
  const shape = nav === 'rail' || nav === 'tv-rail' ? railShape : undefined;
  // A TV's side rail floats over the page and hides off its start edge until it
  // has focus, so it never keeps a column of the screen.
  const tvOverlay = nav === 'tv-rail' && shape === 'docked';
  const side = nav === 'sidebar' || (shape === 'docked' && !tvOverlay);
  // A TV's floating rail also slides off the start edge until it has focus.
  const tvFloating = nav === 'tv-rail' && shape === 'floating';
  // Navigation laid over the page (top tabs, a TV's hidden rail) keeps no
  // column, so the page runs to the screen's edges and its content keeps the
  // start inset itself, as --page-start, instead of the page padding it.
  const edgeToEdge = top || tvOverlay || tvFloating;
  const named =
    nav === 'tv-rail' ? railNames === 'always' : railNames !== 'never';
  React.useEffect(() => {
    document.documentElement.dataset.nav = nav;
  }, [nav]);
  const liveShown = useLiveTvShown();
  const live: SidebarItem | null = liveShown
    ? {
        id: 'live',
        name: t`Live TV`,
        iconType: BiTv,
        isCurrent: navTab === 'live',
        onClick: go(to.live()),
      }
    : null;
  const calendar: SidebarItem = {
    id: 'calendar',
    name: t`Calendar`,
    iconType: BiCalendar,
    isCurrent: navTab === 'calendar',
    onClick: go(to.calendar()),
  };
  const inParty = !!useParty();
  const together: SidebarItem = {
    id: 'party',
    name: inParty ? t`Watch party` : t`Watch together`,
    iconType: BiGroup,
    onClick: () => openPartySheet(),
  };
  const playlists: SidebarItem = {
    id: 'playlists',
    name: t`Playlists`,
    iconType: BiListUl,
    onClick: () => openPlaylists(),
  };
  const items: SidebarItem[] = [
    {
      id: 'home',
      name: t`Home`,
      iconType: BiHomeAlt2,
      isCurrent: navTab === 'home',
      onClick: go(to.home),
    },
    {
      id: 'discover',
      name: t`Discover`,
      iconType: BiCompass,
      isCurrent: navTab === 'discover',
      onClick: go(to.discover()),
    },
    {
      id: 'search',
      name: t`Search`,
      iconType: BiSearch,
      isCurrent: navTab === 'search',
      onClick: go(to.search()),
    },
    {
      id: 'favourites',
      name: t`Favourites`,
      iconType: BiHeart,
      isCurrent: navTab === 'favourites',
      onClick: go(to.favourites()),
    },
    ...(live ? [live] : []),
    calendar,
    activity,
    playlists,
    together,
    ...(downloads ? [downloads] : []),
  ];

  const settingsItem: SidebarItem = {
    id: 'settings',
    name: t`Settings`,
    iconType: BiCog,
    isCurrent: navTab === 'settings',
    onClick: go(to.settings()),
  };
  const themesItem: SidebarItem = {
    id: 'themes',
    name: 'Themes & Avatars',
    iconType: BiPalette,
    onClick: openThemesPanel,
  };

  const switchItem: SidebarItem = {
    id: 'switch-user',
    name: t`Switch profile`,
    iconType: BiTransferAlt,
    onClick: switchUser,
  };
  const you: SidebarItem = several
    ? switchItem
    : {
        id: 'account',
        name: t`Account`,
        onClick: go(to.settings('account')),
      };

  const page = cn(
    'relative pb-[calc(var(--nav-bar)+var(--mini-bar,0px))] ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)] pt-[var(--top-bar,0px)]',
    // In place of the sidebar's gutter, which pages leave to it.
    (nav === 'bar' || shape === 'corner') &&
      'lg:ps-[calc(2.5rem+env(safe-area-inset-left))]',
    shape === 'floating' &&
      !tvFloating &&
      'lg:ps-[calc(var(--side-bar)+env(safe-area-inset-left))]',
    edgeToEdge && 'lg:[--page-start:2.5rem]'
  );

  return (
    <>
      {!playing && <PagesWork pathname={pathname} playing={!!playback} />}
      <div
        data-ui="shell"
        inert={playing || trailerCovers}
        className={cn(
          playing
            ? 'invisible [content-visibility:hidden]'
            : // Faded away from a trailer playing behind it, which goes on.
              trailerCovers
              ? 'invisible opacity-0 [transition:opacity_300ms,visibility_0s_300ms]'
              : 'transition-opacity duration-300'
        )}
      >
        <AppSidebarProvider>
          <AppLayout
            withSidebar={side}
            sidebarSize={nav === 'tv-rail' && named ? 'sm' : 'slim'}
          >
            {side && (
              <AppLayoutSidebar
                data-ui="sidebar"
                // Phone and desktop Back keep walking history. A TV remote
                // still has to land on this sidebar when TV layout is off.
                {...(currentHost().tv
                  ? {
                      'data-nav-enter': ENTER_CURRENT,
                      'data-nav-back': 'start',
                      // Left into this sidebar, then Back, returns to the card.
                      'data-nav-exit': 'end',
                    }
                  : {})}
              >
                {nav === 'rail' ? (
                  <TouchRail
                    items={items}
                    footerItems={[themesItem, settingsItem]}
                    you={you}
                    named={named}
                  />
                ) : nav === 'tv-rail' ? (
                  <TvRail
                    items={items}
                    footerItems={[themesItem, settingsItem]}
                    you={you}
                    names={railNames}
                  />
                ) : (
                  <Sidebar
                    header={<Logo />}
                    items={items}
                    belowItems={<HistoryButtons />}
                    footerItems={[themesItem, settingsItem]}
                    footer={<SidebarAccount you={you} />}
                  />
                )}
              </AppLayoutSidebar>
            )}
            {tvOverlay && (
              <TvRail
                items={items}
                footerItems={[themesItem, settingsItem]}
                you={you}
                names={railNames}
                floating
              />
            )}
            {shape === 'floating' &&
              (nav === 'rail' ? (
                <TouchRail
                  items={items}
                  footerItems={[themesItem, settingsItem]}
                  you={you}
                  named={named}
                  floating
                />
              ) : (
                <TvRail
                  items={items}
                  footerItems={[themesItem, settingsItem]}
                  you={you}
                  names={railNames}
                  floating
                />
              ))}
            <AppLayout>
              <AppLayoutContent
                style={
                  top
                    ? ({
                        // Narrow windows have the bottom bar instead, but a TV's web view may be narrower still.
                        [nav === 'top' ? '--top-bar-wide' : '--top-bar']:
                          TOP_BAR_HEIGHT[topBar],
                      } as React.CSSProperties)
                    : shape === 'floating' && !tvFloating
                      ? ({
                          '--side-bar':
                            FLOAT_GUTTER[nav === 'rail' ? 'touch' : 'tv'][
                              named ? 'named' : 'icons'
                            ],
                        } as React.CSSProperties)
                      : undefined
                }
                className={cn(
                  // A page swiped past the edge mustn't widen the document.
                  touch && 'overflow-x-clip',
                  shape === 'corner' &&
                    (nav === 'rail'
                      ? 'lg:[--top-bar:calc(1rem+3.875rem)]'
                      : '[--top-bar:calc(1.5rem+3.875rem)]'),
                  nav === 'top' && 'lg:[--top-bar:var(--top-bar-wide)]'
                )}
              >
                {shape === 'corner' && (
                  <CornerMenu
                    items={items}
                    footerItems={[themesItem, settingsItem]}
                    you={you}
                    tv={nav === 'tv-rail'}
                  />
                )}
                {top && (
                  <TopTabs
                    style={topBar}
                    names={tabNames === 'shown'}
                    tv={nav === 'tv-top'}
                    items={items}
                    settings={settingsItem}
                    you={you}
                  />
                )}
                <ArtsitePanelHost />
                <VersionPickerProvider>
                  <RemoteTarget />
                  <ReminderHost />
                  <RandomPick />
                  <PlaylistsHost />
                  {currentHost().watchNext && <WatchNextSync />}
                  <ItemMenuHost>
                    <GlideLayers name="page">
                      <PageStack className={page} covered={playing} />
                    </GlideLayers>
                  </ItemMenuHost>
                </VersionPickerProvider>
              </AppLayoutContent>
            </AppLayout>
          </AppLayout>
          {!tvLayout() && (
            <MobileNav
              items={items}
              places={[
                ...(live ? [live] : []),
                ...(downloads ? [downloads] : []),
                activity,
                calendar,
                playlists,
                together,
                ...items.filter(onBar),
              ]}
              menuItems={several ? [settingsItem, switchItem] : [settingsItem]}
              wide={nav === 'bar'}
              named={tabNames === 'shown'}
            />
          )}
          <ConnectionNote />
        </AppSidebarProvider>
      </div>
      {playing && <Outlet />}
      {playback &&
        ('link' in playback ? (
          <LinkPage
            key={playbackKey(playback)}
            text={playback.link}
            name={playback.name}
            startMs={playback.startMs}
            mini={playback.mini}
          />
        ) : (
          <PlayerPage
            key={playbackKey(playback)}
            itemId={playback.itemId}
            sourceId={playback.sourceId}
            startMs={playback.startMs}
            playlist={playback.playlist}
            mini={playback.mini}
          />
        ))}
      <PartyHost />
      <RemoteSheet />
    </>
  );
}

/**
 * Tells the playback which way its page closed, by the history entry it left
 * for: an earlier one is Back.
 */
function usePlayerLeaving() {
  const onPlayer = useChildMatches({
    select: (matches) =>
      /^\/play\/(?!trailer\/)/.test(matches[0]?.pathname ?? ''),
  });
  const index = useRouterState({
    select: (s) => s.location.state.__TSR_index ?? 0,
  });
  const was = React.useRef({ onPlayer, index });
  React.useLayoutEffect(() => {
    const before = was.current;
    was.current = { onPlayer, index };
    if (!before.onPlayer || onPlayer) return;
    leftPlayback(
      index < before.index
        ? 'back'
        : index > before.index
          ? 'forward'
          : 'replace'
    );
  }, [onPlayer, index]);
}

/** What runs while pages are open, and stops while the player is; downloads start nothing new while the mini player plays. */
function PagesWork({
  pathname,
  playing,
}: {
  pathname: string;
  playing: boolean;
}) {
  useDiscordBrowsing(pathname);
  usePendingStops();
  useWebGpuWarmUp();
  useAction('search', () => navigate(to.search()));
  useAction('home', () => navigate(to.home));
  const { updates } = currentHost();
  return (
    <>
      <DownloadRunner paused={playing} />
      {updates && <UpdatePrompt updates={updates} />}
      {usageStatsOffered() && <UsageStats />}
      {packagedTv() && <NewAppNotice />}
    </>
  );
}

function DownloadRunner({ paused }: { paused: boolean }) {
  useDownloadRunner(paused);
  return null;
}

/** How much of the page's left a floating rail keeps clear. */
const FLOAT_GUTTER = {
  touch: {
    named: 'calc(1rem + 4.75rem + 2px + 1rem)',
    icons: 'calc(1rem + 3.75rem + 2px + 1rem)',
  },
  tv: {
    named: 'calc(1.5rem + 14rem + 1.5rem)',
    icons: 'calc(1.5rem + 4rem + 2px + 1.5rem)',
  },
};
