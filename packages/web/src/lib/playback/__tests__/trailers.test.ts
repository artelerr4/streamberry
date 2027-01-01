/* eslint-disable lingui/no-unlocalized-strings -- unit test names and fixture text */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { playbackOf, youTubeId } from '../trailer-playback';

const here = dirname(fileURLToPath(import.meta.url));
const youtube = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const stream = {
  url: 'https://example.test/trailer.m3u8',
  originalLanguage: 'en',
};

describe('phone trailer playback', () => {
  it('reads the YouTube id trailers on a title use', () => {
    expect(youTubeId(youtube)).toBe('dQw4w9WgXcQ');
  });

  it('plays a resolved stream in the Android phone app', async () => {
    await expect(
      playbackOf(youtube, {
        protocol: 'https:',
        resolveYouTube: async () => stream,
      })
    ).resolves.toEqual({ kind: 'video', ...stream });
  });

  it('falls back to the YouTube embed when the phone resolver finds nothing', async () => {
    // Android serves the page at https://appassets.androidplatform.net. A
    // failed native resolve used to mark the trailer external, and the full
    // player then showed "This trailer can't play in the app."
    await expect(
      playbackOf(youtube, {
        protocol: 'https:',
        resolveYouTube: async () => null,
      })
    ).resolves.toEqual({ kind: 'embed', id: 'dQw4w9WgXcQ' });
  });

  it('embeds on a phone browser that has no native resolver', async () => {
    await expect(
      playbackOf(youtube, { protocol: 'https:', resolveYouTube: undefined })
    ).resolves.toEqual({ kind: 'embed', id: 'dQw4w9WgXcQ' });
  });

  it('keeps the fallback only when neither a stream nor an embed can play', async () => {
    await expect(
      playbackOf(youtube, {
        protocol: 'file:',
        resolveYouTube: async () => null,
      })
    ).resolves.toEqual({ kind: 'external', url: youtube });
  });

  it('lets hero and title-page trailers start on a phone again', () => {
    const preview = readFileSync(
      join(here, '../../../features/trailers/preview.tsx'),
      'utf8'
    );
    expect(preview).not.toMatch(/return on && !phone\(\)/);
    expect(preview).toContain(
      'return on && !still && !saveData() && probe().framed;'
    );
    expect(preview).toContain('max-w-none');
  });

  it('keeps trailer settings on the phone browsing page', () => {
    const browsing = readFileSync(
      join(here, '../../../app/settings/browsing.tsx'),
      'utf8'
    );
    expect(browsing).toContain('name="trailers"');
    expect(browsing).not.toContain('{!phone() && (');
  });

  it('still sends viewportWidth so TV trailers are not zoomed', () => {
    const player = readFileSync(
      join(here, '../../hosts/shell/player.ts'),
      'utf8'
    );
    expect(player).toContain('playerFrameMessage');
    expect(player).toContain('window.innerWidth');
  });

  it('resolves YouTube in the Android app, then through OkHttp if needed', () => {
    const android = readFileSync(
      join(here, '../../hosts/shell/android.ts'),
      'utf8'
    );
    const youtube = readFileSync(
      join(here, '../../hosts/shell/youtube.ts'),
      'utf8'
    );
    const settings = readFileSync(
      join(here, '../../../app/settings/page.tsx'),
      'utf8'
    );
    // Thiatro: keep native resolve plus the OkHttp fallback. The WebView
    // cannot call YouTube, and a failed resolve used to leave the phone
    // with no playable trailer.
    const desktop = readFileSync(
      join(here, '../../hosts/shell/desktop.ts'),
      'utf8'
    );
    expect(android).toContain('resolveYouTube');
    expect(android).toContain('fetchFile');
    expect(android).toContain('youTubeResolver(fetchFile)');
    expect(youtube).toContain("type: 'youtube-resolve'");
    expect(youtube).not.toContain('youTubeResolver(fetchFile)');
    expect(desktop).toContain('resolveYouTube');
    expect(desktop).not.toContain('fetchFile');
    expect(settings).toContain('Home, posters, trailers and episodes');
    expect(settings).not.toContain(
      'phone()\n        ? t`Home, posters and episodes`'
    );
  });
});
