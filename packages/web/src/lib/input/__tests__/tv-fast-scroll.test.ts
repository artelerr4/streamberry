/* eslint-disable lingui/no-unlocalized-strings -- unit test names and fixtures */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/device', () => ({
  tvLayout: () => true,
  touchScreen: () => false,
  useTouchScreen: () => false,
  phone: () => false,
}));

vi.mock('@/lib/hosts', () => ({
  currentHost: () => ({ name: 'android-app', tv: true }),
}));

import {
  capMove,
  cappedNet,
  coalesceTvMoves,
  flushTvMoves,
  netMove,
  queueTvMove,
  resetTvMoves,
} from '../coalesce';
import {
  atTopEntry,
  gridColumns,
  gridNeighbor,
  mayEnterTopBar,
  move,
  restoreLost,
  rowNeighbor,
} from '../focus';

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

function showGrid(cols: number, rows: number) {
  const cells: string[] = [];
  for (let i = 0; i < cols * rows; i++)
    cells.push(
      `<div data-cell="${i}"><a href="#/item/${i}" id="c${i}">${i}</a></div>`
    );
  document.body.innerHTML = `
    <nav data-ui="top-tabs" data-nav-back="up" data-nav-pane data-nav-enter='[aria-current="page"]' style="position:absolute">
      <button aria-current="page" id="tab-home">Home</button>
      <button id="tab-crime">Crime</button>
      <button id="tab-calendar">Calendar</button>
    </nav>
    <main data-page="collection">
      <div data-nav-top>
        <button data-nav-start id="hero">Hero</button>
      </div>
      <div data-nav-group data-nav-wrap id="grid">${cells.join('')}</div>
    </main>
  `;
  const grid = document.getElementById('grid')!;
  [...grid.children].forEach((cell, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const link = cell.querySelector('a') as HTMLElement;
    rects(cell as HTMLElement, {
      left: col * 90,
      top: 200 + row * 130,
    });
    rects(link, { left: col * 90, top: 200 + row * 130 });
  });
  rects(document.getElementById('hero') as HTMLElement, { top: 40 });
  for (const id of ['tab-home', 'tab-crime', 'tab-calendar'])
    rects(document.getElementById(id) as HTMLElement, { top: 8, height: 40 });
  rects(document.querySelector('nav') as HTMLElement, {
    top: 0,
    height: 64,
    width: 800,
  });
}

function showRows() {
  document.body.innerHTML = `
    <nav data-ui="top-tabs" data-nav-back="up" data-nav-pane style="position:absolute">
      <button aria-current="page" id="tab-home">Home</button>
    </nav>
    <main data-page="home">
      <section data-ui="hero" data-nav-top>
        <button id="hero">Play</button>
      </section>
      <section data-nav-group>
        <div data-nav-row>
          <a href="#/a" id="r0c0">A</a>
          <a href="#/b" id="r0c1">B</a>
          <a href="#/c" id="r0c2">C</a>
        </div>
      </section>
      <section data-nav-group>
        <div data-nav-row>
          <a href="#/d" id="r1c0">D</a>
          <a href="#/e" id="r1c1">E</a>
        </div>
      </section>
      <section data-nav-group>
        <div data-nav-row>
          <a href="#/f" id="r2c0">F</a>
          <a href="#/g" id="r2c1">G</a>
          <a href="#/h" id="r2c2">H</a>
        </div>
      </section>
    </main>
  `;
  const places: Record<string, { left: number; top: number }> = {
    hero: { left: 40, top: 40 },
    r0c0: { left: 40, top: 220 },
    r0c1: { left: 140, top: 220 },
    r0c2: { left: 240, top: 220 },
    r1c0: { left: 40, top: 380 },
    r1c1: { left: 140, top: 380 },
    r2c0: { left: 40, top: 540 },
    r2c1: { left: 140, top: 540 },
    r2c2: { left: 240, top: 540 },
    'tab-home': { left: 40, top: 8 },
  };
  for (const [id, box] of Object.entries(places))
    rects(document.getElementById(id) as HTMLElement, box);
}

afterEach(() => {
  resetTvMoves();
  document.body.innerHTML = '';
  document.documentElement.dir = 'ltr';
});

describe('TV directional coalescing', () => {
  it('nets opposing presses and caps a burst to a few rows a frame', () => {
    expect(netMove(['down', 'down', 'up', 'down'])).toEqual({ x: 0, y: 2 });
    expect(capMove(0, 10)).toEqual({ x: 0, y: 3 });
    expect(capMove(-9, 0)).toEqual({ x: -4, y: 0 });
    expect(cappedNet(['down', 'down', 'down', 'down', 'down'])).toEqual({
      x: 0,
      y: 3,
      burst: true,
    });
    expect(cappedNet(['up'])).toEqual({ x: 0, y: -1, burst: false });
  });

  it('applies one capped step for a queued burst', async () => {
    expect(coalesceTvMoves()).toBe(true);
    const seen: { dir: string; steps: number; burst: boolean }[] = [];
    for (let i = 0; i < 8; i++)
      queueTvMove('down', (dir, steps, burst) => {
        seen.push({ dir, steps, burst });
        return true;
      });
    flushTvMoves();
    expect(seen).toEqual([{ dir: 'down', steps: 3, burst: true }]);
  });
});

