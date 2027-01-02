import { describe, expect, it } from 'vitest';
import { resolveGlassLook } from '../lens';

describe('glass look', () => {
  it('keeps Off and Frosted as chosen', () => {
    expect(resolveGlassLook('off', true)).toBe('off');
    expect(resolveGlassLook('frosted', true)).toBe('frosted');
  });

  it('falls Regular and Clear back to Frosted when the rim cannot draw', () => {
    expect(resolveGlassLook('regular', false)).toBe('frosted');
    expect(resolveGlassLook('clear', false)).toBe('frosted');
    expect(resolveGlassLook('regular', true)).toBe('regular');
    expect(resolveGlassLook('clear', true)).toBe('clear');
  });
});
