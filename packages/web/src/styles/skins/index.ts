import netflixCss from './netflix.css?raw';
import appleTvCss from './apple-tv.css?raw';
import primeVideoCss from './prime-video.css?raw';
import disneyPlusCss from './disney-plus.css?raw';
import hboMaxCss from './hbo-max.css?raw';
import globoplayCss from './globoplay.css?raw';
import paramountPlusCss from './paramount-plus.css?raw';

/** Built-in skins, plus `default` for none. Kept in English as setting values. */
export const THEME_SKINS = [
  'default',
  'netflix',
  'apple-tv',
  'prime-video',
  'disney-plus',
  'hbo-max',
  'globoplay',
  'paramount-plus',
] as const;

export type ThemeSkin = (typeof THEME_SKINS)[number];

export interface SkinLook {
  id: ThemeSkin;
  /** Signature page colour, for the picker swatch. */
  background: string;
  /** Signature accent, for the picker swatch. */
  accent: string;
}

/**
 * Swatches follow each skin's own palette. Default uses Thiatro's colours.
 * The CSS itself is bundled beside this module, so a skin never fetches.
 */
export const SKIN_LOOKS: readonly SkinLook[] = [
  { id: 'default', background: '#09090B', accent: '#FF1818' },
  { id: 'netflix', background: '#141414', accent: '#E50914' },
  { id: 'apple-tv', background: '#1f1f1f', accent: '#ffffff' },
  { id: 'prime-video', background: '#00050d', accent: '#1a98ff' },
  { id: 'disney-plus', background: '#17171b', accent: '#0063e5' },
  { id: 'hbo-max', background: '#000000', accent: '#ffffff' },
  { id: 'globoplay', background: '#0d0d0d', accent: '#fb4a1f' },
  { id: 'paramount-plus', background: '#000000', accent: '#0064ff' },
];

const SKIN_CSS: Record<Exclude<ThemeSkin, 'default'>, string> = {
  netflix: netflixCss,
  'apple-tv': appleTvCss,
  'prime-video': primeVideoCss,
  'disney-plus': disneyPlusCss,
  'hbo-max': hboMaxCss,
  globoplay: globoplayCss,
  'paramount-plus': paramountPlusCss,
};

/** The bundled CSS for a skin, or empty for Default. */
export function skinCss(skin: ThemeSkin): string {
  return skin === 'default' ? '' : SKIN_CSS[skin];
}
