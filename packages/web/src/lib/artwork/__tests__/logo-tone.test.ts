/* eslint-disable lingui/no-unlocalized-strings -- test names and fixture text */
import { describe, expect, it } from 'vitest';
import { logoIsDark } from '../logo-tone';

function pixels(
  samples: Array<[number, number, number, number]>
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(samples.length * 4);
  samples.forEach(([r, g, b, a], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  });
  return data;
}

describe('logo tone', () => {
  it('treats a black wordmark on a clear field as dark', () => {
    expect(
      logoIsDark(
        pixels([
          [0, 0, 0, 0],
          [12, 12, 12, 255],
          [8, 8, 8, 255],
          [0, 0, 0, 0],
        ])
      )
    ).toBe(true);
  });

  it('leaves a light logo alone', () => {
    expect(
      logoIsDark(
        pixels([
          [0, 0, 0, 0],
          [245, 245, 245, 255],
          [230, 236, 255, 255],
        ])
      )
    ).toBe(false);
  });

  it('ignores a fully transparent image', () => {
    expect(logoIsDark(pixels([[0, 0, 0, 0]]))).toBe(false);
  });
});
