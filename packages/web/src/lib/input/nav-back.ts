import { pageRtl } from '@/lib/direction';
import type { Direction } from './focus';

/** A side a `data-nav-*` mark names; `start` and `end` follow the page's direction. */
export function navSide(value: string | undefined): Direction | undefined {
  if (value === 'start') return pageRtl() ? 'right' : 'left';
  if (value === 'end') return pageRtl() ? 'left' : 'right';
  return value as Direction | undefined;
}

/**
 * From a page the navigation leads to, its entry there, which Back moves onto
 * first; `data-nav-back` marks the way it lies from the page.
 */
export function navigationBack(): {
  entry: HTMLElement;
  dir: Direction;
} | null {
  // Narrow windows hide some navigations, and a TV with the TV layout off
  // keeps both a sidebar and a bottom bar in the tree. Take the first that
  // is actually shown and still holds a visible current entry.
  for (const nav of document.querySelectorAll<HTMLElement>('[data-nav-back]')) {
    if (!nav.getClientRects().length) continue;
    const entry = [
      ...nav.querySelectorAll<HTMLElement>(
        '[aria-current=page], [data-nav-origin]'
      ),
    ].find((el) => el.getClientRects().length);
    if (!entry || nav.contains(document.activeElement)) continue;
    const dir = navSide(nav.dataset.navBack);
    if (dir) return { entry, dir };
  }
  return null;
}
