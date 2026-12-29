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
