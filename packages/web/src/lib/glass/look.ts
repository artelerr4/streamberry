/* eslint-disable lingui/no-unlocalized-strings -- glass look logcat diagnostics */
import { currentHost } from '@/lib/hosts';
import { tvLayout } from '@/lib/device';
import { appLog } from '@/lib/hosts/shell/bridge';
import type { GlassSurface } from '@/lib/settings';
import {
  GLASS_STYLES,
  resolveGlassLook as resolve,
  type GlassLook,
} from './lens';

/** Only Chromium and the Thiatro app renderer draw an SVG filter over what's behind an element. */
export const canRefract =
  typeof CSS !== 'undefined' &&
  CSS.supports('backdrop-filter', 'url(#a)') &&
  (!!currentHost().renderer?.active ||
    /(Chrome|Thiatro)\//.test(navigator.userAgent));

const listeners = new Set<() => void>();
let tvFrosted = false;
let watchers = 0;
let stopWatch: (() => void) | undefined;
let loggedLook = '';

const LOOK_NAME: Record<GlassLook, string> = {
  regular: 'Regular',
  clear: 'Clear',
  frosted: 'Frosted',
  off: 'Off',
};

function logGlassLook(
  chosen: GlassSurface,
  look: GlassLook,
  refract: boolean
): void {
  const line = `glass look=${LOOK_NAME[look]} chosen=${LOOK_NAME[chosen]} refract=${refract ? 1 : 0} tvFallback=${tvFrosted ? 1 : 0}`;
  if (line === loggedLook) return;
  loggedLook = line;
  appLog('info', line, 'glass');
}

export function onGlassLookChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce() {
  listeners.forEach((listener) => listener());
}

/** Regular and Clear fall back to Frosted when the rim filter cannot draw, or a TV drops frames. */
export function resolveGlassLook(
  chosen: GlassSurface,
  refract = canRefract
): GlassLook {
  const look = resolve(chosen, refract, tvFrosted);
  logGlassLook(chosen, look, refract);
  return look;
}

export function glassStyle(look: GlassLook) {
  return GLASS_STYLES[look];
}

/**
 * Android TV (Shield) can hitch on a live displacement filter. If frames stay
 * slow, every liquid surface drops to Frosted for the rest of the visit.
 */
export function watchTvGlassJank(): () => void {
  if (tvFrosted || typeof window === 'undefined') return () => {};
  if (!tvLayout() && !currentHost().tv) return () => {};
  watchers++;
  if (!stopWatch) {
    let last = performance.now();
    let slow = 0;
    let frames = 0;
    let raf = 0;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      frames++;
      // 30 Hz panels land near 33 ms; only a hitch past that counts as slow.
      if (dt > 45) slow++;
      else slow = Math.max(0, slow - 1);
      if (frames > 45 && slow >= 12) {
        tvFrosted = true;
        stopWatch = undefined;
        announce();
        return;
      }
      // Sampling ends after this window, hitch or not, so the loop cannot run on.
      if (frames >= 90) {
        stopWatch = undefined;
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    stopWatch = () => cancelAnimationFrame(raf);
  }
  return () => {
    watchers = Math.max(0, watchers - 1);
    if (watchers === 0) {
      stopWatch?.();
      stopWatch = undefined;
    }
  };
}

export function tvGlassForcedFrosted(): boolean {
  return tvFrosted;
}
