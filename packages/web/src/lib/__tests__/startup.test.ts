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
  startupIsTv,
  startupUsesPosterWall,
} from '../startup';
import {
  catalogPosterItems,
  isCatalogPosterQuery,
  urlHasCredentials,
} from '../startup-posters';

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
    expect(html).toContain('var PLAY_MS = 2500');
    expect(html).toContain('var EXIT_MS = 500');
    expect(html).toContain(String(STARTUP_LIMIT_MS));
    expect(html).toContain('thiatro-startup-posters');
    expect(html).toContain('data-wall');
    expect(html).toContain('buildWall(valid)');
    expect(html).toContain("list[i].indexOf('data:image/') === 0");
    expect(html).toContain('prepareWall(posters)');
    expect(html).toContain('createImageBitmap');
    expect(html).toContain("tag: 'startup-wall'");
    expect(html).toContain('wall skipped, harvest will refill');
    expect(html).toContain('unique=');
    expect(html).toContain('posterPaint');
    expect(html).toContain("meta.mime !== 'image/jpeg'");
    expect(html).toContain('1.46s');
    expect(STARTUP_MS).toBe(3000);
    expect(STARTUP_MS).toBeGreaterThanOrEqual(2500);
    expect(STARTUP_MS).toBeLessThanOrEqual(3000);
    expect(STARTUP_LIMIT_MS).toBeGreaterThan(STARTUP_MS);
  });

  it('keeps the poster wall off TVs, including a forced TV layout', () => {
    expect(startupIsTv({ hostTv: true })).toBe(true);
    expect(startupIsTv({ platform: 'android', hostTv: true })).toBe(true);
    expect(startupIsTv({ platform: 'tizen' })).toBe(true);
    expect(startupIsTv({ platform: 'webos' })).toBe(true);
    expect(startupIsTv({ tizen: true })).toBe(true);
    expect(startupIsTv({ tvLayout: 'on' })).toBe(true);
    expect(startupIsTv({ platform: 'android', hostTv: false })).toBe(false);
    expect(
      startupUsesPosterWall({ tv: true, coarsePointer: true, shortSide: 390 })
    ).toBe(false);
    expect(
      startupUsesPosterWall({ tv: false, coarsePointer: true, shortSide: 390 })
    ).toBe(true);
    expect(
      startupUsesPosterWall({ tv: false, coarsePointer: false, shortSide: 390 })
    ).toBe(false);
  });

  it('takes posters from catalog listings and ignores credentialed URLs', () => {
    expect(isCatalogPosterQuery(['jf', 's', 'u', 'head', 'v', 8])).toBe(true);
    expect(isCatalogPosterQuery(['jf', 's', 'u', 'items', 'v'])).toBe(true);
    expect(isCatalogPosterQuery(['jf', 's', 'u', 'resume'])).toBe(false);
    expect(isCatalogPosterQuery(['jf', 's', 'u', 'next-up'])).toBe(false);
    expect(
      catalogPosterItems([
        {
          key: ['jf', 's', 'u', 'resume'],
          data: { Items: [{ Id: 'hist', Type: 'Movie' }] },
        },
        {
          key: ['jf', 's', 'u', 'head', 'v', 8],
          data: {
            Items: [
              { Id: 'm1', Type: 'Movie' },
              { Id: 'e1', Type: 'Episode', SeriesId: 's1' },
            ],
          },
        },
      ]).map((item) => item.Id)
    ).toEqual(['m1', 'e1']);
    expect(urlHasCredentials('https://s/Items/1/Images/Primary?tag=a')).toBe(
      false
    );
    expect(
      urlHasCredentials('https://s/Items/1/Images/Primary?api_key=secret')
    ).toBe(true);
  });

  it('harvests posters through the Android app fetch when the host has one', () => {
    const harvest = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../startup-posters.ts'),
      'utf8'
    );
    // Thiatro: keep the app fetch. A WebView fetch of a redirected poster
    // fails CORS and the next cold start shows empty tiles.
    expect(harvest).toContain('currentHost().fetchFile');
    expect(harvest).toContain(
      'Keep this when merging upstream startup-posters.ts'
    );
    expect(harvest).toContain('decodePoster');
    expect(harvest).toContain('evictInvalidStartupPosters');
    expect(harvest).toContain('shrinkPosterBlob');
    const shrink = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../poster-shrink.ts'),
      'utf8'
    );
    expect(shrink).toContain('createImageBitmap');
    expect(shrink).toContain("canvas.toDataURL('image/jpeg'");
    expect(shrink).not.toContain('createObjectURL');
  });
});
