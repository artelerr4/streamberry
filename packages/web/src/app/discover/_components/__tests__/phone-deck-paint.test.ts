/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const phone = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../phone.tsx'),
  'utf8'
);
const deck = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../deck.ts'),
  'utf8'
);

describe('phone Discover deck paint', () => {
  it('draws the title fade on the same layer as the poster, and only on the front card', () => {
    expect(phone).toContain('linear-gradient(to top, rgba(0,0,0,0.96)');
    expect(phone).toContain('backgroundImage: front');
    expect(phone).toContain("backgroundSize: front ? '100% 58%, cover'");
    expect(phone).toContain('front={role === \'front\'}');
    expect(phone).not.toContain('h-[58%]');
    expect(phone).not.toContain("willChange: 'transform, opacity'");
    expect(phone).not.toContain('showOverlay');
  });

  it('moves cards with 2D transforms', () => {
    expect(deck).toContain('translate(');
    expect(deck).not.toContain('translate3d');
  });
});
