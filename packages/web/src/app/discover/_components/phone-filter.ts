import type { BaseItemDto } from '@/lib/jellyfin/types';

export const MAINSTREAM_GENRES = [
  'Action',
  'Comedy',
  'Drama',
  'Horror',
  'Science Fiction',
  'Romance',
  'Animation',
  'Documentary',
  'Thriller',
  'Adventure',
];

export type PhoneChip =
  | { id: 'all'; label: string }
  | { id: 'movies'; label: string }
  | { id: 'series'; label: string }
  | { id: string; label: string; genre: string };

export function matchesChip(item: BaseItemDto, chip: PhoneChip) {
  if (chip.id === 'all') return true;
  if (chip.id === 'movies') return item.Type === 'Movie';
  if (chip.id === 'series') return item.Type === 'Series';
  if ('genre' in chip)
    return (item.Genres ?? []).some(
      (g) => g.toLowerCase() === chip.genre.toLowerCase()
    );
  return true;
}

const NON_GENRE = new Set(
  [
    'none',
    'day',
    'week',
    'month',
    'today',
    'weekend',
    'year',
    'english',
    'spanish',
    'french',
    'german',
    'italian',
    'portuguese',
    'japanese',
    'korean',
    'chinese',
    'hindi',
    'arabic',
    'russian',
    'dutch',
    'swedish',
    'norwegian',
    'danish',
    'finnish',
    'polish',
    'turkish',
    'thai',
    'vietnamese',
    'indonesian',
    'hebrew',
    'greek',
    'czech',
    'hungarian',
    'romanian',
    'ukrainian',
  ].map((name) => name.toLowerCase())
);

/** Catalog extras named genre can be windows, years, or languages. */
export function isCatalogGenre(name: string): boolean {
  const key = name.trim();
  if (!key) return false;
  if (/^\d{4}$/.test(key)) return false;
  return !NON_GENRE.has(key.toLowerCase());
}

export function catalogSupportsGenre(
  offered: Array<string | null | undefined>,
  genre: string
): boolean {
  const want = genre.trim().toLowerCase();
  return offered.some((name) => name?.trim().toLowerCase() === want);
}

/** Mainstream genres stay first; obscure catalog genres follow, none dropped. */
export function orderGenreNames(fromServer: string[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const name of [...MAINSTREAM_GENRES, ...fromServer]) {
    const key = name.trim();
    if (!isCatalogGenre(key)) continue;
    const id = key.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(key);
  }
  return ordered;
}

export function deckQuery(chip: PhoneChip): {
  parent: 'movies' | 'series';
  types: 'Movie' | 'Series';
  genre?: string;
} {
  if (chip.id === 'series') return { parent: 'series', types: 'Series' };
  return {
    parent: 'movies',
    types: 'Movie',
    genre: 'genre' in chip ? chip.genre : undefined,
  };
}

export function deckItems(items: BaseItemDto[], chip: PhoneChip, limit = 10) {
  return items.filter((item) => matchesChip(item, chip)).slice(0, limit);
}

/** Alternate movies and series so a genre deck is not filled by movies alone. */
export function interleaveDeck(
  movies: BaseItemDto[],
  series: BaseItemDto[],
  chip: PhoneChip,
  limit = 10
) {
  const left = movies.filter((item) => matchesChip(item, chip));
  const right = series.filter((item) => matchesChip(item, chip));
  if (!right.length) return left.slice(0, limit);
  if (!left.length) return right.slice(0, limit);
  const out: BaseItemDto[] = [];
  const seen = new Set<string>();
  let i = 0;
  let j = 0;
  while (out.length < limit && (i < left.length || j < right.length)) {
    const takeLeft = i < left.length && (j >= right.length || i <= j);
    const next = takeLeft ? left[i++] : right[j++];
    if (!next) continue;
    if (next.Id && seen.has(next.Id)) continue;
    if (next.Id) seen.add(next.Id);
    out.push(next);
  }
  return out;
}

/** Keep the first copy of each id when catalog pages overlap. */
export function uniqueItems(items: BaseItemDto[]): BaseItemDto[] {
  const seen = new Set<string>();
  const out: BaseItemDto[] = [];
  for (const item of items) {
    if (item.Id) {
      if (seen.has(item.Id)) continue;
      seen.add(item.Id);
    }
    out.push(item);
  }
  return out;
}

export function hasGenreArt(item: BaseItemDto): boolean {
  return !!(
    item.BackdropImageTags?.[0] ||
    item.ParentBackdropImageTags?.[0] ||
    item.ImageTags?.Primary
  );
}

/**
 * One unused title per genre. A tile with no unused match gets no artwork,
 * rather than the current hero or another genre's cover.
 */
export function assignGenreArt(
  genres: string[],
  items: BaseItemDto[]
): Record<string, BaseItemDto | undefined> {
  const used = new Set<string>();
  const assigned: Record<string, BaseItemDto | undefined> = {};
  for (const genre of genres) {
    const match = items.find((item) => {
      if (!item.Id || used.has(item.Id) || !hasGenreArt(item)) return false;
      return (item.Genres ?? []).some(
        (name) => name.toLowerCase() === genre.toLowerCase()
      );
    });
    if (match?.Id) used.add(match.Id);
    assigned[genre] = match;
  }
  return assigned;
}

export function nextDeckIndex(index: number, dir: -1 | 1, length: number) {
  if (length <= 0) return 0;
  return (index + dir + length) % length;
}

/** A later swipe still advances, even if the previous turn has not finished. */
export function advanceDeck(
  index: number,
  dir: -1 | 1,
  length: number,
  steps = 1
) {
  let next = index;
  for (let i = 0; i < steps; i++) next = nextDeckIndex(next, dir, length);
  return next;
}
