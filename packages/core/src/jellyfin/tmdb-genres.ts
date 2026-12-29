/** TMDB movie and TV genre ids, as recommendation lists report them. */
const MOVIE: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Science Fiction',
  10770: 'TV Movie',
  53: 'Thriller',
  10752: 'War',
  37: 'Western',
};

const TV: Record<number, string> = {
  10759: 'Action & Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  10762: 'Kids',
  9648: 'Mystery',
  10763: 'News',
  10764: 'Reality',
  10765: 'Sci-Fi & Fantasy',
  10766: 'Soap',
  10767: 'Talk',
  10768: 'War & Politics',
  37: 'Western',
};

const CANONICAL: Record<string, string> = {
  Action: 'Action & Adventure',
  'Action & Adventure': 'Action & Adventure',
  'Science Fiction': 'Sci-Fi & Fantasy',
  Fantasy: 'Sci-Fi & Fantasy',
  'Sci-Fi & Fantasy': 'Sci-Fi & Fantasy',
};

/** Movie and TV names that mean the same shelf. */
export function canonicalGenre(name: string): string {
  return CANONICAL[name] ?? name;
}

/**
 * One genre for a title. Drama is skipped when a more specific genre is
 * present; otherwise the first TMDB genre wins.
 */
export function primaryGenre(
  genres: readonly string[] | undefined
): string | undefined {
  const names: string[] = [];
  for (const genre of genres ?? []) {
    const name = canonicalGenre(genre);
    if (name && !names.includes(name)) names.push(name);
  }
  return names.find((name) => name !== 'Drama') ?? names[0];
}

/** TMDB discover ids for a canonical genre, movies and shows separately. */
export function discoverGenreIds(genre: string): {
  movie: number[];
  tv: number[];
} {
  const name = canonicalGenre(genre);
  if (name === 'Action & Adventure') return { movie: [28, 12], tv: [10759] };
  if (name === 'Sci-Fi & Fantasy') return { movie: [878, 14], tv: [10765] };
  const movie = Object.entries(MOVIE).find(
    ([, label]) => canonicalGenre(label) === name
  );
  const tv = Object.entries(TV).find(
    ([, label]) => canonicalGenre(label) === name
  );
  return {
    movie: movie ? [Number(movie[0])] : [],
    tv: tv ? [Number(tv[0])] : [],
  };
}

/** Genre names for the ids on a TMDB recommendation or similar title. */
export function tmdbGenreNames(
  mediaType: 'movie' | 'tv',
  ids: readonly number[] | undefined
): string[] {
  const table = mediaType === 'movie' ? MOVIE : TV;
  const names: string[] = [];
  for (const id of ids ?? []) {
    const name = table[id];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}
