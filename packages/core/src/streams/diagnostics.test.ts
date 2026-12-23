import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  recordStreamRequestDiagnostic,
  listStreamRequestDiagnostics,
  clearStreamRequestDiagnostics,
  STREAM_DIAGNOSTIC_LIMITS,
} from './diagnostics.js';
import type { ParsedStream, UserData } from '../db/schemas.js';

function user(uuid: string): UserData {
  return { uuid } as UserData;
}

function stream(id: string, name: string): ParsedStream {
  return {
    id,
    filename: name,
    type: 'torrent',
    addon: {
      name: 'Example',
      manifestUrl: 'https://example.test/manifest.json',
      enabled: true,
      timeout: 5000,
      preset: { id: 'example', type: 'example', options: {} },
    },
    parsedFile: { resolution: '1080p' },
    regexScore: 3,
    releaseKey: id,
  } as ParsedStream;
}

describe('stream ranking diagnostics', () => {
  beforeEach(() => clearStreamRequestDiagnostics());

  it('records sources, filter reasons and ranking values', () => {
    const dispositions = new Map([
      [
        'https://example.test/manifest.json',
        {
          addon: stream('s', 'x').addon,
          disposition: 'merged' as const,
          rawCount: 12,
          latencyMs: 40,
          status: 'ok' as const,
        },
      ],
    ]);
    const entry = recordStreamRequestDiagnostic({
      userData: user('11111111-1111-4111-8111-111111111111'),
      type: 'movie',
      contentId: 'tt123',
      cached: false,
      dispositions,
      fetched: 12,
      streams: [stream('a', 'Alpha'), stream('b', 'Beta')],
      filterStatistics: {
        removed: {
          excludedResolution: { total: 4, details: { CAM: 4 } },
        },
        included: {},
      } as never,
      explain: (s) => ({
        criteria: [{ key: 'resolution', direction: 'desc' }],
        keys: [s.filename === 'Alpha' ? -1 : -2],
      }),
    });
    assert.equal(entry.sources[0].rawCount, 12);
    assert.equal(entry.filtered[0].reason, 'excludedResolution');
    assert.equal(entry.filtered[0].total, 4);
    assert.equal(entry.ranked[0].name, 'Alpha');
    assert.equal(entry.ranked[0].sortKeys[0].key, 'resolution');
    assert.equal(entry.ranked[0].sortKeys[0].value, -1);
    assert.equal(entry.returned, 2);
  });

  it('keeps only the last few requests per user in memory', () => {
    const uuid = '22222222-2222-4222-8222-222222222222';
    for (let i = 0; i < STREAM_DIAGNOSTIC_LIMITS.perUser + 3; i++) {
      recordStreamRequestDiagnostic({
        userData: user(uuid),
        type: 'movie',
        contentId: `tt${i}`,
        cached: false,
        fetched: 1,
        streams: [stream(`s${i}`, `S${i}`)],
      });
    }
    const listed = listStreamRequestDiagnostics();
    assert.equal(listed.users.length, 1);
    assert.equal(
      listed.users[0].requests.length,
      STREAM_DIAGNOSTIC_LIMITS.perUser
    );
    assert.equal(
      listed.users[0].requests[0].contentId,
      `tt${STREAM_DIAGNOSTIC_LIMITS.perUser + 2}`
    );
  });

  it('does not mix requests from different users', () => {
    recordStreamRequestDiagnostic({
      userData: user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      type: 'movie',
      contentId: 'tt-a',
      cached: false,
      fetched: 0,
      streams: [],
    });
    recordStreamRequestDiagnostic({
      userData: user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
      type: 'series',
      contentId: 'tt-b',
      cached: true,
      fetched: 0,
      streams: [],
    });
    assert.equal(listStreamRequestDiagnostics().users.length, 2);
  });
});
