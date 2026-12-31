import type { Profile, UserData } from '../db/schemas.js';
import { ownerOf } from '../utils/profiles.js';
import {
  KIDS_CAP_MAX_AGE,
  isKidsCap,
  minimumAge,
  regionOf,
  strictestAge,
  type KidsCap,
} from './certification.js';

export const ADULT_CHANNEL =
  /\b(?:adult|nsfw|xxx|porn|erotic|onlyfans|18\+|x-rated)\b/i;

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
    minimumAge(title.OfficialRating, region),
    minimumAge(title.CustomRating, region),
    minimumAge(title.OfficialRating, 'US'),
    minimumAge(title.CustomRating, 'US')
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
  if (title.Type === 'TvChannel' || title.Type === 'LiveTvChannel') {
    if (isAdultChannel(title)) return false;
  }
  if (isApproved(policy, title)) return true;
  const age = titleAge(title, policy.region);
  if (age == null) return !policy.hideUnrated;
  return age <= policy.maxAge;
}

export function kidsAllowsChannelGroup(
  name: string | null | undefined
): boolean {
  return !ADULT_CHANNEL.test(name ?? '');
}
