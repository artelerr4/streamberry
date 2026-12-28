import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { atNavEdge, navigationBack } from '../nav-back';

const src = join(dirname(fileURLToPath(import.meta.url)), '../../..');

const read = (rel: string) => readFileSync(join(src, rel), 'utf8');

function rects(
  el: HTMLElement,
  shown: boolean,
  box: { left?: number; top?: number; width?: number; height?: number } = {}
) {
  const left = box.left ?? 0;
  const top = box.top ?? 0;
  const width = shown ? (box.width ?? 40) : 0;
  const height = shown ? (box.height ?? 40) : 0;
  el.getClientRects = () =>
    (shown ? [{ width, height }] : []) as unknown as DOMRectList;
  el.getBoundingClientRect = () =>
    ({
      x: left,
      y: top,
      top,
      left,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    }) as DOMRect;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('TV navigation Back and D-pad', () => {
  it('skips a hidden sidebar and focuses the visible current entry', () => {
    document.body.innerHTML = `
      <aside data-nav-back="start" id="side">
        <button aria-current="page" id="side-home">Home</button>
      </aside>
      <nav data-nav-back="down" id="bar">
        <button aria-current="page" id="bar-home">Home</button>
      </nav>
      <main><button id="poster">Poster</button></main>
    `;
    const side = document.getElementById('side') as HTMLElement;
    const bar = document.getElementById('bar') as HTMLElement;
    const sideHome = document.getElementById('side-home') as HTMLElement;
    const barHome = document.getElementById('bar-home') as HTMLElement;
    rects(side, false);
    rects(sideHome, false);
    rects(bar, true);
    rects(barHome, true);
    document.getElementById('poster')!.focus();

    const back = navigationBack();
    expect(back?.entry.id).toBe('bar-home');
    expect(back?.dir).toBe('down');
  });

  it('returns the side menu entry a Left press can land on', () => {
    document.body.innerHTML = `
      <aside data-nav-back="start">
        <button aria-current="page" id="home">Home</button>
      </aside>
      <main><button id="poster">Poster</button></main>
    `;
    const nav = document.querySelector('aside') as HTMLElement;
    const home = document.getElementById('home') as HTMLElement;
    rects(nav, true);
    rects(home, true);
    document.getElementById('poster')!.focus();

    const back = navigationBack();
    expect(back?.entry.id).toBe('home');
    expect(back?.dir).toBe('left');
  });

  it('leaves Back alone once focus is already in the menu', () => {
    document.body.innerHTML = `
      <aside data-nav-back="start">
        <button aria-current="page" id="home">Home</button>
      </aside>
    `;
    const nav = document.querySelector('aside') as HTMLElement;
    const home = document.getElementById('home') as HTMLElement;
    rects(nav, true);
    rects(home, true);
    home.focus();

    expect(navigationBack()).toBeNull();
  });

  it('does not treat a failed Left in the middle of a row as the side-menu edge', () => {
    document.body.innerHTML = `
      <aside data-nav-back="start">
        <button aria-current="page" id="home">Home</button>
      </aside>
      <main data-page="home">
        <div data-nav-row>
          <button id="first">First</button>
          <button id="second">Second</button>
        </div>
      </main>
    `;
    const nav = document.querySelector('aside') as HTMLElement;
    const home = document.getElementById('home') as HTMLElement;
    const first = document.getElementById('first') as HTMLElement;
    const second = document.getElementById('second') as HTMLElement;
    rects(nav, true, { left: 0 });
    rects(home, true, { left: 0 });
    rects(first, true, { left: 80 });
    rects(second, true, { left: 140 });
    second.focus();

    expect(atNavEdge('left')).toBe(false);
  });

  it('allows a Left jump only from the first card of a row', () => {
    document.body.innerHTML = `
      <aside data-nav-back="start">
        <button aria-current="page" id="home">Home</button>
      </aside>
      <main data-page="home">
        <div data-nav-row>
          <button id="first">First</button>
          <button id="second">Second</button>
        </div>
      </main>
    `;
    const nav = document.querySelector('aside') as HTMLElement;
    const home = document.getElementById('home') as HTMLElement;
    const first = document.getElementById('first') as HTMLElement;
    const second = document.getElementById('second') as HTMLElement;
    rects(nav, true, { left: 0 });
    rects(home, true, { left: 0 });
    rects(first, true, { left: 80 });
    rects(second, true, { left: 140 });
    first.focus();

    expect(atNavEdge('left')).toBe(true);
  });

  it('does not treat a failed Down as the bottom-bar edge while the page can scroll', () => {
    document.body.innerHTML = `
      <nav data-nav-back="down">
        <button aria-current="page" id="bar-home">Home</button>
      </nav>
      <main data-page="home"><button id="poster">Poster</button></main>
    `;
    const bar = document.querySelector('nav') as HTMLElement;
    const barHome = document.getElementById('bar-home') as HTMLElement;
    const poster = document.getElementById('poster') as HTMLElement;
    rects(bar, true, { top: 680 });
    rects(barHome, true, { top: 680 });
    rects(poster, true, { top: 200 });
    poster.focus();
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 2000,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      value: 720,
    });
    document.documentElement.scrollTop = 0;

    expect(atNavEdge('down')).toBe(false);
  });
});

describe('phone layout stays unchanged', () => {
  it('keeps Home rows on the shared start inset only from the large breakpoint', () => {
    const home = read('app/home/page.tsx');
    expect(home).toContain('px-4');
    expect(home).toContain('lg:ps-[var(--page-start,0px)]');
    expect(home).not.toMatch(/lg:ps-0/);
  });

  it('marks the phone bottom bar for Back only on a TV host', () => {
    const mobile = read('components/shell/nav/mobile-nav.tsx');
    expect(mobile).toContain('currentHost().tv');
    expect(mobile).toContain("'data-nav-back'");
  });

  it('marks the desktop sidebar for Back only on a TV host', () => {
    const layout = read('components/shell/layout.tsx');
    expect(layout).toContain('currentHost().tv');
    expect(layout).toContain("'data-nav-back': 'start'");
  });

  it('sends a TV remote Left or Back to the menu without changing phone Back', () => {
    const setup = read('components/shell/input-setup.tsx');
    expect(setup).toContain(
      'currentHost().tv && !dialogOpen() && focusNavToward'
    );
    expect(setup).toContain('currentHost().tv && !onHome()');
    expect(setup).toContain('if (history.canGoBack()) history.back()');
    expect(setup).toContain(
      'if (!history.canGoBack() && towardNavigation()) return true;'
    );
    expect(setup.indexOf('scrollStep(dir)')).toBeLessThan(
      setup.indexOf('focusNavToward(dir)')
    );
  });

  it('replaces onto Home so the TV fallback does not push history', () => {
    const setup = read('components/shell/input-setup.tsx');
    expect(setup).toContain('navigate(to.home, { replace: true })');
    expect(setup).not.toMatch(/navigate\(to\.home\);/);
  });
});
