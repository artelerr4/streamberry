import { tvLayout } from '@/lib/device';

/** A remote on a TV, including a browser with the TV layout turned on. */
export const liveTvRemote = () => tvLayout();

const BODY =
  '[data-ui=channel-list], [data-ui=guide], [data-ui=live-side], [data-ui=live-top], [data-ui=channel-details], [data-ui=programme-details], [data-ui=live-preview]';

const TOP =
  'header, [data-ui=page-header], [data-ui=live-controls], [data-ui=live-organize], [data-ui=live-group-picker], [data-ui=live-day-picker], [data-ui=live-search], [data-ui=live-search-clear], [data-name=live-group], [data-name=live-view]';

const PICKED =
  ':is([aria-selected=true], [aria-checked=true], [data-selected], [data-active])';

export type LiveTvFocusArea = 'body' | 'top' | 'menu' | 'other';

/** Where the remote is, scoped to this Live TV page so a hidden page is ignored. */
export function liveTvFocusArea(
  root: ParentNode,
  el: Element | null
): LiveTvFocusArea {
  if (!(el instanceof Element)) return 'other';
  if (el.closest('[data-nav-back]')) return 'menu';
  if (!root.contains(el)) return 'other';
  if (el.closest(BODY)) return 'body';
  if (el.closest(TOP)) return 'top';
  return 'other';
}

const shown = (el: HTMLElement | null) => !!el && !el.closest('[inert]');

/** The selected Guide/Channels switch, else the group the list is from. */
export function liveTvTopTarget(root: ParentNode): HTMLElement | null {
  const view = root.querySelector<HTMLElement>(
    `[data-name=live-view] ${PICKED}`
  );
  if (shown(view)) return view;
  const group = root.querySelector<HTMLElement>(
    `[data-name=live-group] ${PICKED}`
  );
  if (shown(group)) return group;
  const search = root.querySelector<HTMLElement>('[data-ui=live-search]');
  return shown(search) ? search : null;
}

export function liveTvChannels(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(
    '[data-ui=guide], [data-ui=channel-list]'
  );
}

export function liveTvSelectedGroup(root: ParentNode): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`[data-name=live-group] ${PICKED}`) ??
    root.querySelector<HTMLElement>('[data-ui=live-group-picker]')
  );
}

export function liveTvSearch(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-ui=live-search]');
}

export function liveTvOrganize(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-ui=live-organize]');
}

/** The lowest header row, whose Down returns to the remembered channel. */
export function liveTvLowestControls(root: ParentNode): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>('[data-ui=live-controls]') ??
    root.querySelector<HTMLElement>('[data-name=live-view]') ??
    root.querySelector<HTMLElement>('[data-name=live-group]')
  );
}

export function liveTvGroupPicker(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-ui=live-group-picker]');
}
