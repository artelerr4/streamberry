import type { BaseItemDto } from '@/lib/jellyfin/types';
import type { RecommendationRow } from '@/lib/jellyfin/queries';

export const BASED_ON_YOU = 'based-on-you';

export function recommendationItems(rows: RecommendationRow[]): BaseItemDto[] {
  const seen = new Set<string>();
  const items: BaseItemDto[] = [];
  for (const row of rows) {
    for (const item of row.Items ?? []) {
      if (!item.Id || seen.has(item.Id)) continue;
      seen.add(item.Id);
      items.push(item);
    }
  }
  return items;
}

function hasArt(item: BaseItemDto) {
  return !!(
    item.BackdropImageTags?.[0] ||
    item.ParentBackdropImageTags?.[0] ||
    item.ImageTags?.Primary
  );
}

/** One unused title per tile. A later tile does not reuse an earlier cover. */
export function recommendationTileArt(
  items: BaseItemDto[],
  genres: string[]
): { all?: BaseItemDto; genres: Record<string, BaseItemDto | undefined> } {
  const used = new Set<string>();
  const take = (match: (item: BaseItemDto) => boolean) => {
    const item = items.find(
      (entry) =>
        entry.Id && !used.has(entry.Id) && hasArt(entry) && match(entry)
    );
    if (item?.Id) used.add(item.Id);
    return item;
  };
  const all = take(() => true);
  const assigned: Record<string, BaseItemDto | undefined> = {};
  for (const genre of genres) {
    assigned[genre] =
      take((item) => primaryGenre(item.Genres) === canonicalGenre(genre)) ??
      take(() => true);
  }
  return { all, genres: assigned };
}

const CANONICAL: Record<string, string> = {
  Action: 'Action & Adventure',
  'Action & Adventure': 'Action & Adventure',
  'Science Fiction': 'Sci-Fi & Fantasy',
  Fantasy: 'Sci-Fi & Fantasy',
  'Sci-Fi & Fantasy': 'Sci-Fi & Fantasy',
};

export function canonicalGenre(name: string): string {
  return CANONICAL[name] ?? name;
}

/** One genre per title: skip Drama when a more specific genre is present. */
export function primaryGenre(
  genres: readonly string[] | null | undefined
): string | undefined {
  const names: string[] = [];
  for (const genre of genres ?? []) {
    const name = canonicalGenre(genre);
    if (name && !names.includes(name)) names.push(name);
  }
  return names.find((name) => name !== 'Drama') ?? names[0];
}

export const GENRE_MIN_TITLES = 4;

export function recommendationGenres(items: BaseItemDto[]): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const genre = primaryGenre(item.Genres);
    if (!genre) continue;
    counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= GENRE_MIN_TITLES)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name]) => name);
}

export function filterRecommendationItems(
  items: BaseItemDto[],
  genre?: string | null
): BaseItemDto[] {
  if (!genre) return items;
  const want = canonicalGenre(genre);
  return items.filter((item) => primaryGenre(item.Genres) === want);
}

/** Keep asking while a genre page is empty but the server still has a cursor. */
export function shouldContinueGenrePages(
  items: number,
  nextCursor: string | null | undefined,
  failed: boolean
): boolean {
  return !failed && items === 0 && !!nextCursor;
}

/** Append a page without repeating a title already on screen. */
export function appendUniqueItems(
  seen: BaseItemDto[],
  next: BaseItemDto[]
): BaseItemDto[] {
  const ids = new Set(seen.map((item) => item.Id).filter(Boolean));
  const out = [...seen];
  for (const item of next) {
    if (!item.Id || ids.has(item.Id)) continue;
    ids.add(item.Id);
    out.push(item);
  }
  return out;
}

export function groupItems(
  rows: RecommendationRow[],
  groupId?: string | null
): BaseItemDto[] {
  if (!groupId) return recommendationItems(rows);
  const row = rows.find((entry) => entry.Id === groupId);
  return row?.Items ?? [];
}
