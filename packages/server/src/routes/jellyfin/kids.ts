import type { Request } from 'express';
import {
  decryptString,
  fillTitleRating,
  isKidsProfile,
  kidsAllows,
  kidsAllowsChannelGroup,
  kidsPolicyOf,
  regionOf,
  strictestKnownAge,
  kidsSwitchNeedsParent,
  parentLockOf,
  PROFILE_PIN_PATTERN,
  profilesOf,
  UserRepository,
  verifyHash,
  type JellyfinItem,
  type KidsPolicy,
  type Profile,
  type UserData,
} from '@aiostreams/core';
import { attemptLimiter } from '../../middlewares/ratelimit.js';
import type { JellyfinRequestContext } from './context.js';

const parentAttempts = attemptLimiter(15 * 60, 5, 'jellyfin-parent-pin');

/** Session unlocks: a parent PIN opened this title until the token ends. */
const unlocked = new Map<string, Set<string>>();

export function kidsLanguage(
  req: Request,
  ctx: JellyfinRequestContext
): string {
  const header = req.headers['accept-language'];
  const raw = Array.isArray(header) ? header[0] : header;
  return raw?.split(',')[0]?.trim() || 'en-US';
}

export function policyFor(
  ctx: JellyfinRequestContext,
  req?: Request
): KidsPolicy | null {
  return kidsPolicyOf(ctx.profile, req ? kidsLanguage(req, ctx) : 'en-US');
}

function unlockKey(ctx: JellyfinRequestContext): string {
  return `${ctx.uuid}:${ctx.profile.id}:${ctx.token}`;
}

export function rememberUnlock(ctx: JellyfinRequestContext, itemId: string) {
  const key = unlockKey(ctx);
  const set = unlocked.get(key) ?? new Set<string>();
  set.add(itemId);
  unlocked.set(key, set);
}

export function isUnlocked(
  ctx: JellyfinRequestContext,
  itemId: string
): boolean {
  return unlocked.get(unlockKey(ctx))?.has(itemId) ?? false;
}

/** A cached kids list would hide a title this session just unlocked. */
export function sessionHasUnlocks(ctx: JellyfinRequestContext): boolean {
  return (unlocked.get(unlockKey(ctx))?.size ?? 0) > 0;
}

async function rated(
  ctx: JellyfinRequestContext,
  item: JellyfinItem,
  language: string
): Promise<JellyfinItem> {
  // A channel id can resolve to a movie or series certification. That rating
  // is not the channel's, and using it would hide an otherwise visible channel.
  if (item.Type === 'TvChannel' || item.Type === 'LiveTvChannel') return item;
  // A guide already carrying a certification does not need another lookup.
  const region = regionOf(language);
  if (
    strictestKnownAge(item.OfficialRating as string | undefined, region) !=
      null ||
    strictestKnownAge(item.CustomRating as string | undefined, region) != null
  ) {
    return item;
  }
  const filledKnown = await fillTitleRating(
    ctx.userData,
    {
      Id: item.Id,
      Type: item.Type,
      Name: item.Name,
      OfficialRating: item.OfficialRating as string | undefined,
      CustomRating: item.CustomRating as string | undefined,
      Genres: item.Genres as string[] | undefined,
      ProviderIds: item.ProviderIds as Record<string, string> | undefined,
    },
    language
  );
  if (filledKnown.OfficialRating === item.OfficialRating) return item;
  return {
    ...item,
    OfficialRating: filledKnown.OfficialRating ?? item.OfficialRating,
    CustomRating: filledKnown.CustomRating ?? item.CustomRating,
  };
}

async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (let i = next++; i < items.length; i = next++) {
        out[i] = await fn(items[i]!);
      }
    })
  );
  return out;
}

export async function filterKidsItems(
  ctx: JellyfinRequestContext,
  items: JellyfinItem[],
  language = 'en-US'
): Promise<JellyfinItem[]> {
  const policy = kidsPolicyOf(ctx.profile, language);
  if (!policy) return items;
  const region = regionOf(language);
  const needsLookup = items.some(
    (item) =>
      item.Type !== 'TvChannel' &&
      item.Type !== 'LiveTvChannel' &&
      strictestKnownAge(item.OfficialRating as string | undefined, region) ==
        null &&
      strictestKnownAge(item.CustomRating as string | undefined, region) == null
  );
  const filled = needsLookup
    ? await mapLimited(items, 6, (item) => rated(ctx, item, language))
    : items;
  return filled.filter(
    (item) => isUnlocked(ctx, item.Id) || kidsAllows(policy, item)
  );
}

/** Drop a nested current programme a kids profile may not see. */
export async function stripKidsCurrentPrograms(
  ctx: JellyfinRequestContext,
  items: JellyfinItem[],
  language = 'en-US'
): Promise<JellyfinItem[]> {
  if (!kidsPolicyOf(ctx.profile, language)) return items;
  const out: JellyfinItem[] = [];
  for (const item of items) {
    const program = item.CurrentProgram as JellyfinItem | undefined;
    if (!program || !(await kidsBlocksItem(ctx, program, language))) {
      out.push(item);
      continue;
    }
    const { CurrentProgram: _blocked, ...rest } = item;
    out.push(rest);
  }
  return out;
}

export async function kidsBlocksItem(
  ctx: JellyfinRequestContext,
  item: JellyfinItem,
  language = 'en-US'
): Promise<boolean> {
  const policy = kidsPolicyOf(ctx.profile, language);
  if (!policy) return false;
  if (isUnlocked(ctx, item.Id)) return false;
  const filled = await rated(ctx, item, language);
  return !kidsAllows(policy, filled);
}

export function filterKidsChannelGroups(groups: string[]): string[] {
  return groups.filter((name) => kidsAllowsChannelGroup(name));
}

export async function parentPinOpens(
  ctx: JellyfinRequestContext,
  pin: string
): Promise<boolean> {
  const lock = parentLockOf(ctx.userData);
  if (!lock) return false;
  if (!pin) return false;
  const key = `${ctx.uuid}:parent`;
  if (!(await parentAttempts.take(key))) return false;
  if (PROFILE_PIN_PATTERN.test(pin) && (await verifyHash(pin, lock))) {
    await parentAttempts.reset(key);
    return true;
  }
  return false;
}

export function leavingKidsNeedsParent(from: Profile, to: Profile): boolean {
  return kidsSwitchNeedsParent(from, to);
}

export async function saveKidsApprovals(
  ctx: JellyfinRequestContext,
  profileId: string,
  approvals: string[]
): Promise<UserData> {
  const password = decryptString(ctx.encryptedPassword);
  if (!password.success) {
    throw new Error('Could not save approvals');
  }
  const current = await UserRepository.getUser(ctx.uuid, password.data);
  const profiles = profilesOf(current).map((profile) =>
    profile.id === profileId
      ? { ...profile, kidsApprovals: approvals.slice(0, 500) }
      : profile
  );
  const next = { ...current, profiles };
  await UserRepository.updateUser(ctx.uuid, password.data, next);
  return next;
}
