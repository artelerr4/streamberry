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

/** Apply the title page colour, or clear it so the theme background returns. */
export function paintTitlePage(color: string | null) {
  const root = document.documentElement;
  if (!color) {
    root.removeAttribute('data-title-tint');
    root.style.removeProperty('--title-page');
    return;
  }
  root.style.setProperty('--title-page', color);
  root.setAttribute('data-title-tint', '');
}
