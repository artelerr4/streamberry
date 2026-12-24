import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../index.js';
import { initDb, closeDb } from '../db/index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
import { AIOStreams } from './index.js';
import type { UserData } from '../db/schemas.js';

describe('areYouStillThere autoplay counter', () => {
  before(async () => {
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
  });

  after(async () => {
    await closeDb();
  });

  it('stops autoplay once the episode threshold is reached', async () => {
    const aio = new AIOStreams({
      uuid: 'ays-counter-user',
      encryptedPassword: 'x',
      areYouStillThere: {
        enabled: true,
        episodesBeforeCheck: 3,
        cooldownMinutes: 60,
      },
    } as UserData);

    assert.equal(await aio.shouldStopAutoPlay('series', 'tmdb:9:1:1'), false);
    assert.equal(await aio.shouldStopAutoPlay('series', 'tmdb:9:1:2'), false);
    assert.equal(await aio.shouldStopAutoPlay('series', 'tmdb:9:1:3'), true);
  });
});
