import React from 'react';
import { t } from '@lingui/core/macro';
import type { SidebarItem } from '@aiostreams/ui/shared/sidebar';
import { cn } from '@aiostreams/ui/core/styling';
import { GlassSurface } from '@/components/shell/glass-surface';
import { useScrollAway } from '@/components/shell/page-scroll';
import { currentHost } from '@/lib/hosts';
import { useLive } from '@/lib/live-value';
import { ENTER_CURRENT, NavTab, onBar } from './common';
import { AccountMenu, YouIcon } from './account';

export function MobileNav({
  items,
  places,
  menuItems,
  wide,
  named,
}: {
  items: SidebarItem[];
  places: SidebarItem[];
  menuItems: SidebarItem[];
  /** Shown on wide screens too, in place of the sidebar. */
  wide: boolean;
  named: boolean;
}) {
  const inMenu = [...places.filter((item) => !onBar(item)), ...menuItems].some(
    (item) => item.isCurrent
  );
  const column = useLive(currentHost().statusColumn);
  const shownNames = named && !column;
  // The same height either way, as pages keep the bar's room free.
  const tab = cn(
    'gap-0.5 overflow-visible rounded-full px-0.5 text-[0.65rem] leading-tight',
    shownNames ? 'min-w-0 flex-1 py-1.5' : 'w-12 py-3'
  );
  const nav = React.useRef<HTMLElement>(null);
  const [away, show] = useScrollAway(nav, true);
  const search = items.find((item) => item.id === 'search');
  const tabs = column ? items : items.filter((item) => item.id !== 'search');
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    if (column) {
      root.style.setProperty('--nav-bar', '0px');
      return () => void root.style.removeProperty('--nav-bar');
    }
    const sync = () => {
      const height = nav.current?.getBoundingClientRect().height ?? 0;
      if (height) root.style.setProperty('--nav-bar', `${Math.ceil(height)}px`);
      else root.style.removeProperty('--nav-bar');
    };
    sync();
    const observer = new ResizeObserver(sync);
    if (nav.current) observer.observe(nav.current);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--nav-bar');
    };
  }, [column, shownNames]);
  const tabButton = (item: (typeof items)[number]) => {
    const Icon = item.iconType;
    return (
      <NavTab
        key={item.id}
        data-ui="mobile-nav-item"
        data-shown={onBar(item) || undefined}
        item={item}
        icon={Icon && <Icon className={shownNames ? 'text-xl' : 'text-2xl'} />}
        onClick={item.onClick}
        named={shownNames}
        className={tab}
      />
    );
  };
  return (
    <nav
      ref={nav}
      data-ui="mobile-nav"
      data-names={shownNames ? 'shown' : 'hidden'}
      data-column={column?.side}
      // Phone Back still walks history. A TV with the TV layout off can land
      // here when the wide sidebar is hidden.
      {...(currentHost().tv
        ? {
            'data-nav-enter': ENTER_CURRENT,
            'data-nav-back': column ? 'start' : 'down',
            'data-nav-exit': column ? 'end' : 'up',
          }
        : {})}
      data-away={(!column && away) || undefined}
      onFocus={show}
      style={column ? { width: column.width } : undefined}
      className={cn(
        'pointer-events-none fixed z-40 flex',
        column
          ? cn(
              'inset-y-0 flex-col items-center justify-center',
              column.side === 'left' ? 'left-0' : 'right-0'
            )
          : 'inset-x-0 bottom-0 justify-center px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-1 transition-transform duration-200 ease-out will-change-transform data-[away]:translate-y-full',
        !wide && 'lg:hidden'
      )}
    >
      <div
        className={cn(
          'pointer-events-auto flex min-w-0 max-w-full items-end gap-2.5',
          column && 'flex-col',
          shownNames && !column && 'w-full max-w-md'
        )}
      >
        <GlassSurface
          className={cn(
            'flex min-w-0 items-center gap-0.5 rounded-full px-1.5 py-1.5',
            column && 'flex-col',
            shownNames && !column && 'flex-1'
          )}
        >
          {tabs.map(tabButton)}
          <AccountMenu
            side={column ? (column.side === 'left' ? 'right' : 'left') : 'top'}
            align="end"
            sideOffset={12}
            places={places}
            items={menuItems}
            trigger={
              <NavTab
                data-ui="mobile-nav-item"
                aria-label={t`Account`}
                item={{ id: 'account', name: t`You`, isCurrent: inMenu }}
                icon={<YouIcon />}
                named={shownNames}
                className={tab}
              />
            }
          />
        </GlassSurface>
        {search && !column && (
          <GlassSurface className="flex size-14 flex-none items-center justify-center rounded-full">
            <NavTab
              data-ui="mobile-nav-item"
              data-name="search"
              data-shown
              aria-label={search.name}
              item={search}
              icon={
                search.iconType && (
                  <search.iconType
                    className={shownNames ? 'text-xl' : 'text-2xl'}
                  />
                )
              }
              onClick={search.onClick}
              named={false}
              className="size-12 rounded-full"
            />
          </GlassSurface>
        )}
      </div>
    </nav>
  );
}
