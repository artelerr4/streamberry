const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const searchWords = (query: string): string[] =>
  fold(query).split(/\s+/).filter(Boolean);

export const hasWords = (
  text: string | null | undefined,
  words: readonly string[]
) => {
  const folded = fold(text ?? '');
  return words.every((word) => folded.includes(word));
};

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const hidden = (node: HTMLElement) =>
  !!node.closest('[hidden], [inert]') ||
  node.hidden ||
  node.getAttribute('aria-hidden') === 'true';

const usable = (control: HTMLElement) => {
  if (hidden(control)) return false;
  if (control instanceof HTMLInputElement && control.type === 'file')
    return false;
  const style = control.ownerDocument.defaultView?.getComputedStyle(control);
  return !style || (style.display !== 'none' && style.visibility !== 'hidden');
};

const controlIn = (item: HTMLElement) => {
  const controls = [...item.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    usable
  );
  // An Advanced row starts with its disclosure; the match is the control after it.
  // Select and Combobox triggers also set aria-expanded, so only that disclosure is skipped.
  if (
    controls[0]?.getAttribute('data-ui') === 'settings-advanced' &&
    controls.length > 1
  )
    return controls[1];
  return controls[0];
};

/** Scrolls the first visible search hit into view and focuses its control. */
export function focusFirstSettingHit(root: ParentNode | null): boolean {
  if (!root) return false;
  for (const item of root.querySelectorAll<HTMLElement>(
    '[data-ui=settings-card-item]'
  )) {
    if (item.hidden || hidden(item) || !item.textContent?.trim()) continue;
    const control = controlIn(item);
    if (!control) continue;
    item.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    control.focus();
    return true;
  }
  return false;
}

export function focusSettingItem(item: HTMLElement): boolean {
  const control = controlIn(item);
  if (!control) return false;
  item.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  control.focus();
  return true;
}
