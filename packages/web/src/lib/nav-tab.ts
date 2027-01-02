/** Bottom-bar and rail destinations that own a highlight. */
export type NavTab =
  | 'home'
  | 'discover'
  | 'search'
  | 'favourites'
  | 'live'
  | 'calendar'
  | 'history'
  | 'downloads'
  | 'settings';

/** The tab whose own page this path is, if any. */
export function tabRoot(pathname: string): NavTab | null {
  if (pathname === '/') return 'home';
  if (pathname === '/discover') return 'discover';
  if (pathname.startsWith('/search')) return 'search';
  if (pathname.startsWith('/favourites')) return 'favourites';
  if (pathname.startsWith('/live')) return 'live';
  if (pathname.startsWith('/calendar')) return 'calendar';
  if (pathname.startsWith('/history')) return 'history';
  if (pathname.startsWith('/downloads')) return 'downloads';
  if (pathname.startsWith('/settings')) return 'settings';
  return null;
}

/**
 * Pages opened from a tab, which keep that tab highlighted: a title, a
 * person, a catalog grid, an imported collection.
 */
export function isOverlayPath(pathname: string): boolean {
  return (
    pathname.startsWith('/item/') ||
    pathname.startsWith('/person/') ||
    pathname.startsWith('/discover/') ||
    pathname.startsWith('/library/') ||
    pathname.startsWith('/collections/') ||
    pathname.startsWith('/based-on-you')
  );
}

/** Deep links with no origin: catalog URLs belong to Discover, titles to Home. */
export function defaultTabFor(pathname: string): NavTab {
  const root = tabRoot(pathname);
  if (root) return root;
  if (pathname.startsWith('/discover') || pathname.startsWith('/library'))
    return 'discover';
  if (pathname.startsWith('/search')) return 'search';
  if (pathname.startsWith('/favourites')) return 'favourites';
  if (pathname.startsWith('/live')) return 'live';
  if (pathname.startsWith('/calendar')) return 'calendar';
  if (pathname.startsWith('/history')) return 'history';
  if (pathname.startsWith('/downloads')) return 'downloads';
  if (pathname.startsWith('/settings')) return 'settings';
  return 'home';
}

export function resolveNavTab({
  pathname,
  previousTab,
}: {
  pathname: string;
  previousTab: NavTab | null;
}): NavTab {
  const root = tabRoot(pathname);
  if (root) return root;
  if (isOverlayPath(pathname) && previousTab) return previousTab;
  return defaultTabFor(pathname);
}

/**
 * The highlighted tab for the page on screen. Overlay pages keep the tab
 * they were opened from; Back restores the tab stored for that history entry.
 */
const tabMemory = new Map<number, NavTab>();
let lastNav: { pathname: string; index: number; tab: NavTab } | null = null;

export function useNavTab(pathname: string, index: number): NavTab {
  let tab: NavTab;
  if (!lastNav) {
    tab = resolveNavTab({ pathname, previousTab: null });
  } else if (index < lastNav.index) {
    tab =
      tabMemory.get(index) ?? resolveNavTab({ pathname, previousTab: null });
  } else if (pathname === lastNav.pathname && index === lastNav.index) {
    tab = lastNav.tab;
  } else {
    tab = resolveNavTab({
      pathname,
      previousTab: lastNav.tab,
    });
  }
  tabMemory.set(index, tab);
  lastNav = { pathname, index, tab };
  return tab;
}

/** Test helper: forget remembered tabs between cases. */
export function resetNavTabMemory(): void {
  tabMemory.clear();
  lastNav = null;
}
