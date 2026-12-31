import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.NODE_ENV ??= 'test';
  process.env.SECRET_KEY ??= '0'.repeat(64);
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.LOG_LEVEL ??= 'error';
});

const { livePressSkipsStreamLimiter } =
  await import('../src/routes/jellyfin/live-limit.js');

describe('live channel stream limiter', () => {
  it('lets a live TV channel press skip the stream limiter', () => {
    expect(
      livePressSkipsStreamLimiter({ k: 'movie', t: 'tv', i: 'dazn.ringside' })
    ).toBe(true);
  });

  it('lets a channel-typed press skip the stream limiter', () => {
    expect(
      livePressSkipsStreamLimiter({
        k: 'movie',
        t: 'channel',
        i: 'dazn.ringside',
      })
    ).toBe(true);
  });

  it('still limits a movie title resolve', () => {
    expect(
      livePressSkipsStreamLimiter({ k: 'movie', t: 'movie', i: 'tt123' })
    ).toBe(false);
  });
});
