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

  it('keeps None so a required-genre catalog is not narrowed to its first genre', () => {
    assert.equal(
      collectionSourceGenre(
        catalog([
          { name: 'genre', isRequired: true, options: ['None', 'Horror'] },
        ]),
        'None'
      ),
      'None'
    );
    assert.equal(collectionSourceGenre(catalog(), undefined), undefined);
  });
});
