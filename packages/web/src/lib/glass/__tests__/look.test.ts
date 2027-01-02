/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveGlassLook } from '../lens';

const lookSrc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../look.ts'),
  'utf8'
);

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

  it('falls Regular and Clear back to Frosted after TV jank', () => {
    expect(resolveGlassLook('regular', true, true)).toBe('frosted');
    expect(resolveGlassLook('clear', true, true)).toBe('frosted');
    expect(resolveGlassLook('off', true, true)).toBe('off');
    expect(resolveGlassLook('frosted', true, true)).toBe('frosted');
  });

  it('stops the TV jank watcher after its sampling window', () => {
    expect(lookSrc).toContain('frames >= 90');
    expect(lookSrc).toContain('stopWatch = undefined');
  });

  it('logs the resolved look, including the TV Frosted fallback', () => {
    expect(lookSrc).toContain("appLog('info', line, 'glass')");
    expect(lookSrc).toContain('tvFallback=');
    expect(lookSrc).toContain("regular: 'Regular'");
    expect(lookSrc).toContain("clear: 'Clear'");
    expect(lookSrc).toContain("frosted: 'Frosted'");
    expect(lookSrc).toContain("off: 'Off'");
  });
});
