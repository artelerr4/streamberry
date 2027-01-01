/* eslint-disable lingui/no-unlocalized-strings -- test names and fixture text */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { VideoFrame } from '@/lib/playback/engine';
import {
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
