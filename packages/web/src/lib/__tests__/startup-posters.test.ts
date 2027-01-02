/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STARTUP_POSTERS_KEY,
  clearStartupPosters,
  decodePoster,
  evictInvalidStartupPosters,
  keepDecodedPosters,
  posterMime,
  posterPayloadBytes,
  readStartupPosters,
  summarizePosters,
} from '../startup-posters';
import {
  bytesFromBase64,
  responseFromFetchedFile,
  sniffImageType,
} from '../image-bytes';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function fakePoster(label: string): string {
  return `data:image/jpeg;base64,${btoa(label.padEnd(2400, '.'))}`;
}

describe('startup poster validation', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async (blob: Blob) => {
        const text = await blob.text();
        if (text.startsWith('ok:')) {
          return { width: 160, height: 240, close() {} };
        }
        throw new Error('undecodable');
      })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (src: string) => {
        const comma = String(src).indexOf(',');
        const payload = comma < 0 ? '' : String(src).slice(comma + 1);
        const binary = atob(payload);
        return {
          blob: async () => new Blob([binary]),
        };
      })
    );
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 0;
        naturalHeight = 0;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(value: string) {
          const comma = value.indexOf(',');
          let text = '';
          try {
            text = comma < 0 ? '' : atob(value.slice(comma + 1));
          } catch {
            text = '';
          }
          queueMicrotask(() => {
            if (text.startsWith('ok:')) {
              this.naturalWidth = 160;
              this.naturalHeight = 240;
              this.onload?.();
            } else this.onerror?.();
          });
        }
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('reads MIME prefixes and payload sizes without the poster data', () => {
    const poster = fakePoster('ok:one');
    expect(posterMime(poster)).toBe('image/jpeg');
    expect(posterPayloadBytes(poster)).toBeGreaterThan(0);
    expect(summarizePosters([poster, fakePoster('bad')])).toMatch(
      /^n=2 mime=image\/jpeg:2 bytes=\d+-\d+ unique=2$/
    );
    expect(summarizePosters([poster])).not.toContain('ok:one');
  });

  it('accepts a poster only when decode reports a real size', async () => {
    await expect(decodePoster(fakePoster('ok:wall'))).resolves.toBe(true);
    await expect(decodePoster(fakePoster('not-an-image'))).resolves.toBe(false);
    await expect(decodePoster('data:image/jpeg;base64,')).resolves.toBe(false);
    await expect(decodePoster('https://example/poster.jpg')).resolves.toBe(
      false
    );
  });

  it('keeps only posters that decode', async () => {
    const kept = await keepDecodedPosters([
      fakePoster('ok:a'),
      fakePoster('html-body'),
      fakePoster('ok:b'),
      'data:image/jpeg;base64,@@@@',
    ]);
    expect(kept).toEqual([fakePoster('ok:a'), fakePoster('ok:b')]);
  });

  it('evicts stored posters that fail to decode and clears a short list', async () => {
    localStorage.setItem(
      STARTUP_POSTERS_KEY,
      JSON.stringify({
        posters: [
          fakePoster('ok:1'),
          fakePoster('bad-1'),
          fakePoster('ok:2'),
          fakePoster('bad-2'),
        ],
      })
    );
    await expect(evictInvalidStartupPosters()).resolves.toEqual([
      fakePoster('ok:1'),
      fakePoster('ok:2'),
    ]);
    expect(localStorage.getItem(STARTUP_POSTERS_KEY)).toBeNull();
    expect(readStartupPosters()).toEqual([]);
  });

  it('rewrites storage when enough decoded posters remain', async () => {
    const posters = [
      ...Array.from({ length: 8 }, (_, i) => fakePoster(`ok:${i}`)),
      fakePoster('stale'),
    ];
    localStorage.setItem(STARTUP_POSTERS_KEY, JSON.stringify({ posters }));
    const valid = await evictInvalidStartupPosters();
    expect(valid).toHaveLength(8);
    expect(readStartupPosters()).toEqual(valid);
    expect(
      JSON.parse(localStorage.getItem(STARTUP_POSTERS_KEY)!).posters
    ).toEqual(valid);
  });

  it('does not restore posters cleared while decode is still running', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async (blob: Blob) => {
        await gate;
        const text = await blob.text();
        if (text.startsWith('ok:')) {
          return { width: 160, height: 240, close() {} };
        }
        throw new Error('undecodable');
      })
    );
    localStorage.setItem(
      STARTUP_POSTERS_KEY,
      JSON.stringify({
        posters: [fakePoster('ok:1'), fakePoster('bad-1')],
      })
    );
    const pending = evictInvalidStartupPosters();
    clearStartupPosters();
    release();
    await pending;
    expect(localStorage.getItem(STARTUP_POSTERS_KEY)).toBeNull();
  });

  it('evicts identical blank PNG tiles that still decode', async () => {
    const blank =
      'data:image/png;base64,' + btoa('blank-tile-'.padEnd(1600, 'x'));
    localStorage.setItem(
      STARTUP_POSTERS_KEY,
      JSON.stringify({ posters: Array.from({ length: 16 }, () => blank) })
    );
    await expect(evictInvalidStartupPosters()).resolves.toEqual([]);
    expect(localStorage.getItem(STARTUP_POSTERS_KEY)).toBeNull();
  });

  it('does not overwrite posters replaced while decode is still running', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async (blob: Blob) => {
        await gate;
        const text = await blob.text();
        if (text.startsWith('ok:')) {
          return { width: 160, height: 240, close() {} };
        }
        throw new Error('undecodable');
      })
    );
    localStorage.setItem(
      STARTUP_POSTERS_KEY,
      JSON.stringify({
        posters: [fakePoster('ok:old'), fakePoster('bad-old')],
      })
    );
    const pending = evictInvalidStartupPosters();
    const harvested = Array.from({ length: 8 }, (_, i) =>
      fakePoster(`ok:new${i}`)
    );
    localStorage.setItem(
      STARTUP_POSTERS_KEY,
      JSON.stringify({ posters: harvested })
    );
    release();
    await pending;
    expect(readStartupPosters()).toEqual(harvested);
  });
});

