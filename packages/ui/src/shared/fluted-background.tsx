import React from 'react';

export const FLUTED_BACKGROUND_KEY = 'thiatro-fluted-background';
const CHANGE_EVENT = 'thiatro:fluted-background';

/** On unless this device turned it off. */
export function flutedBackgroundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(FLUTED_BACKGROUND_KEY);
    return raw !== 'false' && raw !== 'off';
  } catch {
    return true;
  }
}

export function setFlutedBackgroundEnabled(on: boolean) {
  try {
    if (on) localStorage.removeItem(FLUTED_BACKGROUND_KEY);
    else localStorage.setItem(FLUTED_BACKGROUND_KEY, 'false');
  } catch {
    // Storage blocked: keep the default.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useFlutedBackground(): [boolean, (on: boolean) => void] {
  const on = React.useSyncExternalStore(
    (cb) => {
      window.addEventListener(CHANGE_EVENT, cb);
      window.addEventListener('storage', cb);
      return () => {
        window.removeEventListener(CHANGE_EVENT, cb);
        window.removeEventListener('storage', cb);
      };
    },
    flutedBackgroundEnabled,
    () => true
  );
  return [on, setFlutedBackgroundEnabled];
}

const RIBS = 30;

/**
 * A dark fluted-glass backdrop: ~30 vertical ribbed glass columns with a slow
 * wave of cool slate light drifting behind them. Drawn small and scaled up by
 * the browser, so it stays cheap; still when reduced motion is asked for.
 */
export function FlutedBackground({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let last = 0;
    let t = 0;
    const start = performance.now();

    const resize = () => {
      const w = Math.max(160, Math.round(window.innerWidth / 3));
      const h = Math.max(90, Math.round(window.innerHeight / 3));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const draw = (time: number) => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, w, h);

      // The wave behind the glass: soft bands of slate-blue light that drift
      // sideways and swell, built from whole cycles so the loop is seamless.
      const TAU = Math.PI * 2;
      const cols = 90;
      for (let i = 0; i < cols; i++) {
        const x = (i / cols) * w;
        const u = i / cols;
        const a =
          0.5 +
          0.5 *
            Math.sin(TAU * (u * 2 - time * 0.035) +
              1.2 * Math.sin(TAU * (u * 1 + time * 0.02)));
        const b =
          0.5 +
          0.5 * Math.sin(TAU * (u * 3 + time * 0.021) + 0.8 * Math.cos(TAU * time * 0.013));
        const glow = Math.pow(a, 2.2) * 0.75 + Math.pow(b, 3) * 0.35;
        const g = ctx.createLinearGradient(0, 0, 0, h);
        const top = 0.05 + 0.1 * glow;
        const mid = 0.08 + 0.34 * glow;
        g.addColorStop(0, `rgba(150, 172, 210, ${top.toFixed(3)})`);
        g.addColorStop(0.55, `rgba(128, 150, 190, ${mid.toFixed(3)})`);
        g.addColorStop(1, `rgba(70, 84, 112, ${(0.04 + 0.16 * glow).toFixed(3)})`);
        ctx.fillStyle = g;
        ctx.fillRect(x, 0, w / cols + 1, h);
      }

      // A broad, slow sheen crossing the whole pane.
      const sx = ((time * 0.02) % 1) * w * 2 - w * 0.5;
      const sheen = ctx.createLinearGradient(sx - w * 0.4, 0, sx + w * 0.4, h);
      sheen.addColorStop(0, 'rgba(200, 214, 236, 0)');
      sheen.addColorStop(0.5, 'rgba(200, 214, 236, 0.07)');
      sheen.addColorStop(1, 'rgba(200, 214, 236, 0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, w, h);

      // The fluted ribs: each column is a half-cylinder lens, bright on its
      // lit edge, falling into a dark seam at the next.
      const rw = w / RIBS;
      for (let r = 0; r < RIBS; r++) {
        const x = r * rw;
        const rib = ctx.createLinearGradient(x, 0, x + rw, 0);
        rib.addColorStop(0, 'rgba(226, 234, 248, 0.16)');
        rib.addColorStop(0.08, 'rgba(200, 214, 236, 0.07)');
        rib.addColorStop(0.35, 'rgba(9, 9, 11, 0.02)');
        rib.addColorStop(0.7, 'rgba(9, 9, 11, 0.22)');
        rib.addColorStop(0.93, 'rgba(0, 0, 0, 0.48)');
        rib.addColorStop(1, 'rgba(214, 226, 244, 0.10)');
        ctx.fillStyle = rib;
        ctx.fillRect(x, 0, rw + 0.5, h);
      }

      // Keep it dark: an obsidian veil so text and cards stay crisp.
      ctx.fillStyle = 'rgba(9, 9, 11, 0.42)';
      ctx.fillRect(0, 0, w, h);
      const vignette = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.3,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.75
      );
      vignette.addColorStop(0, 'rgba(9, 9, 11, 0)');
      vignette.addColorStop(1, 'rgba(9, 9, 11, 0.45)');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, w, h);
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden || now - last < 1000 / 30) return;
      last = now;
      t = (now - start) / 1000;
      draw(t);
    };

    const run = () => {
      cancelAnimationFrame(raf);
      resize();
      if (reduce.matches) draw(0);
      else raf = requestAnimationFrame(frame);
    };
    const onResize = () => {
      resize();
      if (reduce.matches) draw(0);
    };
    run();
    window.addEventListener('resize', onResize);
    reduce.addEventListener('change', run);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      reduce.removeEventListener('change', run);
    };
  }, []);
  return (
    <canvas
      ref={ref}
      aria-hidden
      data-ui="fluted-background"
      className={className}
      style={style}
    />
  );
}
