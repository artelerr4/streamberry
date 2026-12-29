import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalGenre,
  discoverGenreIds,
  primaryGenre,
  tmdbGenreNames,
} from './tmdb-genres.js';

describe('tmdbGenreNames', () => {
  it('names movie recommendation genre ids', () => {
    assert.deepEqual(tmdbGenreNames('movie', [878, 12, 878]), [
      'Science Fiction',
      'Adventure',
    ]);
  });

  it('names TV recommendation genre ids', () => {
    assert.deepEqual(tmdbGenreNames('tv', [10765, 18]), [
      'Sci-Fi & Fantasy',
      'Drama',
    ]);
  });
});

describe('primaryGenre', () => {
  it('merges movie and TV names and prefers a specific genre over Drama', () => {
    assert.equal(canonicalGenre('Action'), 'Action & Adventure');
    assert.equal(canonicalGenre('Science Fiction'), 'Sci-Fi & Fantasy');
    assert.equal(primaryGenre(['Drama', 'Crime', 'Mystery']), 'Crime');
    assert.equal(primaryGenre(['Drama']), 'Drama');
    assert.deepEqual(discoverGenreIds('Action'), {
      movie: [28, 12],
      tv: [10759],
    });
  });
});
