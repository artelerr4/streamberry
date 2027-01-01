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
});
