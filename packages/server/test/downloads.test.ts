import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../src/routes/downloads.ts'
  ),
  'utf8'
);

function platformBlock(id: string): string {
  const start = source.indexOf(`id: '${id}',`);
  expect(start).toBeGreaterThan(-1);
  const next = source.indexOf("id: '", start + 1);
  return source.slice(start, next === -1 ? undefined : next);
}

describe('download platforms', () => {
  it('keeps Android and Android TV on the arm64 APK', () => {
    const android = platformBlock('android');
    const tv = platformBlock('android-tv');
    expect(android).toContain("file: 'thiatro-android-arm64-v8a.apk'");
    expect(android).toContain("label: 'Android · arm64 APK'");
    expect(tv).toContain("file: 'thiatro-android-arm64-v8a.apk'");
    expect(tv).toContain("label: 'Android TV & Fire TV · arm64 APK'");
  });

  it('adds a separate 32-bit Android TV download for Onn devices', () => {
    const tv32 = platformBlock('android-tv-armeabi-v7a');
    expect(tv32).toContain("group: 'android-tv'");
    expect(tv32).toContain(
      "label: 'Android TV · 32-bit Onn / armeabi-v7a APK'"
    );
    expect(tv32).toContain("file: 'thiatro-android-armeabi-v7a.apk'");
  });
});
