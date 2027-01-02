import React from 'react';
import { t } from '@lingui/core/macro';
import type { SidebarItem } from '@aiostreams/ui/shared/sidebar';
import { cn } from '@aiostreams/ui/core/styling';
import { GlassSurface } from '@/components/shell/glass-surface';
import { useScrollAway } from '@/components/shell/page-scroll';
import { androidPhone } from '@/lib/device';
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
  const [menuOpen, setMenuOpen] = React.useState(false);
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
  // One sample per CSS pixel keeps the small, blurred rim smooth without
  // encoding a 4x larger displacement texture on high-density phones.
  const sampleScale = androidPhone() && !column ? 1 : undefined;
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
        item={
          (menuOpen || !onBar(item)) && item.isCurrent
            ? { ...item, isCurrent: false }
            : item
        }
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
      data-phone-bar={(!column && !currentHost().tv) || undefined}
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
          sampleScale={sampleScale}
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
            onOpenChange={setMenuOpen}
            places={places}
            items={menuItems}
            trigger={
              <NavTab
                data-ui="mobile-nav-item"
                aria-label={t`Account`}
                item={{
                  id: 'account',
                  name: t`You`,
                  isCurrent: menuOpen || inMenu,
                }}
                icon={<YouIcon />}
                named={shownNames}
                className={tab}
              />
            }
          />
        </GlassSurface>
        {search && !column && (
          <GlassSurface
            sampleScale={sampleScale}
            data-ui="search-lens"
            className="flex size-14 flex-none items-center justify-center rounded-full"
          >
            <NavTab
              data-ui="mobile-nav-item"
              data-name="search"
              data-shown
              aria-label={search.name}
              item={menuOpen ? { ...search, isCurrent: false } : search}
              icon={
                search.iconType && (
                  <search.iconType
                    className={shownNames ? 'text-xl' : 'text-2xl'}
                  />
                )
              }
              // A second tap must not take focus, push a new history entry
              // and remount the field (which also loses the typed query).
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                const field = document.querySelector<HTMLInputElement>(
                  '[data-page="search"]:not([inert]) input[data-ui="search-input"]'
                );
                if (field) field.focus({ preventScroll: true });
                else search.onClick?.(event);
              }}
              named={false}
              className="size-full justify-center rounded-full"
            />
          </GlassSurface>
        )}
      </div>
    </nav>
  );
}
