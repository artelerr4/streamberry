import React from 'react';
import { cn } from '@aiostreams/ui/core/styling';
import { tvLayout } from '@/lib/device';
import { lensMap, lensSamples, type LensShape } from '@/lib/glass/lens';
import {
  canRefract,
  glassStyle,
  onGlassLookChange,
  resolveGlassLook,
  tvGlassForcedFrosted,
  watchTvGlassJank,
} from '@/lib/glass/look';
import { onPageBusy, pageBusy } from '@/lib/page-busy';
import { settings, useSetting } from '@/lib/settings';

export { canRefract };

function endSize(el: HTMLElement): { width: number; height: number } | null {
  let width: number | undefined;
  let height: number | undefined;
  for (const animation of el.getAnimations()) {
    if (!(animation.effect instanceof KeyframeEffect)) continue;
    const end = animation.effect.getKeyframes().at(-1);
    if (typeof end?.width === 'string') width = parseFloat(end.width);
    if (typeof end?.height === 'string') height = parseFloat(end.height);
  }
  if (width === undefined && height === undefined) return null;
  return {
    width: Math.round(width ?? el.offsetWidth),
    height: Math.round(height ?? el.offsetHeight),
  };
}

const sameShape = (a: LensShape, b: LensShape) =>
  a.width === b.width && a.height === b.height && a.radius === b.radius;

function useResolvedLook() {
  const [chosen] = useSetting(settings.theme.glassSurface);
  const [, bump] = React.useState(0);
  React.useEffect(() => onGlassLookChange(() => bump((n) => n + 1)), []);
  const look = resolveGlassLook(chosen);
  React.useEffect(() => {
    if (look !== 'regular' && look !== 'clear') return;
    return watchTvGlassJank();
  }, [look]);
  return look;
}

/**
 * What a navigation bar sits on: the app's own background, frosted glass, or
 * liquid glass with a bending rim where the engine can draw it.
 */
export const GlassSurface = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { sampleScale?: number }
>(function GlassSurface(
  { className, style, children, sampleScale, ...props },
  outer
) {
  const look = useResolvedLook();
  const optics = glassStyle(look);
  const liquid = optics.refract && canRefract && !tvGlassForcedFrosted();
  const busy = React.useSyncExternalStore(onPageBusy, pageBusy, () => false);
  const inner = React.useRef<HTMLDivElement>(null);
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      inner.current = node;
      if (typeof outer === 'function') outer(node);
      else if (outer) outer.current = node;
    },
    [outer]
  );
  const [shape, setShape] = React.useState<LensShape>();
  const id = `lens-${React.useId().replace(/[^\w-]/g, '')}`;
  React.useLayoutEffect(() => {
    const el = inner.current;
    if (!liquid || !el) {
      setShape(undefined);
      return;
    }
    const measure = () => {
      const end = endSize(el);
      const next = {
        width: end?.width ?? Math.ceil(el.getBoundingClientRect().width),
        height: end?.height ?? Math.ceil(el.getBoundingClientRect().height),
        radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0,
      };
      setShape((was) => (was && sameShape(was, next) ? was : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [liquid]);
  const samples = shape ? lensSamples(shape, sampleScale, tvLayout()) : 0;
  const map =
    liquid && shape?.width && shape.height
      ? lensMap(shape, samples, optics.depth)
      : null;
  const pad = map ? Math.ceil(optics.depth) : 0;
  const filter =
    look === 'off'
      ? undefined
      : map && !busy
        ? `blur(${optics.blur}px) saturate(${optics.saturation}) url(#${id})`
        : `blur(${optics.blur}px) saturate(${optics.saturation})`;
  return (
    <div
      ref={setRef}
      data-surface={look}
      className={cn('glass-surface', className)}
      style={
        filter
          ? {
              ...style,
              backdropFilter: filter,
              WebkitBackdropFilter: filter,
            }
          : style
      }
      {...props}
    >
      {map && shape && (
        <svg
          aria-hidden
          className="pointer-events-none absolute overflow-hidden"
          width="0"
          height="0"
        >
          <filter
            id={id}
            filterUnits="userSpaceOnUse"
            primitiveUnits="userSpaceOnUse"
            x={-pad}
            y={-pad}
            width={shape.width + pad * 2}
            height={shape.height + pad * 2}
            colorInterpolationFilters="sRGB"
          >
            <feImage
              href={map.href}
              x="0"
              y="0"
              width={shape.width}
              height={shape.height}
              preserveAspectRatio="none"
              result="bend"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="bend"
              scale={map.scale}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </svg>
      )}
      {children}
    </div>
  );
});
