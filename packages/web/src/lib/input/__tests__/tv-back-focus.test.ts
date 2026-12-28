import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnyRouter, ParsedLocation } from '@tanstack/react-router';

vi.mock('@/lib/device', () => ({
  tvLayout: () => true,
  touchScreen: () => false,
  useTouchScreen: () => false,
  phone: () => false,
}));

vi.mock('../dispatch', () => ({
  usingKeys: () => true,
  inputCount: () => 0,
}));

import { backOut, focusOn, moveTo } from '../focus';
import { returnFocus } from '../return';

function rects(
  el: HTMLElement,
  box: { left?: number; top?: number; width?: number; height?: number } = {}
) {
  const left = box.left ?? 0;
  const top = box.top ?? 0;
  const width = box.width ?? 80;
  const height = box.height ?? 120;
  el.getClientRects = () => [{ width, height }] as unknown as DOMRectList;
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

function showTree(root: ParentNode = document) {
  for (const el of root.querySelectorAll<HTMLElement>('*')) rects(el);
}

function location(
  key: string,
  pathname: string,
  index: number
): ParsedLocation {
  return {
    href: pathname,
    pathname,
    search: {},
    searchStr: '',
    hash: '',
    state: { __TSR_key: key, __TSR_index: index },
  } as ParsedLocation;
}

function mockRouter() {
  const listeners = new Map<string, Set<(event: never) => void>>();
  const router = {
    subscribe(event: string, fn: (event: never) => void) {
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
      return () => set.delete(fn);
    },
    emit(event: string, payload: unknown) {
      for (const fn of listeners.get(event) ?? []) fn(payload as never);
    },
  };
  return router;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('TV Back restores the card that opened a page', () => {
  it('puts focus back on the poster after returning from a detail route', async () => {
    document.body.innerHTML = `
      <nav data-nav-back="start" data-nav-exit="end">
        <button aria-current="page" id="menu-home">Home</button>
      </nav>
      <main data-page="home">
        <div data-nav-start data-row="movies">
          <a href="#/item/1" id="poster-1">One</a>
          <a href="#/item/2" id="poster-2">Two</a>
        </div>
      </main>
    `;
    showTree();
    const router = mockRouter();
    const stop = returnFocus(router as unknown as AnyRouter);
    const poster = document.getElementById('poster-2') as HTMLElement;
    poster.focus();
    const home = location('home', '/', 0);
    const detail = location('detail', '/item/2', 1);

    router.emit('onBeforeNavigate', { fromLocation: home, toLocation: detail });
    document.body.innerHTML = `
      <nav data-nav-back="start" data-nav-exit="end">
        <button aria-current="page" id="menu-home">Home</button>
      </nav>
      <main data-page="item">
        <button data-nav-start id="play">Play</button>
      </main>
    `;
    showTree();
    (document.getElementById('play') as HTMLElement).focus();
    router.emit('onRendered', { fromLocation: home, toLocation: detail });

    document.body.innerHTML = `
      <nav data-nav-back="start" data-nav-exit="end">
        <button aria-current="page" id="menu-home">Home</button>
      </nav>
      <main data-page="home">
        <div data-nav-start data-row="movies">
          <a href="#/item/1" id="poster-1">One</a>
          <a href="#/item/2" id="poster-2">Two</a>
        </div>
      </main>
    `;
    showTree();
    (document.getElementById('menu-home') as HTMLElement).focus();
    router.emit('onBeforeNavigate', {
      fromLocation: detail,
      toLocation: home,
    });
    router.emit('onRendered', { fromLocation: detail, toLocation: home });

    expect(document.activeElement?.id).toBe('poster-2');
    expect(document.activeElement?.id).not.toBe('menu-home');
    stop();
  });

  it('waits for a catalog card that renders after the route mounts', async () => {
    document.body.innerHTML = `
      <main data-page="home">
        <div data-nav-start data-row="shows">
          <a data-href="#/item/9" id="show-9" role="link" tabindex="0">Show</a>
        </div>
      </main>
    `;
    showTree();
    const router = mockRouter();
    const stop = returnFocus(router as unknown as AnyRouter);
    (document.getElementById('show-9') as HTMLElement).focus();
    const home = location('home', '/', 0);
    const detail = location('show', '/item/9', 1);
    router.emit('onBeforeNavigate', { fromLocation: home, toLocation: detail });

    document.body.innerHTML = `
      <nav data-nav-back="start">
        <button aria-current="page" id="menu-home">Home</button>
      </nav>
      <main data-page="home">
        <div data-nav-start data-row="shows" id="shows"></div>
      </main>
    `;
    showTree();
    (document.getElementById('menu-home') as HTMLElement).focus();
    router.emit('onRendered', { fromLocation: detail, toLocation: home });
    expect(document.activeElement?.id).toBe('menu-home');

    const card = document.createElement('a');
    card.id = 'show-9';
    card.setAttribute('data-href', '#/item/9');
    card.setAttribute('role', 'link');
    card.tabIndex = 0;
    card.textContent = 'Show';
    document.getElementById('shows')!.append(card);
    rects(card);

    await expect
      .poll(() => document.activeElement?.id, { timeout: 1000 })
      .toBe('show-9');
    stop();
  });
});

describe('TV Back leaves the nav menu for the rail item', () => {
  it('returns from the side menu to the poster Left came from', () => {
    document.body.innerHTML = `
      <nav data-ui="tv-rail" data-nav-back="start" data-nav-exit="end">
        <button aria-current="page" id="menu-home">Home</button>
        <button id="menu-settings">Settings</button>
      </nav>
      <main data-page="home">
        <div data-nav-row>
          <a href="#/item/3" id="poster-3">Three</a>
          <a href="#/item/4" id="poster-4">Four</a>
        </div>
      </main>
    `;
    showTree();
    const poster = document.getElementById('poster-3') as HTMLElement;
    const menu = document.getElementById('menu-home') as HTMLElement;
    rects(poster, { left: 120 });
    rects(menu, { left: 0, width: 48, height: 48 });
    focusOn(poster);
    moveTo(menu, 'left');

    expect(document.activeElement?.id).toBe('menu-home');
    expect(backOut()).toBe(true);
    expect(document.activeElement?.id).toBe('poster-3');
    expect(document.activeElement?.id).not.toBe('menu-settings');
  });

  it('returns to the last rail card even if the menu lost its came-from mark', () => {
    document.body.innerHTML = `
      <nav data-nav-back="start" data-nav-exit="end">
        <button aria-current="page" id="menu-home">Home</button>
      </nav>
      <main data-page="home">
        <a href="#/item/5" id="poster-5">Five</a>
      </main>
    `;
    showTree();
    const poster = document.getElementById('poster-5') as HTMLElement;
    const menu = document.getElementById('menu-home') as HTMLElement;
    focusOn(poster);
    menu.focus();

    expect(backOut()).toBe(true);
    expect(document.activeElement?.id).toBe('poster-5');
  });
});
