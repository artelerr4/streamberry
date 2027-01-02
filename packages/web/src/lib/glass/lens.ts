/** VitroGlass-calibrated optics, in CSS pixels (1 CSS px ≈ 1 dp in the apps). */
export const GLASS_OPTICS = {
  bevel: 22,
  depth: 36,
  falloff: 1.35,
  dispersion: 0,
  veil: 0.35,
  highlight: 0.8,
  tintAlpha: 0.3,
  rimFloor: 0.11,
  rimWidth: 1.1,
  rimVivid: 0.58,
  lightX: -0.7071,
  lightY: -0.7071,
  glow: 0.03,
} as const;

export const GLASS_STYLES = {
  regular: { blur: 3, saturation: 1, refract: true, veil: 0.35, depth: 36 },
  clear: { blur: 1.5, saturation: 1.1, refract: true, veil: 0.18, depth: 30 },
  frosted: { blur: 16, saturation: 1.45, refract: false, veil: 0.55, depth: 0 },
  off: { blur: 0, saturation: 1, refract: false, veil: 1, depth: 0 },
} as const;

export type GlassLook = keyof typeof GLASS_STYLES;

/** Regular and Clear fall back to Frosted when the rim filter cannot draw. */
export function resolveGlassLook(
  chosen: GlassLook,
  refract: boolean,
  tvFrosted = false
): GlassLook {
  if (chosen === 'off') return 'off';
  if (chosen === 'frosted') return 'frosted';
  if (!refract || tvFrosted) return 'frosted';
  return chosen;
}

/**
 * One sample per device pixel, so a hard edge behind the glass stays smooth
 * instead of stair-stepping when the map is stretched. Bars are small, and
 * Chromium already sends the map with each frame.
 */
export function lensSamples(
  shape: LensShape,
  dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
  tv = false
): number {
  const scale = tv ? 1 : Math.min(Math.max(dpr, 1), 2);
  return Math.max(2, Math.ceil(Math.max(shape.width, shape.height) * scale));
}

export interface LensMap {
  href: string;
  scale: number;
  width: number;
  height: number;
}

export interface LensShape {
  width: number;
  height: number;
  radius: number;
}

const maps = new Map<string, LensMap | null>();

/** Signed distance to a rounded box centred at the origin; negative inside. */
export function roundedRectSdf(
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  radius: number
): number {
  const r = Math.min(radius, halfW, halfH);
  const qx = Math.abs(x) - halfW + r;
  const qy = Math.abs(y) - halfH + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

/** Outward unit normal of the rounded box. */
export function roundedRectNormal(
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  radius: number
): [number, number] {
  const r = Math.min(radius, halfW, halfH);
  const qx = Math.abs(x) - halfW + r;
  const qy = Math.abs(y) - halfH + r;
  const sx = x < 0 ? -1 : 1;
  const sy = y < 0 ? -1 : 1;
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy) || 1;
    return [(qx / len) * sx, (qy / len) * sy];
  }
  return qx > qy ? [sx, 0] : [0, sy];
}

/**
 * How far a rim pixel pulls the content it shows. Vitro draws the sample
 * inward, so the picture bunches toward the edge like a thick lens.
 */
export function rimPull(
  inset: number,
  bevel: number = GLASS_OPTICS.bevel,
  depth: number = GLASS_OPTICS.depth,
  falloff: number = GLASS_OPTICS.falloff
): number {
  if (inset <= 0) return depth;
  const slope = 1 - Math.min(inset / Math.max(bevel, 1), 1);
  return depth * slope ** falloff;
}

/**
 * Rim bend that stays one-to-one. A pull that drops faster than the pixel
 * under it folds a hard edge into a dark notch, which shows up on a phone
 * pill where a poster gap crosses the cap. The bevel uses the shape's short
 * side so the ramp stays gradual, and the depth is capped so the steepest
 * step stays below one pixel.
 */
