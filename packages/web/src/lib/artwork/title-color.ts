/*
 * A title page's background colour, taken from its artwork's wash tint and
 * kept dark enough that white text still reads on it.
 */

const WHITE = 1;
/** WCAG AA for body text. */
const MIN_CONTRAST = 4.5;
/** How light the page may be, as HSL lightness, before contrast pulls it down. */
const TARGET_LIGHTNESS = 0.34;
const MIN_LIGHTNESS = 0.2;
const MIN_SATURATION = 0.4;
const MAX_SATURATION = 0.64;
const GREY_SATURATION = 0.08;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const hex = ({ r, g, b }: Rgb) =>
  `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

export function parseHex(color: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const linear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance of an sRGB colour, 0–1. */
export function luminance({ r, g, b }: Rgb): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastWithWhite(rgb: Rgb): number {
  return (WHITE + 0.05) / (luminance(rgb) + 0.05);
}

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === R
      ? ((G - B) / d + 6) % 6
      : max === G
        ? (B - R) / d + 2
        : (R - G) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return { r: f(0), g: f(8), b: f(4) };
}

/**
 * A page colour from the artwork's tint. Hue stays, saturation is capped, and
 * lightness is brought to a readable wash. `fallback` is used when the tint
 * cannot be read.
 */
export function pageColorFromTint(tint: string, fallback: string): string {
  const rgb = parseHex(tint);
  const safe = parseHex(fallback) ?? { r: 9, g: 9, b: 11 };
  if (!rgb) return hex(safe);
  const { h, s } = rgbToHsl(rgb);
  const sat =
    s < GREY_SATURATION
      ? 0
      : Math.min(MAX_SATURATION, Math.max(s, MIN_SATURATION));
  let l = TARGET_LIGHTNESS;
  let next = hslToRgb(h, sat, l);
  while (contrastWithWhite(next) < MIN_CONTRAST && l > MIN_LIGHTNESS) {
    l -= 0.01;
    next = hslToRgb(h, sat, l);
  }
  // Stay on the artwork's hue even if the last step is still a little bright.
  if (contrastWithWhite(next) < MIN_CONTRAST) {
    next = hslToRgb(h, sat, MIN_LIGHTNESS);
  }
  if (contrastWithWhite(next) < MIN_CONTRAST) return hex(safe);
  return hex(next);
}

export interface TitlePaint {
  /** Readable base taken from the artwork tint. */
  page: string;
  /** A brighter patch from the lit side of the art. */
  glow: string;
  /** A second patch from the quieter side of the art. */
  wash: string;
  /** The lower page, darker so text stays readable. */
  deep: string;
  /** Blurred artwork, as a CSS `url(...)`. Empty when there is no wash. */
  image: string;
}

const TITLE_VARS = [
  '--title-page',
  '--title-glow',
  '--title-wash',
  '--title-deep',
  '--title-art',
] as const;

function averageRegion(
  data: ArrayLike<number>,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): Rgb {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(width, Math.ceil(x1));
  const bottom = Math.min(height, Math.ceil(y1));
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * width + x) * 4;
      r += data[i] ?? 0;
      g += data[i + 1] ?? 0;
      b += data[i + 2] ?? 0;
      n++;
    }
  }
  if (!n) return { r: 9, g: 9, b: 11 };
  return { r: r / n, g: g / n, b: b / n };
}

function darkenForText(rgb: Rgb, fallback: string): string {
  return pageColorFromTint(hex(rgb), fallback);
}

/**
 * Two colour patches from the wash, plus a darker floor. The wash is already
 * blurred, so these stay soft when they are painted back as a gradient.
 */
export function paletteFromRgba(
  data: ArrayLike<number>,
  width: number,
  height: number,
  tint: string,
  fallback: string
): Omit<TitlePaint, 'image'> {
  const page = pageColorFromTint(tint, fallback);
  const glow = darkenForText(
    averageRegion(data, width, height, width * 0.45, 0, width, height * 0.62),
    page
  );
  const wash = darkenForText(
    averageRegion(data, width, height, 0, height * 0.15, width * 0.62, height),
    page
  );
  const deepRgb = parseHex(page) ?? { r: 9, g: 9, b: 11 };
  const deep = hex({
    r: deepRgb.r * 0.62,
    g: deepRgb.g * 0.62,
    b: deepRgb.b * 0.62,
  });
  return { page, glow, wash, deep };
}

/** Apply the title page colours, or clear them so the theme background returns. */
export function paintTitlePage(paint: TitlePaint | string | null) {
  const root = document.documentElement;
  if (!paint) {
    root.removeAttribute('data-title-tint');
    root.removeAttribute('data-title-slide');
    for (const name of TITLE_VARS) root.style.removeProperty(name);
    return;
  }
  const next =
    typeof paint === 'string'
      ? {
          page: paint,
          glow: paint,
          wash: paint,
          deep: paint,
          image: 'none',
        }
      : paint;
  root.style.setProperty('--title-page', next.page);
  root.style.setProperty('--title-glow', next.glow);
  root.style.setProperty('--title-wash', next.wash);
  root.style.setProperty('--title-deep', next.deep);
  root.style.setProperty('--title-art', next.image || 'none');
  root.setAttribute('data-title-tint', '');
}
