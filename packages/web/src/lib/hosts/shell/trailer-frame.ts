import type { VideoFrame } from '@/lib/playback/engine';
import type { Box } from '@/lib/playback/video-hole';

/**
 * Thiatro-specific trailer placement for the apps' mini player.
 *
 * A TV lays the page out at 1280 px and fits that to the screen (`lib/tv.ts`).
 * Android's MiniPlayer sizes the native picture from `viewportWidth`; without
 * it the picture falls back to density and a 1280 px layout on a 960 dp screen
 * is drawn a third too large — the hero trailer looks zoomed and cropped.
 *
 * Upstream AIOStreams `player.ts` does not send `viewportWidth` and always
 * multiplies by `visualViewport.scale`. A content merge that takes that file
 * wholesale drops this fix (as `4acef86` did). Keep this module, and keep
 * `player.ts` calling it, when merging upstream.
 */

/** CSS pixels of the laid-out page, sent with every `player-frame`. */
export function trailerViewportWidth(
  innerWidth = typeof window === 'undefined' ? 0 : window.innerWidth
): number {
  return innerWidth;
}

/**
 * In the app's own measure: a pinch zoom scales the page, and a TV lays the
 * page out zoomed to fit its width, which the app's pixels don't follow.
 * Android's WebView reports that fit as a visual viewport scale of 1, so the
 * layout's width goes along (as `viewportWidth`) for the app to compare with
 * its own.
 */
export function unzoomAppFrame(
  frame: VideoFrame,
  options: { tv: boolean; zoom: number }
): VideoFrame {
  // A TV's fit of its 1280 px layout to the screen is already undone natively
  // through `viewportWidth`; counting `visualViewport.scale` too (a Shield
  // reports that fit as 0.75) shrank every trailer to three quarters.
  if (options.tv) return frame;
  const zoom = options.zoom;
  if (zoom === 1) return frame;
  return {
    ...frame,
    x: frame.x * zoom,
    y: frame.y * zoom,
    width: frame.width * zoom,
    height: frame.height * zoom,
    radius: frame.radius * zoom,
    bottomRadius: frame.bottomRadius * zoom,
  };
}

/** The visible part of `box` inside `view`, or an empty box when none is left. */
export function clipFrameToView(
  box: Box,
  view: Box = {
    x: 0,
    y: 0,
    width: typeof window === 'undefined' ? 0 : window.innerWidth,
    height: typeof window === 'undefined' ? 0 : window.innerHeight,
  }
): Box {
  const x = Math.max(box.x, view.x);
  const y = Math.max(box.y, view.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(box.x + box.width, view.x + view.width) - x),
    height: Math.max(0, Math.min(box.y + box.height, view.y + view.height) - y),
  };
}

/** True when a clipped trailer hole has nothing left on screen. */
export function frameOffscreen(box: Box): boolean {
  return box.width < 1 || box.height < 1;
}

/**
 * The rect a native player should draw. Android and most TVs can move the
 * full hero box above the screen. Tizen's AVPlay clamps a negative rect back
 * onto the screen at full height, so a following trailer there uses the
 * visible slice instead.
 */
export function nativeTrailerHole(
  hole: Box,
  options: { tizen: boolean; follow: boolean }
): Box {
  return options.tizen && options.follow ? clipFrameToView(hole) : hole;
}

/** A pixel past the hole, so rounding never leaves a seam. Tizen cannot take a negative edge. */
export function seamTrailerHole(hole: Box, tizen: boolean): Box {
  const seam = {
    x: hole.x - 1,
    y: hole.y - 1,
    width: hole.width + 2,
    height: hole.height + 2,
  };
  return tizen ? clipFrameToView(seam) : seam;
}

/** The `player-frame` message the Android mini player uses to fill its spot. */
export function playerFrameMessage(
  frame: VideoFrame | null,
  options: { tv: boolean; zoom: number; innerWidth: number }
): {
  type: 'player-frame';
  frame: VideoFrame | null;
  viewportWidth: number;
} {
  return {
    type: 'player-frame',
    frame: frame && unzoomAppFrame(frame, options),
    viewportWidth: trailerViewportWidth(options.innerWidth),
  };
}
