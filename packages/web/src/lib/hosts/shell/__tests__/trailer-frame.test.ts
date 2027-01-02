/* eslint-disable lingui/no-unlocalized-strings -- test names and fixture text */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { VideoFrame } from '@/lib/playback/engine';
import {
  clipFrameToView,
  frameOffscreen,
  nativeTrailerHole,
  seamTrailerHole,
  playerFrameMessage,
  trailerViewportWidth,
  unzoomAppFrame,
} from '../trailer-frame';

const frame: VideoFrame = {
  x: 100,
  y: 40,
  width: 640,
  height: 360,
  draggable: false,
  hidden: false,
  animate: false,
  radius: 8,
  bottomRadius: 8,
  subtitles: false,
};

const here = dirname(fileURLToPath(import.meta.url));

describe('Thiatro hero trailer frame', () => {
  it('leaves a TV frame in layout pixels so native viewportWidth can fit it', () => {
    // Shield reports the 1280 px TV fit as visualViewport.scale 0.75. Applying
    // that on top of native viewportWidth scaling drew every trailer small.
    expect(unzoomAppFrame(frame, { tv: true, zoom: 0.75 })).toEqual(frame);
  });

  it('still undoes a pinch zoom on a phone or tablet', () => {
    expect(unzoomAppFrame(frame, { tv: false, zoom: 2 })).toEqual({
      ...frame,
      x: 200,
      y: 80,
      width: 1280,
      height: 720,
      radius: 16,
      bottomRadius: 16,
    });
  });

  it('sends the laid-out page width so a 1280 px TV layout is not drawn a third too large', () => {
    // Without viewportWidth, MiniPlayer falls back to density: 1280 CSS px
    // across a 960 dp screen is placed 1280/960 = 4/3 too large (zoomed).
    const message = playerFrameMessage(frame, {
      tv: true,
      zoom: 0.75,
      innerWidth: 1280,
    });
    expect(message).toEqual({
      type: 'player-frame',
      frame,
      viewportWidth: 1280,
    });
    expect(trailerViewportWidth(960)).toBe(960);
    const densityFallbackZoom = 1280 / 960;
    expect(densityFallbackZoom).toBeCloseTo(4 / 3);
  });

  it('keeps player.ts sending viewportWidth after an upstream merge', () => {
    const player = readFileSync(join(here, '../player.ts'), 'utf8');
    expect(player).toContain("from './trailer-frame'");
    expect(player).toContain('playerFrameMessage');
    expect(player).toContain('window.innerWidth');
  });

  it('lets a covering trailer video stay wider than the window', () => {
    const preview = readFileSync(
      join(here, '../../../../features/trailers/preview.tsx'),
      'utf8'
    );
    expect(preview).toContain('max-w-none');
    expect(preview).toContain('data-ui="trailer-preview-video"');
  });

  it('clips a hero trailer to the viewport as the page scrolls', () => {
    const hero = { x: 0, y: 0, width: 390, height: 464 };
    const view = { x: 0, y: 0, width: 390, height: 844 };
    expect(clipFrameToView(hero, view)).toEqual(hero);

    // Mid-scroll: the hero has moved up, so only its remaining band shows.
    const scrolled = { x: 0, y: -200, width: 390, height: 464 };
    expect(clipFrameToView(scrolled, view)).toEqual({
      x: 0,
      y: 0,
      width: 390,
      height: 264,
    });

    // Fully offscreen: nothing of the hole is left, so the picture hides.
    const gone = { x: 0, y: -500, width: 390, height: 464 };
    const clipped = clipFrameToView(gone, view);
    expect(clipped.height).toBe(0);
    expect(frameOffscreen(clipped)).toBe(true);
  });

  it('clips a following Tizen frame to the screen and leaves other hosts on the hero box', () => {
    const scrolled = { x: 0, y: -200, width: 390, height: 464 };
    const width = window.innerWidth;
    const height = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 390,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 844,
    });
    try {
      expect(
        nativeTrailerHole(scrolled, { tizen: false, follow: true })
      ).toEqual(scrolled);
      expect(
        nativeTrailerHole(scrolled, { tizen: true, follow: true })
      ).toEqual({
        x: 0,
        y: 0,
        width: 390,
        height: 264,
      });
      expect(
        nativeTrailerHole(scrolled, { tizen: true, follow: false })
      ).toEqual(scrolled);
      // The one-pixel seam must not push a top-edge Tizen frame negative again.
      expect(
        seamTrailerHole({ x: 0, y: 0, width: 390, height: 264 }, true)
      ).toEqual({
        x: 0,
        y: 0,
        width: 390,
        height: 265,
      });
      expect(
        seamTrailerHole({ x: 0, y: -200, width: 390, height: 464 }, false)
      ).toEqual({
        x: -1,
        y: -201,
        width: 392,
        height: 466,
      });
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: width,
      });
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: height,
      });
    }
  });

  it('keeps a following hero trailer on the hero box and hides it once offscreen', () => {
    const preview = readFileSync(
      join(here, '../../../../features/trailers/preview.tsx'),
      'utf8'
    );
    expect(preview).toContain('clipFrameToView');
    expect(preview).toContain('frameOffscreen(clipFrameToView(hole))');
    expect(preview).toContain('follow');
    // Android keeps the hero's size; Tizen gets the visible slice.
    expect(preview).toContain('nativeTrailerHole');
    expect(preview).toContain("currentHost().name === 'tizen'");
    expect(preview).toContain('seamTrailerHole');
    const item = readFileSync(
      join(here, '../../../../app/item/_components/trailer.tsx'),
      'utf8'
    );
    expect(item).toContain('follow');
    expect(item).not.toContain('fixed inset-0 -z-[4]');
    expect(item).not.toContain('setHeroBox');
  });

  it('keeps the title wash painted on see-through app pages', () => {
    const css = readFileSync(
      join(here, '../../../../styles/title-page.css'),
      'utf8'
    );
    expect(css).toContain(
      'html.see-through[data-title-tint]:not(.playing):not([data-title-slide])'
    );
    expect(css).toContain("[data-ui='page-background']");
    expect(css).toContain('display: block !important');
  });

  it('keeps Android MiniPlayer sizing from viewportWidth', () => {
    const mini = readFileSync(
      join(
        here,
        '../../../../../../android/app/src/main/kotlin/io/github/viren070/aiostreams/MiniPlayer.kt'
      ),
      'utf8'
    );
    expect(mini).toContain('viewportWidth');
    expect(mini).toContain('viewWidth / viewportWidth');
  });
});
