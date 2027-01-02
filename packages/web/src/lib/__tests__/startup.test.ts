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
const here = dirname(fileURLToPath(import.meta.url));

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
    expect(html).toContain('var PLAY_MS = 2500');
    expect(html).toContain('var EXIT_MS = 500');
    expect(html).toContain(String(STARTUP_LIMIT_MS));
    expect(html).toContain('1.46s');
    expect(html).toContain("localStorage.removeItem('thiatro-startup-posters')");
    expect(STARTUP_MS).toBe(3000);
    expect(STARTUP_MS).toBeGreaterThanOrEqual(2500);
    expect(STARTUP_MS).toBeLessThanOrEqual(3000);
    expect(STARTUP_LIMIT_MS).toBeGreaterThan(STARTUP_MS);
  });

  it('does not harvest, store, or draw a startup poster wall', () => {
    expect(html).not.toContain('poster-wall');
    expect(html).not.toContain('prepareWall');
    expect(html).not.toContain('buildWall');
    expect(html).not.toContain('startup-wall');
    expect(html).not.toContain('data-wall');
    const app = readFileSync(join(here, '../../app.tsx'), 'utf8');
    expect(app).not.toContain('rememberCatalogPosters');
    expect(app).not.toContain('startup-posters');
    const session = readFileSync(
      join(here, '../jellyfin/session.tsx'),
      'utf8'
    );
    expect(session).not.toContain('clearStartupPosters');
    expect(session).not.toContain('startup-posters');
    // Harvest used to start from Session for every signed-in host, including
    // Android TV and the Shield renderer. The shared web bundle is what both
    // the WebView and that renderer load.
    const android = readFileSync(
      join(here, '../hosts/shell/android.ts'),
      'utf8'
    );
    expect(android).not.toContain('rememberCatalogPosters');
    expect(android).not.toContain('startup-posters');
  });
});
