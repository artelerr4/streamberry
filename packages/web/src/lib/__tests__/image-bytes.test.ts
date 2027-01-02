/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { describe, expect, it } from 'vitest';
import {
  bytesFromBase64,
  responseFromFetchedFile,
  sniffImageType,
} from '../image-bytes';

/** Minimal RIFF/WEBP header, enough to round-trip the Android fetch-file payload. */
const WEBP_HEADER = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]).toString('base64');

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
    const bytes = bytesFromBase64(WEBP_HEADER);
    expect(sniffImageType(bytes)).toBe('image/webp');
    const blob = new Blob([bytes], { type: 'image/webp' });
    expect(blob.type).toBe('image/webp');
    expect(blob.size).toBe(bytes.byteLength);
    const roundTrip = new Uint8Array(await blob.arrayBuffer());
    expect(roundTrip[0]).toBe(0x52);
    expect(roundTrip[8]).toBe(0x57);
    const res = responseFromFetchedFile(200, WEBP_HEADER, {
      'Content-Type': 'image/webp',
    });
    expect(res.ok).toBe(true);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
  });
});
