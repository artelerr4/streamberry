import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tmdbGenreNames } from './tmdb-genres.js';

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
