import type { Profile, UserData } from '../db/schemas.js';
import { ownerOf } from '../utils/profiles.js';
import {
  KIDS_CAP_MAX_AGE,
  isKidsCap,
  regionOf,
  strictestAge,
  strictestKnownAge,
  type KidsCap,
} from './certification.js';

export const ADULT_CHANNEL =
  /\b(?:adult|nsfw|xxx|porn|erotic|onlyfans|x-rated)\b|18\+/i;

const TITLE_TYPES = new Set([
  'Movie',
  'Series',
  'Episode',
  'Season',
  'Video',
  'MusicVideo',
  'Trailer',
  'Program',
  'TvChannel',
  'LiveTvChannel',
]);

export interface KidsPolicy {
  cap: KidsCap;
  maxAge: number;
  hideUnrated: boolean;
  approvals: Set<string>;
  region: string;
}

export interface KidsTitle {
  Id?: string;
  Type?: string;
  Name?: string | null;
  ChannelName?: string | null;
  ChannelGenres?: string[] | null;
  ChannelOfficialRating?: string | null;
  OfficialRating?: string | null;
  CustomRating?: string | null;
  Genres?: string[] | null;
  ProviderIds?: Record<string, string> | null;
}

export function isKidsProfile(
  profile: Pick<Profile, 'kids'> | null | undefined
): boolean {
  return !!profile?.kids;
}

export function kidsCapOf(profile: Pick<Profile, 'kids' | 'kidsCap'>): KidsCap {
  return isKidsCap(profile.kidsCap) ? profile.kidsCap : 'PG';
}

/** Unrated titles stay hidden unless the parent turned that off. */
export function hideUnratedOf(profile: Pick<Profile, 'hideUnrated'>): boolean {
  return profile.hideUnrated !== false;
}

export function parentLockOf(
  userData: Pick<UserData, 'profiles'>
): string | undefined {
  const owner = ownerOf(userData);
  return owner.parentLock || owner.lock;
}

export function kidsPolicyOf(
  profile: Profile,
  language?: string | null
): KidsPolicy | null {
  if (!profile.kids) return null;
  const cap = kidsCapOf(profile);
  return {
    cap,
    maxAge: KIDS_CAP_MAX_AGE[cap],
    hideUnrated: hideUnratedOf(profile),
    approvals: new Set(profile.kidsApprovals ?? []),
    region: regionOf(language),
  };
}

export function approvalKeys(title: KidsTitle): string[] {
  const keys: string[] = [];
  if (title.Id) keys.push(title.Id);
  const ids = title.ProviderIds ?? {};
  for (const [kind, value] of Object.entries(ids)) {
    if (value) keys.push(`${kind}:${value}`.toLowerCase());
  }
  return keys;
}

export function isApproved(policy: KidsPolicy, title: KidsTitle): boolean {
  return approvalKeys(title).some((key) => policy.approvals.has(key));
}

export function titleAge(title: KidsTitle, region: string): number | null {
  return strictestAge(
    strictestKnownAge(title.OfficialRating, region),
    strictestKnownAge(title.CustomRating, region)
  );
}

export function isAdultChannel(title: KidsTitle): boolean {
  if (ADULT_CHANNEL.test(title.Name ?? '')) return true;
  if ((title.Genres ?? []).some((g) => ADULT_CHANNEL.test(g))) return true;
  if (ADULT_CHANNEL.test(title.OfficialRating ?? '')) return true;
  return false;
}

/** Views, people, genres and collection tiles stay; their titles are filtered later. */
export function isKidsTitle(title: KidsTitle): boolean {
  return TITLE_TYPES.has(title.Type ?? '');
}

/**
 * Whether a kids profile may see this title.
 * Known ratings above the cap never pass. Unrated titles pass only when the
 * parent turned hide-unrated off, or approved that title.
 */
export function kidsAllows(
  policy: KidsPolicy | null,
  title: KidsTitle
): boolean {
  if (!policy) return true;
  if (title.Type === 'Genre' || title.Type === 'MusicGenre') {
    return kidsAllowsChannelGroup(title.Name);
  }
  if (!isKidsTitle(title)) return true;
  // A saved parent approval has to win over the adult-channel and cap checks,
  // or the same title is blocked again on the next visit.
  if (isApproved(policy, title)) return true;
  if (title.Type === 'TvChannel' || title.Type === 'LiveTvChannel') {
    if (isAdultChannel(title)) return false;
    const channelAge = titleAge(title, policy.region);
    // Live channels usually have no certification. Hiding those would empty
    // the guide; a blocked current programme is stripped separately.
    if (channelAge == null) return true;
    return channelAge <= policy.maxAge;
  }
  if (title.Type === 'Program') {
    if (
      isAdultChannel({
        Name: title.ChannelName,
        Genres: title.ChannelGenres,
        OfficialRating: title.ChannelOfficialRating,
      })
    ) {
      return false;
    }
    const channelAge = titleAge(
      { OfficialRating: title.ChannelOfficialRating },
      policy.region
    );
    if (channelAge != null && channelAge > policy.maxAge) return false;
  }
  const age = titleAge(title, policy.region);
  if (age == null) return !policy.hideUnrated;
  return age <= policy.maxAge;
}

export function kidsAllowsChannelGroup(
  name: string | null | undefined
): boolean {
  return !ADULT_CHANNEL.test(name ?? '');
}

const CAP_ORDER = { G: 0, PG: 1, 'PG-13': 2 } as const;

/** A kids session needs a parent PIN to move to a less restricted profile. */
export function kidsSwitchNeedsParent(from: Profile, to: Profile): boolean {
  if (!from.kids) return false;
  if (from.id === to.id) return false;
  if (!to.kids) return true;
  if (CAP_ORDER[kidsCapOf(to)] > CAP_ORDER[kidsCapOf(from)]) return true;
  if (hideUnratedOf(from) && !hideUnratedOf(to)) return true;
  const kept = new Set(from.kidsApprovals ?? []);
  return (to.kidsApprovals ?? []).some((id) => !kept.has(id));
}