describe('image magic bytes', () => {
  it('recognises JPEG, PNG, GIF, WebP and AVIF', () => {
    expect(sniffImageType(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe(
      'image/jpeg'
    );
    expect(
      sniffImageType(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0))
    ).toBe('image/png');
    expect(
      sniffImageType(Uint8Array.of(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))
    ).toBe('image/gif');
    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46], 0);
    webp.set([0x57, 0x45, 0x42, 0x50], 8);
    expect(sniffImageType(webp)).toBe('image/webp');
    const avif = new Uint8Array(12);
    avif.set([0x66, 0x74, 0x79, 0x70], 4);
    avif.set([0x61, 0x76, 0x69, 0x66], 8);
    expect(sniffImageType(avif)).toBe('image/avif');
    expect(sniffImageType(new TextEncoder().encode('<html>'))).toBeNull();
  });

  it('rebuilds fetchFile WebP bytes from the Android base64 bridge payload', async () => {
    const file = join(
      dirname(fileURLToPath(import.meta.url)),
      'fixtures/poster-a.webp'
    );
    const raw = readFileSync(file);
    const base64 = Buffer.from(raw).toString('base64');
    const bytes = bytesFromBase64(base64);
    expect(sniffImageType(bytes)).toBe('image/webp');
    expect(bytes.byteLength).toBe(raw.byteLength);
    const sniffed = sniffImageType(bytes);
    const blob = new Blob([bytes], sniffed ? { type: sniffed } : undefined);
    expect(blob.type).toBe('image/webp');
    expect(blob.size).toBe(raw.byteLength);
    const roundTrip = new Uint8Array(await blob.arrayBuffer());
    expect(roundTrip[0]).toBe(0x52);
    expect(roundTrip[8]).toBe(0x57);
    const res = responseFromFetchedFile(200, base64, {
      'Content-Type': 'image/webp',
    });
    expect(res.ok).toBe(true);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
  });
});
