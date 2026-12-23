import { languageToIso6392B } from '@aiostreams/core/src/utils/languages';
import type { SourceInfo } from '@/lib/jellyfin/types';

/** Parsed labels that name no single audio language. */
const NOT_A_LANGUAGE = /^(dual[\s-]?audio|dubbed|multi|original|unknown)$/i;

/** ISO 639-2 code for a Jellyfin code or a parsed language name. */
function languageKey(tag: string): string | undefined {
  const trimmed = tag.trim();
  if (!trimmed || NOT_A_LANGUAGE.test(trimmed)) return undefined;
  return languageToIso6392B(trimmed) ?? trimmed.toLowerCase();
}

/** Versions that failed for this title, until one plays. */
const failed = new Map<string, Set<string>>();

export function noteFailed(itemId: string, source: SourceInfo): void {
  const set = failed.get(itemId) ?? new Set();
  set.add(source.Id!);
  failed.set(itemId, set);
}

export function noteStarted(itemId: string): void {
  failed.delete(itemId);
}

/** Audio languages a version is known to carry, from its tracks or its release. */
export function versionAudioLanguages(source: SourceInfo): string[] {
  const fromTracks = (source.MediaStreams ?? [])
    .filter((stream) => stream.Type === 'Audio' && stream.Language)
    .map((stream) => stream.Language!);
  const fromRelease = source.aiostreams?.languages ?? [];
  return [...fromTracks, ...fromRelease].filter((tag) => languageKey(tag));
}

/**
 * Whether failover may open this version. Unknown languages stay eligible;
 * a version whose known languages miss every preferred one does not.
 */
export function keepsPreferredAudio(
  source: SourceInfo,
  preferred: readonly string[]
): boolean {
  if (!preferred.length) return true;
  const languages = versionAudioLanguages(source);
  if (!languages.length) return true;
  const wanted = new Set(
    preferred.map(languageKey).filter((key): key is string => !!key)
  );
  if (!wanted.size) return true;
  return languages.some((tag) => {
    const key = languageKey(tag);
    return !!key && wanted.has(key);
  });
}

/**
 * The versions after `source` in the list that haven't failed here, to fail
 * over to. When `preferred` is set, versions missing those audio languages
 * are skipped.
 */
export function nextVersions(
  itemId: string,
  versions: SourceInfo[],
  source: SourceInfo,
  preferred: readonly string[] = []
): SourceInfo[] {
  const tried = failed.get(itemId);
  const at = versions.findIndex((v) => v.Id === source.Id);
  return versions
    .slice(at + 1)
    .filter(
      (v) =>
        v.Id !== source.Id &&
        !tried?.has(v.Id!) &&
        keepsPreferredAudio(v, preferred)
    );
}

export type FailoverStep = 'show' | 'reload' | 'next';

/**
 * What a failed version does next. An offer to keep this file on the other
 * player comes before opening a different release.
 */
export function failoverStep(opts: {
  enabled: boolean;
  started: boolean;
  reopened: boolean;
  keepFile: boolean;
}): FailoverStep {
  if (opts.keepFile || !opts.enabled) return 'show';
  if (opts.started && !opts.reopened) return 'reload';
  return 'next';
}
