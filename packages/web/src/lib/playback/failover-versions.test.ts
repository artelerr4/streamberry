import { afterEach, describe, expect, it } from 'vitest';
import type { SourceInfo } from '@/lib/jellyfin/types';
import {
  failoverStep,
  keepsPreferredAudio,
  nextVersions,
  noteFailed,
  noteStarted,
} from './failover-versions';

const source = (
  id: string,
  languages: string[],
  tracks?: { Language?: string }[]
): SourceInfo =>
  ({
    Id: id,
    aiostreams: { languages },
    MediaStreams: tracks?.map((track, i) => ({
      Type: 'Audio',
      Index: i,
      Language: track.Language,
    })),
  }) as SourceInfo;

afterEach(() => {
  noteStarted('proxies');
});

describe('nextVersions', () => {
  const lupin = source('lupin', ['Portuguese', 'English', 'Spanish']);
  const polish = source('polish', ['Polish']);
  const laterMulti = source('later', ['English']);
  const unknown = source('unknown', []);
  const versions = [lupin, polish, laterMulti, unknown];

  it('keeps list order when no preferred languages are set', () => {
    expect(nextVersions('proxies', versions, lupin).map((v) => v.Id)).toEqual([
      'polish',
      'later',
      'unknown',
    ]);
  });

  it('skips a release missing the preferred audio languages', () => {
    expect(
      nextVersions('proxies', versions, lupin, ['por', 'eng', 'spa']).map(
        (v) => v.Id
      )
    ).toEqual(['later', 'unknown']);
  });

  it('keeps a version whose languages are unknown', () => {
    expect(keepsPreferredAudio(unknown, ['eng'])).toBe(true);
    expect(keepsPreferredAudio(source('multi', ['Multi']), ['eng'])).toBe(true);
    expect(keepsPreferredAudio(source('und', ['und']), ['eng'])).toBe(true);
    expect(
      keepsPreferredAudio(source('mul', [], [{ Language: 'mul' }]), ['eng'])
    ).toBe(true);
  });

  it('matches regional preferences to the language on the version', () => {
    expect(keepsPreferredAudio(source('pt', ['Portuguese']), ['pt-BR'])).toBe(
      true
    );
    expect(
      keepsPreferredAudio(source('por', [], [{ Language: 'por' }]), ['pt-BR'])
    ).toBe(true);
    expect(keepsPreferredAudio(source('es', ['Spanish']), ['es-MX'])).toBe(
      true
    );
    expect(keepsPreferredAudio(polish, ['pt-BR', 'es-MX'])).toBe(false);
  });

  it('matches Jellyfin codes to parsed language names', () => {
    expect(keepsPreferredAudio(lupin, ['eng'])).toBe(true);
    expect(keepsPreferredAudio(polish, ['eng', 'por', 'spa'])).toBe(false);
  });

  it('reads audio languages from MediaStreams when the release list is empty', () => {
    const probed = source('probed', [], [{ Language: 'pol' }]);
    expect(keepsPreferredAudio(probed, ['eng'])).toBe(false);
    expect(keepsPreferredAudio(probed, ['pol'])).toBe(true);
  });

  it('does not offer a version already marked failed', () => {
    noteFailed('proxies', laterMulti);
    expect(
      nextVersions('proxies', versions, lupin, ['eng']).map((v) => v.Id)
    ).toEqual(['unknown']);
  });
});

describe('failoverStep', () => {
  it('keeps the same file when the other player is offered', () => {
    expect(
      failoverStep({
        enabled: true,
        started: false,
        reopened: false,
        keepFile: true,
      })
    ).toBe('show');
  });

  it('still failovers a stall that has no other-player offer', () => {
    expect(
      failoverStep({
        enabled: true,
        started: false,
        reopened: false,
        keepFile: false,
      })
    ).toBe('next');
  });

  it('reopens a version that already started, once', () => {
    expect(
      failoverStep({
        enabled: true,
        started: true,
        reopened: false,
        keepFile: false,
      })
    ).toBe('reload');
  });
});
