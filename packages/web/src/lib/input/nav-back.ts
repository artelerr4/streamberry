import { pageRtl } from '@/lib/direction';
import type { Direction } from './focus';
import { openedFromPage } from './origin';

/** A side a `data-nav-*` mark names; `start` and `end` follow the page's direction. */
export function navSide(value: string | undefined): Direction | undefined {
  if (value === 'start') return pageRtl() ? 'right' : 'left';
  if (value === 'end') return pageRtl() ? 'left' : 'right';
  return value as Direction | undefined;
}

/**
 * From a page the navigation leads to, its entry there, which Back moves onto
 * first; `data-nav-back` marks the way it lies from the page. A page another
 * page opened goes straight back to it.
 */
export function navigationBack(): {
  entry: HTMLElement;
  dir: Direction;
} | null {
  if (openedFromPage()) return null;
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

const FOCUSABLE =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable]';

const beyond = (from: DOMRect, to: DOMRect, dir: Direction) => {
  if (dir === 'left') return to.right <= from.left + 1;
  if (dir === 'right') return to.left >= from.right - 1;
  if (dir === 'up') return to.bottom <= from.top + 1;
  return to.top >= from.bottom - 1;
};

const shown = (el: HTMLElement) =>
  el.getClientRects().length > 0 &&
  !el.matches(':disabled, [tabindex="-1"]') &&
  !el.closest('[inert], [aria-hidden=true], [data-nav=skip]');

/** Another shown control still lies that way inside `root`. */
function focusableBeyond(
  root: Element,
  from: HTMLElement,
  dir: Direction
): boolean {
  const rect = from.getBoundingClientRect();
  for (const el of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el === from || from.contains(el) || el.contains(from) || !shown(el))
      continue;
    if (beyond(rect, el.getBoundingClientRect(), dir)) return true;
  }
  return false;
}

/** A box around focus, or the page, can still scroll that way. */
export function canScrollToward(dir: Direction): boolean {
  const from = document.activeElement;
  const sideways = dir === 'left' || dir === 'right';
  for (
    let box: Element | null =
      from instanceof Element ? from : document.documentElement;
    box;
    box = box.parentElement
  ) {
    const style = getComputedStyle(box);
    const overflow = sideways ? style.overflowX : style.overflowY;
    const page = box === document.documentElement || box === document.body;
    if (!page && !/auto|scroll/.test(overflow)) continue;
    if (sideways) {
      const max = box.scrollWidth - box.clientWidth;
      if (max <= 1) continue;
      const at = Math.abs(box.scrollLeft);
      if (dir === 'left' ? at > 1 : at < max - 1) return true;
    } else {
      const max = box.scrollHeight - box.clientHeight;
      if (max <= 1) continue;
      if (dir === 'up' ? box.scrollTop > 1 : box.scrollTop < max - 1)
        return true;
    }
  }
  const page = document.documentElement;
  if (sideways) {
    const max = page.scrollWidth - page.clientWidth;
    const at = Math.abs(page.scrollLeft);
    return max > 1 && (dir === 'left' ? at > 1 : at < max - 1);
  }
  const max = page.scrollHeight - page.clientHeight;
  return (
    max > 1 && (dir === 'up' ? page.scrollTop > 1 : page.scrollTop < max - 1)
  );
}

/**
 * True only at the start or edge of the current row or region, so a failed
 * arrow does not jump into the navigation while a card, scroll, or neighbour
 * is still available that way.
 */
export function atNavEdge(dir: Direction): boolean {
  if (canScrollToward(dir)) return false;
  const from = document.activeElement;
  if (!(from instanceof HTMLElement) || from === document.body) return true;
  if (from.closest('[data-nav-back]')) return false;
  const row = from.closest('[data-nav-row]');
  if (row && (dir === 'left' || dir === 'right'))
    return !focusableBeyond(row, from, dir);
  const region =
    from.closest('[data-nav-group], [data-page], main') ?? document.body;
  return !focusableBeyond(region, from, dir);
}
