import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  kidsAllows,
  kidsAllowsChannelGroup,
  kidsPolicyOf,
  kidsSwitchNeedsParent,
} from './policy.js';
import { migrateKidsProfiles } from '../utils/profiles.js';
import type { Profile } from '../db/schemas.js';

const kids: Profile = {
  id: 'kid',
  name: 'Kid',
  kids: true,
  kidsCap: 'PG',
  hideUnrated: true,
};

describe('kids policy', () => {
  it('leaves ordinary profiles unfiltered', () => {
    assert.equal(kidsPolicyOf({ id: 'sam', name: 'Sam' }), null);
    assert.equal(
      kidsAllows(null, { Type: 'Movie', OfficialRating: 'R' }),
      true
    );
  });

  it('hides titles above the cap and unrated titles by default', () => {
    const policy = kidsPolicyOf(kids, 'en-US')!;
    assert.equal(
      kidsAllows(policy, { Type: 'Movie', OfficialRating: 'PG' }),
      true
    );
    assert.equal(
      kidsAllows(policy, { Type: 'Movie', OfficialRating: 'TV-Y7' }),
      true
    );
    assert.equal(
      kidsAllows(policy, { Type: 'Movie', OfficialRating: 'PG-13' }),
      false
    );
    assert.equal(
      kidsAllows(policy, { Type: 'Series', OfficialRating: 'TV-14' }),
      false
    );
    assert.equal(kidsAllows(policy, { Type: 'Movie' }), false);
    assert.equal(
      kidsAllows(kidsPolicyOf(kids, 'es')!, {
        Type: 'Movie',
        OfficialRating: 'A',
      }),
      false
    );
  });

  it('can show unrated titles and honour a parent approval', () => {
    const open = kidsPolicyOf({ ...kids, hideUnrated: false })!;
    assert.equal(kidsAllows(open, { Type: 'Movie' }), true);
    const approved = kidsPolicyOf({
      ...kids,
      kidsApprovals: ['abc'],
    })!;
    assert.equal(
      kidsAllows(approved, { Id: 'abc', Type: 'Movie', OfficialRating: 'R' }),
      true
    );
    const byImdb = kidsPolicyOf({
      ...kids,
      kidsApprovals: ['imdb:tt0111161'],
    })!;
    assert.equal(
      kidsAllows(byImdb, {
        Id: 'program-1',
        Type: 'Program',
        OfficialRating: 'R',
        ProviderIds: { Imdb: 'tt0111161' },
      }),
      true
    );
  });

  it('keeps collection tiles and hides adult live groups', () => {
    const policy = kidsPolicyOf(kids)!;
    assert.equal(kidsAllows(policy, { Type: 'BoxSet', Name: 'Pixar' }), true);
    assert.equal(
      kidsAllows(policy, {
        Type: 'TvChannel',
        Name: 'Adult Swim Late',
        Genres: ['Adult'],
      }),
      false
    );
    assert.equal(kidsAllowsChannelGroup('News'), true);
    assert.equal(kidsAllowsChannelGroup('Adult'), false);
    assert.equal(kidsAllowsChannelGroup('18+'), false);
    assert.equal(
      kidsAllows(policy, {
        Type: 'TvChannel',
        Name: 'Channel 18+',
      }),
      false
    );
    assert.equal(
      kidsAllows(policy, { Type: 'TvChannel', Name: 'Channel 4' }),
      true
    );
    assert.equal(
      kidsAllows(policy, {
        Type: 'TvChannel',
        Name: 'Channel 4',
        OfficialRating: 'R',
      }),
      false
    );
    assert.equal(
      kidsAllows(policy, {
        Type: 'Program',
        Name: 'Kids Show',
        ChannelName: 'Adult Channel 0',
        OfficialRating: 'PG',
      }),
      false
    );
    assert.equal(
      kidsAllows(policy, {
        Type: 'Program',
        Name: 'Kids Show',
        ChannelName: 'Late Night',
        ChannelGenres: ['Adult'],
        OfficialRating: 'PG',
      }),
      false
    );
    assert.equal(
      kidsAllows(policy, {
        Type: 'Program',
        Name: 'Kids Show',
        ChannelName: 'Late Night',
        ChannelOfficialRating: 'R',
        OfficialRating: 'PG',
      }),
      false
    );
    const approved = kidsPolicyOf({
      ...kids,
      kidsApprovals: ['adult-1', 'prog-1'],
    })!;
    assert.equal(
      kidsAllows(approved, {
        Id: 'adult-1',
        Type: 'TvChannel',
        Name: 'Adult Channel 0',
        Genres: ['Adult'],
      }),
      true
    );
    assert.equal(
      kidsAllows(approved, {
        Id: 'prog-1',
        Type: 'Program',
        Name: 'Kids Show',
        ChannelName: 'Adult Channel 0',
        OfficialRating: 'PG',
      }),
      true
    );
  });

  it('does not turn kids mode on for existing profiles', () => {
    const config = {
      profiles: [
        { id: '', name: 'Owner' },
        { id: 'sam', name: 'Sam' },
      ] as Profile[],
    };
    migrateKidsProfiles(config);
    assert.equal(config.profiles[1]?.kids, undefined);
    const withKids = {
      profiles: [
        { id: '', kids: true, kidsCap: 'G' },
        { id: 'kid', name: 'Kid', kids: true },
      ] as Profile[],
    };
    migrateKidsProfiles(withKids);
    assert.equal(withKids.profiles[0]?.kids, undefined);
    assert.equal(withKids.profiles[1]?.kidsCap, 'PG');
  });

  it('asks a parent before a less restricted kids profile', () => {
    const strict: Profile = { ...kids, hideUnrated: true, kidsApprovals: [] };
    assert.equal(
      kidsSwitchNeedsParent(strict, {
        ...strict,
        id: 'other',
        hideUnrated: false,
      }),
      true
    );
    assert.equal(
      kidsSwitchNeedsParent(strict, {
        ...strict,
        id: 'other',
        kidsApprovals: ['tt1'],
      }),
      true
    );
    assert.equal(
      kidsSwitchNeedsParent(strict, { ...strict, id: 'other', kidsCap: 'G' }),
      false
    );
    assert.equal(
      kidsSwitchNeedsParent(strict, { id: '', name: 'Owner' }),
      true
    );
  });
});
