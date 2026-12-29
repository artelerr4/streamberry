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
      take((item) =>
        (item.Genres ?? []).some(
          (name) => name.toLowerCase() === genre.toLowerCase()
        )
      ) ?? take(() => true);
  }
  return { all, genres: assigned };
}

export function recommendationGenres(items: BaseItemDto[]): string[] {
  const names = new Set<string>();
  for (const item of items) {
    for (const genre of item.Genres ?? []) {
      if (genre) names.add(genre);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export function filterRecommendationItems(
  items: BaseItemDto[],
  genre?: string | null
): BaseItemDto[] {
  if (!genre) return items;
  const want = genre.toLowerCase();
  return items.filter((item) =>
    (item.Genres ?? []).some((name) => name.toLowerCase() === want)
  );
}

export function groupItems(
  rows: RecommendationRow[],
  groupId?: string | null
): BaseItemDto[] {
  if (!groupId) return recommendationItems(rows);
  const row = rows.find((entry) => entry.Id === groupId);
  return row?.Items ?? [];
}
