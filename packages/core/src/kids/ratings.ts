import { Cache } from '../utils/cache.js';
import { IdParser } from '../utils/id-parser.js';
import { TMDBMetadata } from '../metadata/tmdb.js';
import type { UserData } from '../db/schemas.js';
import { tmdbFor } from '../jellyfin/tmdb-titles.js';
import { minimumAge, regionOf, strictestAge } from './certification.js';
import type { KidsTitle } from './policy.js';

const TTL = 7 * 24 * 60 * 60;
const cache = Cache.getInstance<string, string | null>('kids_certification_v1');

export interface CertificationLookup {
  certification: string | null;
  local: string | null;
  age: number | null;
}

function tmdbClient(userData: UserData): TMDBMetadata | null {
  return tmdbFor(userData);
}

async function tmdbIdOf(
  tmdb: TMDBMetadata,
  title: KidsTitle
): Promise<{ id: number; media: 'movie' | 'tv' } | null> {
  const ids = title.ProviderIds ?? {};
  const series =
    title.Type === 'Series' ||
    title.Type === 'Season' ||
    title.Type === 'Episode';
  const media: 'movie' | 'tv' = series ? 'tv' : 'movie';
  if (ids.Tmdb && /^\d+$/.test(ids.Tmdb)) {
    return { id: Number(ids.Tmdb), media };
  }
  const raw = ids.Imdb || ids.Tmdb;
  if (!raw) return null;
  const parsed = IdParser.parse(raw, series ? 'series' : 'movie');
  if (!parsed) return null;
  const id = await tmdb.resolveTmdbId(parsed);
  return id ? { id, media } : null;
}

/**
 * Certification for a title. Null age means unrated or lookup failed.
 * Failed lookups are not cached as unrated.
 */
export async function lookupCertification(
  userData: UserData,
  title: KidsTitle,
  language?: string | null
): Promise<CertificationLookup> {
  const region = regionOf(language);
  const known = strictestAge(
    minimumAge(title.OfficialRating, region),
    minimumAge(title.CustomRating, region),
    minimumAge(title.OfficialRating, 'US')
  );
  if (known != null) {
    return {
      certification: title.OfficialRating ?? title.CustomRating ?? null,
      local: title.CustomRating ?? null,
      age: known,
    };
  }
  const tmdb = tmdbClient(userData);
  if (!tmdb) {
    return {
      certification: title.OfficialRating ?? null,
      local: null,
      age: null,
    };
  }
  const found = await tmdbIdOf(tmdb, title).catch(() => null);
  if (!found) {
    return {
      certification: title.OfficialRating ?? null,
      local: null,
      age: null,
    };
  }
  const key = `${found.media}:${found.id}:${region}`;
  const cached = await cache.get(key);
  if (cached !== undefined) {
    return {
      certification: cached,
      local: cached,
      age: minimumAge(cached, region) ?? minimumAge(cached, 'US'),
    };
  }
  try {
    const picked =
      found.media === 'movie'
        ? await tmdb.getMovieCertification(found.id, region)
        : await tmdb.getTvCertification(found.id, region);
    await cache.set(key, picked, TTL);
    return {
      certification: picked,
      local: picked,
      age: minimumAge(picked, region) ?? minimumAge(picked, 'US'),
    };
  } catch {
    return { certification: null, local: null, age: null };
  }
}

export async function fillTitleRating(
  userData: UserData,
  title: KidsTitle,
  language?: string | null
): Promise<KidsTitle> {
  if (title.OfficialRating) return title;
  const looked = await lookupCertification(userData, title, language);
  if (!looked.certification) return title;
  return {
    ...title,
    OfficialRating: looked.certification,
    CustomRating: title.CustomRating ?? looked.local,
  };
}
