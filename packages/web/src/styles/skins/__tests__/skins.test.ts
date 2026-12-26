/* eslint-disable lingui/no-unlocalized-strings -- test names and fixture text */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SKIN_LOOKS, THEME_SKINS, skinCss } from '../index';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..');

const FILES = [
  'netflix.css',
  'apple-tv.css',
  'prime-video.css',
  'disney-plus.css',
  'hbo-max.css',
  'globoplay.css',
  'paramount-plus.css',
] as const;

describe('built-in skins', () => {
  it('lists Default and the seven bundled skins', () => {
    expect(THEME_SKINS).toEqual([
      'default',
      'netflix',
      'apple-tv',
      'prime-video',
      'disney-plus',
      'hbo-max',
      'globoplay',
      'paramount-plus',
    ]);
    expect(SKIN_LOOKS.map((look) => look.id)).toEqual([...THEME_SKINS]);
  });

  it('returns no CSS for Default and bundled CSS for every skin', () => {
    expect(skinCss('default')).toBe('');
    for (const file of FILES) {
      const css = readFileSync(join(dir, file), 'utf8');
      expect(css.length).toBeGreaterThan(1000);
      expect(css).toContain('Copyright (c) 2026 Daniel Sterzeck Dian');
      expect(css).toContain('SPDX-License-Identifier: MIT');
    }
  });

  it('keeps every skin offline: no remote stylesheets, fonts or images', () => {
    for (const file of FILES) {
      const css = readFileSync(join(dir, file), 'utf8');
      expect(css).not.toMatch(/@import\b/i);
      const urls = [...css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)].map(
        (match) => match[2]
      );
      for (const url of urls) {
        expect(url.startsWith('data:'), `${file} fetches ${url}`).toBe(true);
      }
    }
  });

  it('ships the upstream MIT licence and the Inter OFL for the Netflix font', () => {
    const licence = readFileSync(join(dir, 'LICENSE'), 'utf8');
    expect(licence).toContain('MIT License');
    expect(licence).toContain('Copyright (c) 2026 Daniel Sterzeck Dian');
    const ofl = readFileSync(join(dir, 'Inter-OFL.txt'), 'utf8');
    expect(ofl).toContain('SIL OPEN FONT LICENSE');
    expect(readFileSync(join(dir, 'netflix.css'), 'utf8')).toContain(
      '@font-face'
    );
  });
});
