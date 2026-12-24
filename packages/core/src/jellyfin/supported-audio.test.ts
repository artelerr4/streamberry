import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ParsedStream } from '../db/schemas.js';
import FileParser from '../parser/file.js';
import {
  streamHasSupportedAudio,
  streamsWithSupportedAudio,
} from './supported-audio.js';

function stream(filename: string): ParsedStream {
  return {
    id: filename,
    type: 'http',
    filename,
    parsedFile: FileParser.parse(filename),
    addon: {
      instanceId: 'test',
      name: 'test',
      manifestUrl: 'http://localhost/manifest.json',
      identifier: 'test',
    },
  } as ParsedStream;
}

const UNSUPPORTED = [
  'The.Awakening.2026.PL.1080p.WEB-DL.XviD-MAXX',
  'The Awakening.2026.1080p.WEBRip.x264-GP-M-NLsubs.mkv',
  'Operation.Black.Jungle.2026.German.DL.1080p.BluRay.x264-TM',
  'The.Further.Mis-Adventures.of.Cliff.Booth.2026.GERMAN.DL.HDR.2160p.WEB.h265-SAUERKRAUT',
];

describe('parser language tags', () => {
  it('reads standalone PL and NL, including NLsubs, as Polish and Dutch', () => {
    assert.deepEqual(
      FileParser.parse('The.Awakening.2026.PL.1080p.WEB-DL.XviD-MAXX')
        .languages,
      ['Polish']
    );
    assert.ok(
      FileParser.parse(
        'The Awakening.2026.1080p.WEBRip.x264-GP-M-NLsubs.mkv'
      ).languages.includes('Dutch')
    );
    assert.ok(
      FileParser.parse('Movie.2026.NL.1080p').languages.includes('Dutch')
    );
    assert.ok(
      FileParser.parse('Movie.2026.polish.1080p').languages.includes('Polish')
    );
    assert.ok(
      FileParser.parse('Movie.2026.dutch.1080p').languages.includes('Dutch')
    );
  });
});

describe('supported audio languages', () => {
  it('skips the unsupported releases from the Shield playback', () => {
    for (const filename of UNSUPPORTED) {
      assert.equal(streamHasSupportedAudio(stream(filename)), false, filename);
    }
  });

  it('keeps English, Spanish, Multi with Spanish, and untagged releases', () => {
    assert.equal(
      streamHasSupportedAudio(
        stream('The.Awakening.2026.1080p.WEB-DL.x264-ENGLISH')
      ),
      true
    );
    assert.equal(
      streamHasSupportedAudio(
        stream('The.Awakening.2026.SPANiSH.1080p.WEB-DL')
      ),
      true
    );
    assert.equal(
      streamHasSupportedAudio(stream('The.Awakening.2026.MULTI.SPANiSH.1080p')),
      true
    );
    assert.equal(
      streamHasSupportedAudio(
        stream('The.Awakening.2026.1080p.WEB-DL.x264-GROUP')
      ),
      true
    );
  });

  it('does not fall back to an unsupported release when nothing else is left', () => {
    const kept = streamsWithSupportedAudio(
      UNSUPPORTED.map((name) => stream(name))
    );
    assert.deepEqual(kept, []);
  });

  it('keeps an untagged name even when title matching inferred a language', () => {
    const untagged = stream('The.Awakening.2026.1080p.WEB-DL.x264-GROUP');
    untagged.parsedFile!.languages = ['German'];
    assert.equal(streamHasSupportedAudio(untagged), true);
  });

  it('keeps live channels whose names use a country prefix', () => {
    for (const name of ['FR: Canal+', 'NL: Ziggo', 'PL: Polsat', 'NPO 1 NL']) {
      const live = stream(name);
      live.type = 'live';
      live.originalName = name;
      assert.equal(streamHasSupportedAudio(live), true, name);
    }
  });

  it('does not treat a stream URL host as a language tag', () => {
    const hosted = stream('Movie.2026.1080p.WEB-DL.x264-GROUP');
    hosted.filename = 'https://cdn.example.nl/movie.mkv';
    hosted.originalName = 'cdn.example.pl/stream.mkv';
    assert.equal(streamHasSupportedAudio(hosted), true);
  });

  it('lists only supported or untagged releases from a mixed set', () => {
    const mixed = [
      stream(UNSUPPORTED[0]),
      stream('The.Awakening.2026.1080p.WEB-DL.x264-ENGLISH'),
      stream(UNSUPPORTED[2]),
      stream('The.Awakening.2026.1080p.WEB-DL.x264-GROUP'),
      stream('The.Awakening.2026.MULTI.SPANiSH.1080p'),
    ];
    assert.deepEqual(
      streamsWithSupportedAudio(mixed).map((s) => s.filename),
      [
        'The.Awakening.2026.1080p.WEB-DL.x264-ENGLISH',
        'The.Awakening.2026.1080p.WEB-DL.x264-GROUP',
        'The.Awakening.2026.MULTI.SPANiSH.1080p',
      ]
    );
  });
});
