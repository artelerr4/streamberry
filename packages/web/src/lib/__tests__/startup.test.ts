/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  STARTUP_LIMIT_MS,
  STARTUP_MS,
  STARTUP_SESSION_KEY,
  STARTUP_SETTING_KEY,
  playbackAppLink,
  playbackDeepLink,
  shouldPlayStartup,
  startupAnimationOn,
} from '../startup';

const html = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../index.html'),
  'utf8'
);

describe('startup animation', () => {
  it('plays on a cold start when the setting is on', () => {
    expect(
      shouldPlayStartup({
        seen: false,
        enabled: true,
        reducedMotion: false,
        playback: false,
      })
    ).toBe(true);
  });

  it('skips a resume, reload, reduced motion, the setting, and playback links', () => {
    const base = {
      seen: false,
      enabled: true,
      reducedMotion: false,
      playback: false,
    };
    expect(shouldPlayStartup({ ...base, seen: true })).toBe(false);
    expect(shouldPlayStartup({ ...base, enabled: false })).toBe(false);
    expect(shouldPlayStartup({ ...base, reducedMotion: true })).toBe(false);
    expect(shouldPlayStartup({ ...base, playback: true })).toBe(false);
  });

  it('treats a missing setting as on, and only JSON false as off', () => {
    expect(startupAnimationOn(null)).toBe(true);
    expect(startupAnimationOn('true')).toBe(true);
    expect(startupAnimationOn('false')).toBe(false);
    expect(startupAnimationOn('nope')).toBe(true);
  });

  it('recognises playback hashes and paths', () => {
    expect(playbackDeepLink('https://app/#/play/abc')).toBe(true);
    expect(playbackDeepLink('https://app/#/play/trailer/abc')).toBe(true);
    expect(playbackDeepLink('https://app/#/play/link?url=x')).toBe(true);
    expect(playbackDeepLink('https://app/web/#/')).toBe(false);
    expect(playbackDeepLink('https://app/#/item/abc')).toBe(false);
  });

  it('recognises playback app links', () => {
    expect(playbackAppLink('thiatro://play/abc?server=http://s')).toBe(true);
    expect(playbackAppLink('thiatro://open?url=https://v')).toBe(true);
    expect(playbackAppLink('thiatro://item/abc')).toBe(false);
  });

  it('keeps the splash page in step with the same keys and limits', () => {
    expect(html).toContain(STARTUP_SETTING_KEY);
    expect(html).toContain(STARTUP_SESSION_KEY);
    expect(html).toContain('var PLAY_MS = 2200');
    expect(html).toContain('var EXIT_MS = 700');
    expect(html).toContain(String(STARTUP_LIMIT_MS));
    expect(STARTUP_MS).toBe(2900);
    expect(STARTUP_MS).toBeGreaterThanOrEqual(2500);
    expect(STARTUP_MS).toBeLessThanOrEqual(3000);
    expect(STARTUP_LIMIT_MS).toBeGreaterThan(STARTUP_MS);
  });
});
