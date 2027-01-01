import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_GUIDE_CHUNK_BYTES,
  liveGuideChunksOf,
  slimLiveGuide,
  type LiveGuideSnapshot,
} from '../index.js';

describe('live guide cache', () => {
  it('keeps every stored chunk under the 2 MB cache limit', () => {
    const programmes = Array.from({ length: 4_000 }, (_, i) => ({
      channel: { id: `ch-${i % 200}`, type: 'tv', name: `Channel ${i % 200}` },
      channelMeta: {
        id: `ch-${i % 200}`,
        type: 'tv',
        name: `Channel ${i % 200}`,
      },
      catchup: false,
      programme: {
        id: `p-${i}`,
        title: `Show ${i}`,
        start: i,
        end: i + 1,
        overview: 'x'.repeat(400),
        genres: ['Entertainment'],
        cast: [],
        directors: [],
        certification: 'PG',
      },
    }));
    const chunks = liveGuideChunksOf(programmes);
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.ok(
        Buffer.byteLength(JSON.stringify(chunk), 'utf8') <=
          LIVE_GUIDE_CHUNK_BYTES
      );
      assert.ok(Buffer.byteLength(JSON.stringify(chunk), 'utf8') < 2_000_000);
    }
  });

  it('drops schedule videos from the stored channel list', () => {
    const snapshot: LiveGuideSnapshot = {
      from: 0,
      to: 1,
      builtAt: 1,
      partial: false,
      channels: [
        {
          meta: {
            id: 'ch-1',
            type: 'tv',
            name: 'One',
            videos: [{ id: 'v', startTime: '2026-01-01T00:00:00Z' }],
          } as LiveGuideSnapshot['channels'][number]['meta'],
        },
      ],
      programmes: [],
    };
    const slim = slimLiveGuide(snapshot);
    assert.equal(
      (slim.channels[0]?.meta as { videos?: unknown }).videos,
      undefined
    );
  });
});
