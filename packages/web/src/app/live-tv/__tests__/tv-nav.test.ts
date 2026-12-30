import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/device', () => ({
  tvLayout: () => true,
  touchScreen: () => false,
  useTouchScreen: () => false,
  phone: () => false,
}));

vi.mock('@/lib/hosts', () => ({
  currentHost: () => ({ tv: true }),
}));

import { liveTvChannels, liveTvFocusArea, liveTvTopTarget } from '../tv-nav';

const src = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(join(src, rel), 'utf8');

afterEach(() => {
  document.body.innerHTML = '';
});

function page(html: string) {
  document.body.innerHTML = html;
  return document.querySelector(
    '[data-page]:not([inert]) [data-ui=live-tv], body > [data-ui=live-tv]'
  ) as HTMLElement;
}

describe('Live TV TV focus areas', () => {
  it('treats the guide, list and details as the body, scoped to this page', () => {
    const root = page(`
      <div data-page="settings" inert>
        <div data-ui="live-tv"><div data-ui="guide" id="hidden-guide"></div></div>
      </div>
      <nav data-nav-back="up"><button id="menu-live" aria-current="page">Live TV</button></nav>
      <div data-page="live">
      <div data-ui="live-tv" data-view="guide">
        <header>
          <button data-ui="live-organize" id="organize">Organize</button>
          <div data-name="live-view">
            <button aria-checked="true" id="view-guide">Guide</button>
            <button id="view-list">Channels</button>
          </div>
        </header>
        <div data-ui="live-top"><button id="watch">Watch</button></div>
        <div data-ui="guide" id="guide" tabindex="0"></div>
      </div>
      </div>
    `);

    expect(liveTvFocusArea(root, document.getElementById('guide'))).toBe(
      'body'
    );
    expect(liveTvFocusArea(root, document.getElementById('watch'))).toBe(
      'body'
    );
    expect(liveTvFocusArea(root, document.getElementById('view-guide'))).toBe(
      'top'
    );
    expect(liveTvFocusArea(root, document.getElementById('organize'))).toBe(
      'top'
    );
    expect(liveTvFocusArea(root, document.getElementById('menu-live'))).toBe(
      'menu'
    );
    expect(liveTvFocusArea(root, document.getElementById('hidden-guide'))).toBe(
      'other'
    );
    expect(liveTvTopTarget(root)?.id).toBe('view-guide');
    expect(liveTvChannels(root)?.id).toBe('guide');
  });

  it('falls back to the selected group when Guide/Channels is absent', () => {
    const root = page(`
      <div data-ui="live-tv" data-view="list">
        <div data-name="live-group">
          <button id="fav">Favourites</button>
          <button aria-checked="true" id="all">All channels</button>
        </div>
        <div data-ui="channel-list" id="list" tabindex="0"></div>
      </div>
    `);
    expect(liveTvTopTarget(root)?.id).toBe('all');
    expect(liveTvChannels(root)?.id).toBe('list');
  });
});

describe('Live TV remote Back and D-pad', () => {
  it('handles TV Back on the page with useAction and page-root lookups', () => {
    const pageSrc = read('app/live-tv/page.tsx');
    expect(pageSrc).toMatch(/useAction\(\s*'back'/);
    expect(pageSrc).toContain('liveTvFocusArea(page, at)');
    expect(pageSrc).toContain('root.current');
    expect(pageSrc).toContain('liveTvTopTarget(root.current)');
    expect(pageSrc).toContain('navigationBack()');
    expect(pageSrc).toContain("pick={remote ? 'press' : 'focus'}");
    expect(pageSrc).toContain('liveTvRemote()');
    expect(pageSrc).not.toContain('wideQuery || tvLayout()');
    expect(pageSrc).toContain('liveTvLowestControls');
    expect(pageSrc).toContain('at === target || target.contains(at)');
  });

  it('keeps phone Live TV Back on the shared history fallback', () => {
    const setup = read('components/shell/input-setup.tsx');
    expect(setup).toContain('if (history.canGoBack()) history.back()');
    const pageSrc = read('app/live-tv/page.tsx');
    expect(pageSrc).toContain('remote');
    expect(pageSrc).toContain("pick={remote ? 'press' : 'focus'}");
  });

  it('still lets overlays, the search field and the player take Back first', () => {
    const dispatch = read('lib/input/dispatch.ts');
    expect(dispatch).toContain("if (ids.includes('back') && overlayOpen())");
    const pageSrc = read('app/live-tv/page.tsx');
    expect(pageSrc).toContain('if (isTextField(at) && !onPicker) return false');
    expect(pageSrc).toContain('if (!remote || overlayOpen()) return false');
    expect(pageSrc).toContain('liveTvGroupPicker');
    const player = read('app/player/page.tsx');
    expect(player).toContain("useAction('back', leave)");
  });
});
