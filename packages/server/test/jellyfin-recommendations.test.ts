import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.hoisted(() => {
  process.env.NODE_ENV ??= 'test';
  process.env.SECRET_KEY ??= '0'.repeat(64);
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.LOG_LEVEL ??= 'error';
  process.env.DATABASE_URI ??= `sqlite:///tmp/streamberry-jf-recs-${process.pid}.sqlite`;
});

const {
  closeDb,
  getDb,
  initDb,
  initialiseConfig,
  config: appConfig,
  movieRecommendationRows,
  profileRecsCacheKey,
  seriesRecommendationRows,
  serveBecauseYouWatched,
  setLocalCacheDirForTests,
  sql,
  WatchStateRepository,
} = await import('@aiostreams/core');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamberry-jf-recs-'));
const uuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

async function watch(
  profile: string,
  kind: 'movie' | 'series',
  baseId: string,
  name: string
) {
  await WatchStateRepository.upsert(
    { uuid, profile },
    {
      itemKey: kind === 'movie' ? `m|${baseId}` : `s|${baseId}`,
      kind,
      mediaType: kind === 'movie' ? 'movie' : 'series',
      baseId,
    },
    {
      played: true,
      lastPlayedAt: Date.now(),
      snapshot: kind === 'movie' ? { name } : { seriesName: name, name },
    }
  );
}

describe('Jellyfin because-you-watched recommendations', () => {
  beforeAll(async () => {
    setLocalCacheDirForTests(tmp);
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
    await getDb().exec(
      sql`INSERT INTO users (uuid, password_hash, config, config_salt)
          VALUES (${uuid}, ${'hash'}, ${'{}'}, ${'salt'})`
    );
  });

  afterAll(async () => {
    setLocalCacheDirForTests(undefined);
    await closeDb();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('keeps each profile history and cache key apart', async () => {
    await watch('', 'movie', 'tmdb:438631', 'Dune');
    await watch('hidden', 'series', 'tmdb:125988', 'Silo');

    const deps = {
      fetchList: async (mediaType: 'movie' | 'tv', tmdbId: number) => {
        if (mediaType === 'movie' && tmdbId === 438631) {
          return [
            {
              tmdbId: 335984,
              mediaType: 'movie' as const,
              title: 'Blade Runner 2049',
              popularity: 40,
              voteCount: 10,
              genreIds: [],
            },
          ];
        }
        if (mediaType === 'tv' && tmdbId === 125988) {
          return [
            {
              tmdbId: 87108,
              mediaType: 'tv' as const,
              title: 'Foundation',
              popularity: 30,
              voteCount: 10,
              genreIds: [],
            },
          ];
        }
        return [];
      },
      resolveTmdb: async (title: { baseId: string }) =>
        Number(title.baseId.replace('tmdb:', '')) || undefined,
      openTitle: async (title: {
        tmdbId: number;
        mediaType: 'movie' | 'tv';
        title: string;
      }) => ({
        id: `tmdb:${title.tmdbId}`,
        type: title.mediaType === 'movie' ? 'movie' : 'series',
        name: title.title,
        tmdbId: title.tmdbId,
        mediaType: title.mediaType,
      }),
    };

    const owner = await serveBecauseYouWatched(
      { uuid, profile: '' },
      { uuid } as never,
      null,
      deps
    );
    const hidden = await serveBecauseYouWatched(
      { uuid, profile: 'hidden' },
      { uuid } as never,
      null,
      deps
    );

    expect(owner.rows.flatMap((r) => r.items.map((i) => i.name))).toEqual([
      'Blade Runner 2049',
    ]);
    expect(hidden.rows.flatMap((r) => r.items.map((i) => i.name))).toEqual([
      'Foundation',
    ]);
    expect(profileRecsCacheKey(uuid, '')).not.toBe(
      profileRecsCacheKey(uuid, 'hidden')
    );
    expect(movieRecommendationRows(owner)[0]?.items[0]?.name).toBe(
      'Blade Runner 2049'
    );
    expect(seriesRecommendationRows(owner)).toEqual([]);
    expect(seriesRecommendationRows(hidden)[0]?.items[0]?.name).toBe(
      'Foundation'
    );
    expect(movieRecommendationRows(hidden)).toEqual([]);
  });

  it('returns no rows when the profile has watched nothing', async () => {
    const empty = await serveBecauseYouWatched(
      { uuid, profile: 'nobody' },
      { uuid } as never,
      null,
      {
        fetchList: async () => {
          throw new Error('TMDB should not run for empty history');
        },
      }
    );
    expect(empty.rows).toEqual([]);
  });
});
