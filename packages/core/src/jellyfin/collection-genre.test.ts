import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../index.js';
import { collectionSourceGenre } from './library.js';
import type { Catalog } from './dto.js';

const catalog = (extra?: Catalog['extra']): Catalog =>
  ({
    type: 'movie',
    id: 'horror.movies',
    name: 'Horror Movies',
    extra,
  }) as Catalog;

describe('collection source genre', () => {
  it('keeps a genre the catalog declares', () => {
    assert.equal(
      collectionSourceGenre(
        catalog([{ name: 'genre', options: ['Horror'] }]),
        'Horror'
      ),
      'Horror'
    );
  });

  it('drops a genre the catalog does not declare, so the list is still read', () => {
    assert.equal(collectionSourceGenre(catalog(), 'Horror'), undefined);
    assert.equal(collectionSourceGenre(catalog([]), 'Horror'), undefined);
  });

  it('treats None and a missing genre as the whole catalog', () => {
    assert.equal(
      collectionSourceGenre(
        catalog([{ name: 'genre', options: ['None', 'Horror'] }]),
        'None'
      ),
      undefined
    );
    assert.equal(collectionSourceGenre(catalog(), undefined), undefined);
  });
});
