import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import '../index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
import { closeDb, initDb } from '../db/index.js';
import { Cache } from '../utils/cache.js';
import {
  peekCachedCertificationState,
  peekCachedCertifications,
} from './ratings.js';

const certifications = Cache.getInstance<string, string>(
  'kids_certification_v2'
);
const tmdbIds = Cache.getInstance<string, string>('tmdb_id_conversion');

describe('cached kids certifications', () => {
  before(async () => {
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
  });

  after(async () => {
    await closeDb();
  });

  it('returns a Wikidata rating already stored for an IMDb id', async () => {
    await certifications.set('wd:tt0111161', 'R', 60);
    const found = await peekCachedCertifications(['TT0111161', 'tt0000001']);
    assert.equal(found.get('tt0111161'), 'R');
    assert.equal(found.has('tt0000001'), false);
  });

  it('returns a TMDB rating when only the id conversion is cached', async () => {
    await tmdbIds.set('imdbId:tt1375666:movie', '27205', 60);
    await certifications.set('movie:27205', 'PG-13', 60);
    const found = await peekCachedCertifications(['tt1375666']);
    assert.equal(found.get('tt1375666'), 'PG-13');
  });

  it('keeps the stricter mark when caches disagree', async () => {
    await certifications.set('wd:tt7654321', 'PG', 60);
    await certifications.set('imdb:tt7654321', 'PG', 60);
    await tmdbIds.set('imdbId:tt7654321:series', '1396', 60);
    await certifications.set('tv:1396', 'TV-MA', 60);
    const found = await peekCachedCertifications(['tt7654321']);
    assert.equal(found.get('tt7654321'), 'TV-MA');
  });

  it('ignores a cached miss and does not invent a rating', async () => {
    await certifications.set('wd:tt9999999', '', 60);
    const found = await peekCachedCertifications(['tt9999999']);
    assert.equal(found.has('tt9999999'), false);
    const state = await peekCachedCertificationState(['tt9999999']);
    assert.equal(state.unrated.has('tt9999999'), false);
    await certifications.set('imdb:tt9999999', '', 60);
    const finished = await peekCachedCertificationState(['tt9999999']);
    assert.equal(finished.unrated.has('tt9999999'), true);
  });

  it('does not treat a Wikidata miss as finished while TMDB is unread', async () => {
    await certifications.set('wd:tt8888888', '', 60);
    await tmdbIds.set('imdbId:tt8888888:movie', '550', 60);
    const state = await peekCachedCertificationState(['tt8888888']);
    assert.equal(state.ratings.has('tt8888888'), false);
    assert.equal(state.unrated.has('tt8888888'), false);
  });
});
