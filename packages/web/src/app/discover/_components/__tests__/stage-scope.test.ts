import { describe, expect, it } from 'vitest';
import { stageCards } from '../tv-grid';

function stage(ids: string[]) {
  const root = document.createElement('div');
  root.dataset.ui = 'discover-stage';
  const grid = document.createElement('div');
  grid.dataset.ui = 'discover-tv-grid';
  for (const id of ids) {
    const card = document.createElement('a');
    card.dataset.ui = 'poster-card';
    card.dataset.itemId = id;
    card.href = '#';
    grid.append(card);
  }
  root.append(grid);
  return root;
}

describe('Discover stage card lookup', () => {
  it('ignores poster cards on a hidden Discover page behind the open one', () => {
    const hidden = stage(['dune', 'batman', 'barbie', 'oppenheimer']);
    hidden.setAttribute('inert', '');
    const open = stage(['breaking-bad', 'severance', 'shogun', 'fallout']);
    document.body.append(hidden, open);

    const visible = stageCards(open);
    expect(visible.map((card) => card.dataset.itemId)).toEqual([
      'breaking-bad',
      'severance',
      'shogun',
      'fallout',
    ]);
    expect(visible.indexOf(visible[0]!)).toBe(0);
    expect(
      document.querySelectorAll(
        '[data-ui="discover-tv-grid"] [data-ui="poster-card"]'
      ).length
    ).toBe(8);

    hidden.remove();
    open.remove();
  });
});