export function lensProfile(
  shape: LensShape,
  depth: number = GLASS_OPTICS.depth
): { bevel: number; depth: number } {
  const half = Math.min(shape.width, shape.height) / 2;
  // Phone bars are short, so the ramp uses the half-size, capped so a tall
  // panel still keeps the bend on the rim.
  const bevel = Math.min(
    half,
    Math.max(GLASS_OPTICS.bevel, Math.min(half, 32))
  );
  const depthCap = (bevel * 0.9) / GLASS_OPTICS.falloff;
  return { bevel, depth: Math.min(depth, depthCap) };
}

export function lensKey(
  shape: LensShape,
  samples: number,
  depth: number
): string {
  return `${Math.round(shape.width)}x${Math.round(shape.height)}r${Math.round(shape.radius)}s${samples}d${depth}`;
}

export function displacementAt(
  x: number,
  y: number,
  shape: LensShape,
  depth: number = GLASS_OPTICS.depth
): [number, number] {
  const halfW = shape.width / 2;
  const halfH = shape.height / 2;
  const px = x - halfW;
  const py = y - halfH;
  const sd = roundedRectSdf(px, py, halfW, halfH, shape.radius);
  if (sd > 0) return [0, 0];
  const [nx, ny] = roundedRectNormal(px, py, halfW, halfH, shape.radius);
  const profile = lensProfile(shape, depth);
  const pull = rimPull(-sd, profile.bevel, profile.depth);
  return [-nx * pull, -ny * pull];
}

function drawMap(
  shape: LensShape,
  samples: number,
  depth: number
): { data: Uint8ClampedArray; width: number; height: number; scale: number } {
  const scaleDown = Math.min(
    2,
    samples / Math.max(shape.width, shape.height, 1)
  );
  const width = Math.max(2, Math.round(shape.width * scaleDown));
  const height = Math.max(2, Math.round(shape.height * scaleDown));
  const data = new Uint8ClampedArray(width * height * 4);
  let most = 0;
  const moves: [number, number][] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = ((x + 0.5) / width) * shape.width;
      const sy = ((y + 0.5) / height) * shape.height;
      const move = displacementAt(sx, sy, shape, depth);
      moves.push(move);
      most = Math.max(most, Math.abs(move[0]), Math.abs(move[1]));
    }
  }
  const scale = Math.max(1, Math.ceil(most * 2));
  moves.forEach(([dx, dy], i) => {
    data[i * 4] = 127.5 + (dx / scale) * 255;
    data[i * 4 + 1] = 127.5 + (dy / scale) * 255;
    data[i * 4 + 2] = 128;
    data[i * 4 + 3] = 255;
  });
  return { data, width, height, scale };
}

/** A PNG displacement map for `feDisplacementMap`, cached by size and radius. */
export function lensMap(
  shape: LensShape,
  samples = lensSamples(shape),
  depth: number = GLASS_OPTICS.depth
): LensMap | null {
  if (shape.width < 2 || shape.height < 2) return null;
  const key = lensKey(shape, samples, depth);
  if (maps.has(key)) return maps.get(key)!;
  if (typeof document === 'undefined') {
    maps.set(key, null);
    return null;
  }
  const drawn = drawMap(shape, samples, depth);
  const canvas = document.createElement('canvas');
  canvas.width = drawn.width;
  canvas.height = drawn.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    maps.set(key, null);
    return null;
  }
  const image = ctx.createImageData(drawn.width, drawn.height);
  image.data.set(drawn.data);
  ctx.putImageData(image, 0, 0);
  const made = {
    href: canvas.toDataURL(),
    scale: drawn.scale,
    width: drawn.width,
    height: drawn.height,
  };
  maps.set(key, made);
  return made;
}

/** Exposed for tests: the raw displacement bytes, without a canvas. */
export function lensBytes(
  shape: LensShape,
  samples = lensSamples(shape),
  depth: number = GLASS_OPTICS.depth
) {
  return drawMap(shape, samples, depth);
}
