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
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Scrolls the first visible search hit into view and focuses its control. */
export function focusFirstSettingHit(root: ParentNode | null): boolean {
  if (!root) return false;
  const item = [
    ...root.querySelectorAll<HTMLElement>(
      '[data-ui=settings-card-item]:not([hidden])'
    ),
  ].find((node) => !node.closest('[hidden]'));
  if (!item) return false;
  item.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  const control =
    item.querySelector<HTMLElement>(FOCUSABLE) ??
    (item.matches(FOCUSABLE) ? item : null);
  control?.focus();
  return !!control;
}