describe('TV grid and row index navigation', () => {
  it('counts collection columns and steps by index', () => {
    showGrid(6, 4);
    const grid = document.getElementById('grid')!;
    expect(gridColumns(grid)).toBe(6);
    const from = document.getElementById('c1') as HTMLElement;
    expect(gridNeighbor(from, 'right')?.id).toBe('c2');
    expect(gridNeighbor(from, 'down')?.id).toBe('c7');
    expect(gridNeighbor(from, 'down', 2)?.id).toBe('c13');
    expect(gridNeighbor(from, 'left')?.id).toBe('c0');
    expect(
      gridNeighbor(document.getElementById('c0') as HTMLElement, 'left')
    ).toBeNull();
  });

  it('follows visual Left and Right in an RTL grid and row', () => {
    document.documentElement.dir = 'rtl';
    showGrid(6, 2);
    const gridFrom = document.getElementById('c1') as HTMLElement;
    expect(gridNeighbor(gridFrom, 'left')?.id).toBe('c2');
    expect(gridNeighbor(gridFrom, 'right')?.id).toBe('c0');
    showRows();
    const rowFrom = document.getElementById('r0c1') as HTMLElement;
    expect(rowNeighbor(rowFrom, 'left')?.id).toBe('r0c2');
    expect(rowNeighbor(rowFrom, 'right')?.id).toBe('r0c0');
    document.documentElement.dir = 'ltr';
  });

  it('moves home rows by the same column', () => {
    showRows();
    const from = document.getElementById('r0c1') as HTMLElement;
    expect(rowNeighbor(from, 'right')?.id).toBe('r0c2');
    expect(rowNeighbor(from, 'down')?.id).toBe('r1c1');
    expect(rowNeighbor(from, 'down', 2)?.id).toBe('r2c1');
    expect(
      rowNeighbor(document.getElementById('r0c0') as HTMLElement, 'up')
    ).toBeNull();
  });
});

describe('TV focus restore', () => {
  it('restores the nearest cell in the same grid row, never the page start', () => {
    showGrid(6, 3);
    const cell = document.getElementById('c8') as HTMLElement;
    cell.focus();
    cell.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    cell.remove();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const restored = restoreLost(document.body);
    expect(restored?.id).toMatch(/^c(6|7|9|10|11)$/);
    expect(restored?.id).not.toBe('hero');
    expect(move('down')).toBe(true);
    expect(document.activeElement?.id).not.toBe('hero');
    expect(document.activeElement?.closest('[data-nav-wrap]')).toBeTruthy();
  });

  it('restores the nearest remaining grid cell, not the first', () => {
    showGrid(6, 3);
    const cell = document.getElementById('c8') as HTMLElement;
    cell.focus();
    cell.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    for (const id of ['c6', 'c7', 'c8', 'c9', 'c10', 'c11'])
      document.getElementById(id)?.remove();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const restored = restoreLost(document.body);
    expect(restored?.id).toMatch(/^c(2|3|4|5|12|13|14|15)$/);
    expect(restored?.id).not.toBe('c0');
    expect(restored?.id).not.toBe('hero');
  });

  it('still finds a remaining cell when the remembered index is past the shortened grid', () => {
    showGrid(6, 4);
    const cell = document.getElementById('c20') as HTMLElement;
    cell.focus();
    cell.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    for (let i = 6; i < 24; i++)
      document.getElementById(`c${i}`)?.closest('[data-cell]')?.remove();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const restored = restoreLost(document.body);
    expect(restored?.id).toMatch(/^c[0-5]$/);
    expect(restored?.id).not.toBe('hero');
  });

  it('does not swallow arrows when the last row has no remaining card', () => {
    showGrid(6, 2);
    const cell = document.getElementById('c8') as HTMLElement;
    cell.focus();
    document.getElementById('grid')!.innerHTML = '';
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(restoreLost(document.body)).toBeNull();
    expect(move('down')).toBe(true);
    expect(document.activeElement?.id).toBe('hero');
  });
});

describe('TV top-bar entry', () => {
  it('treats the absolute top bar as reachable only with a fresh Up from the first row or hero', () => {
    showGrid(6, 3);
    const first = document.getElementById('c2') as HTMLElement;
    const later = document.getElementById('c14') as HTMLElement;
    const hero = document.getElementById('hero') as HTMLElement;
    expect(atTopEntry(first)).toBe(true);
    expect(atTopEntry(later)).toBe(false);
    expect(atTopEntry(hero)).toBe(true);
    expect(mayEnterTopBar(first, 'up', false)).toBe(true);
    expect(mayEnterTopBar(hero, 'up', false)).toBe(true);
    expect(mayEnterTopBar(first, 'up', true)).toBe(false);
    expect(mayEnterTopBar(later, 'up', false)).toBe(false);
    expect(mayEnterTopBar(first, 'down', false)).toBe(false);
  });

  it('does not enter the top bar from a coalesced Up burst', () => {
    showRows();
    const first = document.getElementById('r0c1') as HTMLElement;
    first.focus();
    expect(move('up', true)).toBe(true);
    expect(document.activeElement?.id).not.toBe('tab-home');
    expect(document.activeElement?.closest('[data-ui=top-tabs]')).toBeNull();
  });
});
