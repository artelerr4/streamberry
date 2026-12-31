/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { describe, expect, it } from 'vitest';
import {
  LIVE_EDGE_MS,
  TIMESHIFT_TARGET_MS,
  TsSegmenter,
  atLiveEdge,
  behindLiveMs,
  clampTimeshiftSeek,
  evictSegments,
  isMasterPlaylist,
  liveSeekMs,
  parseMaster,
  parseMediaPlaylist,
  playlistDurationMs,
  renderEventPlaylist,
  tsRandomAccess,
  windowMsFor,
  type TimeshiftSegment,
} from '../timeshift';

const media = `#EXTM3U
#EXT-X-TARGETDURATION:4
#EXT-X-MEDIA-SEQUENCE:10
#EXTINF:4.000,
seg10.ts
#EXT-X-DISCONTINUITY
#EXTINF:3.500,
seg11.ts
`;

const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
low.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720
hi.m3u8
`;

const segment = (
  seq: number,
  durationMs: number,
  bytes = 1_000
): TimeshiftSegment => ({
  seq,
  durationMs,
  bytes,
  uri: `seg-${seq}`,
});

describe('HLS playlists', () => {
  it('reads a media playlist against its address', () => {
    const parsed = parseMediaPlaylist(
      media,
      'https://cdn.example/live/index.m3u8'
    );
    expect(parsed.mediaSequence).toBe(10);
    expect(parsed.hasSequence).toBe(true);
    expect(parsed.encrypted).toBe(false);
    expect(parsed.targetDuration).toBe(4);
    expect(
      parseMediaPlaylist(
        '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:2,\na.ts\n',
        'https://cdn.example/live/index.m3u8'
      ).encrypted
    ).toBe(true);
    expect(parsed.segments).toEqual([
      {
        durationMs: 4000,
        uri: 'https://cdn.example/live/seg10.ts',
        discontinuity: false,
      },
      {
        durationMs: 3500,
        uri: 'https://cdn.example/live/seg11.ts',
        discontinuity: true,
      },
    ]);
  });

  it('picks the tallest master variant first', () => {
    expect(isMasterPlaylist(master)).toBe(true);
    const { variants } = parseMaster(master, 'https://cdn.example/master.m3u8');
    expect(variants.map((v) => v.uri)).toEqual([
      'https://cdn.example/hi.m3u8',
      'https://cdn.example/low.m3u8',
    ]);
  });

  it('writes an EVENT playlist the player can seek', () => {
    const text = renderEventPlaylist(
      [segment(4, 2000), { ...segment(5, 2500), discontinuity: true }],
      6
    );
    expect(text).toContain('#EXT-X-PLAYLIST-TYPE:EVENT');
    expect(text).toContain('#EXT-X-MEDIA-SEQUENCE:4');
    expect(text).toContain('#EXT-X-DISCONTINUITY');
    expect(text).toContain('seg-5');
    expect(text).not.toContain('#EXT-X-ENDLIST');
  });
});

describe('the rolling window', () => {
  it('drops the oldest segments past the time and byte caps', () => {
    const segments = [
      segment(0, 10_000, 400),
      segment(1, 10_000, 400),
      segment(2, 10_000, 400),
      segment(3, 10_000, 400),
    ];
    expect(evictSegments(segments, 25_000, 10_000).map((s) => s.seq)).toEqual([
      2, 3,
    ]);
    expect(evictSegments(segments, 60_000, 900).map((s) => s.seq)).toEqual([
      2, 3,
    ]);
    expect(playlistDurationMs(segments)).toBe(40_000);
  });

  it('shortens the window when the device is short of space', () => {
    expect(windowMsFor(undefined)).toBe(TIMESHIFT_TARGET_MS);
    expect(windowMsFor(100 * 1024 * 1024)).toBe(10 * 60_000);
    expect(windowMsFor(2 * 1024 * 1024 * 1024)).toBe(TIMESHIFT_TARGET_MS);
  });
});

describe('behind live', () => {
  it('measures from the growing live edge', () => {
    expect(behindLiveMs(60_000, 45_000)).toBe(15_000);
    expect(behindLiveMs(Infinity, 10_000)).toBe(0);
    expect(atLiveEdge(60_000, 59_500)).toBe(true);
    expect(behindLiveMs(60_000, 52_000)).toBe(8_000);
    expect(liveSeekMs(60_000)).toBe(60_000 - LIVE_EDGE_MS);
    expect(clampTimeshiftSeek(-5, 60_000)).toBe(0);
    expect(clampTimeshiftSeek(90_000, 60_000)).toBe(60_000 - LIVE_EDGE_MS);
  });
});

describe('MPEG-TS segments', () => {
  const packet = (random: boolean) => {
    const bytes = new Uint8Array(188);
    bytes[0] = 0x47;
    bytes[3] = 0x30;
    bytes[4] = 1;
    bytes[5] = random ? 0x40 : 0;
    return bytes;
  };

  it('reads the random-access flag', () => {
    expect(tsRandomAccess(packet(true))).toBe(true);
    expect(tsRandomAccess(packet(false))).toBe(false);
  });

  it('cuts a segment on the next random-access packet after the minimum', () => {
    let now = 0;
    const segmenter = new TsSegmenter(() => now);
    const first = new Uint8Array(188 * 4);
    for (let i = 0; i < 4; i++) first.set(packet(i === 0), i * 188);
    expect(segmenter.push(first)).toEqual([]);
    now = 2_500;
    const next = packet(true);
    const cut = segmenter.push(next);
    expect(cut).toHaveLength(1);
    expect(cut[0].bytes.length).toBe(188 * 4);
    expect(cut[0].durationMs).toBe(2_500);
  });
});
