/* eslint-disable lingui/no-unlocalized-strings -- test names and fixture text */
import { describe, expect, it } from 'vitest';
import {
  contrastWithWhite,
  pageColorFromTint,
  paletteFromRgba,
  parseHex,
} from '../title-color';

describe('title page colour', () => {
  it('falls back when the tint is missing', () => {
    expect(pageColorFromTint('', '#1f1f1f')).toBe('#1f1f1f');
    expect(pageColorFromTint('nope', '#09090b')).toBe('#09090b');
  });

  it('keeps a warm tint warm and a cold tint cold', () => {
    const warm = parseHex(pageColorFromTint('#c45a12', '#1f1f1f'))!;
    const cold = parseHex(pageColorFromTint('#1a4f9c', '#1f1f1f'))!;
    expect(warm.r).toBeGreaterThan(warm.b);
    expect(cold.b).toBeGreaterThan(cold.r);
  });

  it('keeps a grey artwork grey', () => {
    const grey = parseHex(pageColorFromTint('#8a8a8a', '#1f1f1f'))!;
    expect(Math.abs(grey.r - grey.g)).toBeLessThan(3);
    expect(Math.abs(grey.g - grey.b)).toBeLessThan(3);
  });

  it('keeps white text readable on the page colour', () => {
    for (const tint of [
      '#ffffff',
      '#f4d03f',
      '#7fdbff',
      '#111111',
      '#c0392b',
    ]) {
      const page = parseHex(pageColorFromTint(tint, '#1f1f1f'))!;
      expect(contrastWithWhite(page)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps a dark tint as a visible wash rather than near-black', () => {
    const warm = parseHex(pageColorFromTint('#3a2208', '#09090b'))!;
    const cold = parseHex(pageColorFromTint('#081828', '#09090b'))!;
    expect(Math.max(warm.r, warm.g, warm.b)).toBeGreaterThan(70);
    expect(Math.max(cold.r, cold.g, cold.b)).toBeGreaterThan(70);
    expect(warm.r).toBeGreaterThan(warm.b);
    expect(cold.b).toBeGreaterThan(cold.r);
  });

  it('takes two colour patches from the wash and a darker floor', () => {
    const width = 4;
    const height = 2;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const warm = x >= 2;
        data[i] = warm ? 196 : 24;
        data[i + 1] = warm ? 92 : 78;
        data[i + 2] = warm ? 28 : 140;
        data[i + 3] = 255;
      }
    }
    const palette = paletteFromRgba(data, width, height, '#3d6a62', '#09090b');
    const glow = parseHex(palette.glow)!;
    const wash = parseHex(palette.wash)!;
    const deep = parseHex(palette.deep)!;
    expect(glow.r).toBeGreaterThan(glow.b);
    expect(wash.b).toBeGreaterThan(wash.r);
    expect(contrastWithWhite(deep)).toBeGreaterThanOrEqual(4.5);
    expect(deep.r + deep.g + deep.b).toBeLessThan(
      parseHex(palette.page)!.r +
        parseHex(palette.page)!.g +
        parseHex(palette.page)!.b
    );
  });
});
