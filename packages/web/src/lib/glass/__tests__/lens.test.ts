import { describe, expect, it } from 'vitest';
import {
  GLASS_OPTICS,
  displacementAt,
  lensBytes,
  lensProfile,
  lensSamples,
  rimPull,
  roundedRectSdf,
} from '../lens';

const pill = { width: 320, height: 56, radius: 28 };

describe('liquid glass lens', () => {
  it('keeps the calibrated VitroGlass rim values', () => {
    expect(GLASS_OPTICS.bevel).toBe(22);
    expect(GLASS_OPTICS.depth).toBe(36);
    expect(GLASS_OPTICS.falloff).toBe(1.35);
    expect(GLASS_OPTICS.dispersion).toBe(0);
  });

  it('pulls hardest at the rim and not at all past the bevel', () => {
    expect(rimPull(0)).toBe(36);
    expect(rimPull(11)).toBeGreaterThan(8);
    expect(rimPull(22)).toBe(0);
    expect(rimPull(28)).toBe(0);
    expect(rimPull(0, 14, 32)).toBe(32);
  });

  it('is inside a pill in the middle and outside past the cap', () => {
    expect(roundedRectSdf(0, 0, 160, 28, 28)).toBeLessThan(0);
    expect(roundedRectSdf(170, 0, 160, 28, 28)).toBeGreaterThan(0);
  });

  it('samples inward at the rim so content bunches toward the edge', () => {
    const [dx] = displacementAt(2, 28, pill);
    expect(dx).toBeGreaterThan(0);
    const [cx, cy] = displacementAt(160, 28, pill);
    expect(cx).toBeCloseTo(0);
    expect(cy).toBeCloseTo(0);
  });

  it('keeps a phone pill warp one-to-one along the rim', () => {
    const phone = { width: 292, height: 65, radius: 32.5 };
    const profile = lensProfile(phone);
    expect(profile.bevel).toBeGreaterThan(GLASS_OPTICS.bevel);
    expect(profile.depth).toBeLessThan(GLASS_OPTICS.depth);
    expect(
      (profile.depth * GLASS_OPTICS.falloff) / profile.bevel
    ).toBeLessThanOrEqual(0.9);
    let previous = -Infinity;
    for (let x = 0.5; x < phone.width; x += 0.5) {
      const [dx] = displacementAt(x, phone.height / 2, phone);
      const source = x + dx;
      expect(source).toBeGreaterThan(previous);
      previous = source;
    }
  });

  it('draws one lens sample per device pixel so a rim edge stays smooth', () => {
    expect(lensSamples(pill, 2, false)).toBe(pill.width * 2);
    expect(lensSamples(pill, 3, false)).toBe(pill.width * 2);
    expect(lensSamples(pill, 2, true)).toBe(pill.width);
    const phone = lensBytes(pill, lensSamples(pill, 2, false));
    expect(phone.width).toBe(pill.width * 2);
    expect(phone.height).toBe(pill.height * 2);
  });

  it('encodes a neutral map in the middle of the pill', () => {
    const { data, width, height } = lensBytes(pill, 64);
    const i = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
    expect(data[i]).toBeGreaterThan(120);
    expect(data[i]).toBeLessThan(136);
    expect(data[i + 1]).toBeGreaterThan(120);
    expect(data[i + 1]).toBeLessThan(136);
  });
});
