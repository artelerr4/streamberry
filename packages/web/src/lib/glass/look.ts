import { currentHost } from '@/lib/hosts';
import { tvLayout } from '@/lib/device';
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
let watching = false;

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
  return resolve(chosen, refract, tvFrosted);
}

export function glassStyle(look: GlassLook) {
  return GLASS_STYLES[look];
}

/**
 * Android TV (Shield) can hitch on a live displacement filter. If frames stay
 * slow, every liquid surface drops to Frosted for the rest of the visit.
 */
export function watchTvGlassJank(): () => void {
  if (watching || tvFrosted || typeof window === 'undefined') return () => {};
  if (!tvLayout() && !currentHost().tv) return () => {};
  watching = true;
  let last = performance.now();
  let slow = 0;
  let frames = 0;
  let raf = 0;
  const tick = (now: number) => {
    const dt = now - last;
    last = now;
    frames++;
    if (dt > 28) slow++;
    else slow = Math.max(0, slow - 1);
    if (frames > 45 && slow >= 12) {
      tvFrosted = true;
      watching = false;
      announce();
      return;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    watching = false;
    cancelAnimationFrame(raf);
  };
}

export function tvGlassForcedFrosted(): boolean {
  return tvFrosted;
}
