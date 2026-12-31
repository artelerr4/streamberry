import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseCollectionUrl } from './collection-import.js';

describe('collection import URLs', () => {
  it('accepts public TMDB, Trakt and MDBList list addresses', () => {
    assert.deepEqual(
      parseCollectionUrl('https://www.themoviedb.org/list/12345-staff-picks'),
      {
        kind: 'tmdb-list',
        url: 'https://www.themoviedb.org/list/12345-staff-picks',
        id: '12345',
      }
    );
    assert.equal(
      parseCollectionUrl('https://www.themoviedb.org/collection/10')?.kind,
      'tmdb-collection'
    );
    assert.equal(
      parseCollectionUrl('https://trakt.tv/users/jane/lists/weekend')?.id,
      'jane/weekend'
    );
    assert.equal(
      parseCollectionUrl('https://trakt.tv/users/jane%20doe/lists/week%20end')
        ?.user,
      'jane doe'
    );
    assert.equal(parseCollectionUrl('https://trakt.tv/lists/99')?.id, '99');
    assert.equal(
      parseCollectionUrl('https://mdblist.com/lists/jane/top-films')?.kind,
      'mdblist'
    );
  });

  it('rejects addresses that are not a supported public list', () => {
    assert.equal(parseCollectionUrl(''), null);
    assert.equal(parseCollectionUrl('https://example.com/list/1'), null);
    assert.equal(parseCollectionUrl('not a url'), null);
  });

  it('rejects list addresses with a broken percent encoding', () => {
    assert.equal(
      parseCollectionUrl('https://trakt.tv/users/%FF/lists/weekend'),
      null
    );
    assert.equal(
      parseCollectionUrl('https://mdblist.com/lists/jane/%C3%28'),
      null
    );
  });
});
