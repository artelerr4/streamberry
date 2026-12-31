import { Cache } from '../utils/cache.js';
import { IdParser } from '../utils/id-parser.js';
import { makeRequest } from '../utils/http/request.js';
import { TMDBMetadata } from '../metadata/tmdb.js';
import type { UserData } from '../db/schemas.js';
import { tmdbFor } from '../jellyfin/tmdb-titles.js';
import { regionOf, strictestAge, strictestKnownAge } from './certification.js';
import type { KidsTitle } from './policy.js';

const TTL = 7 * 24 * 60 * 60;
const cache = Cache.getInstance<string, string>('kids_certification_v2');

export interface CertificationLookup {
  certification: string | null;
  local: string | null;
  age: number | null;
}

function tmdbClient(userData: UserData): TMDBMetadata | null {
  const own = tmdbFor(userData);
  if (own) return own;
  try {
    return new TMDBMetadata();
  } catch {
    return null;
  }
}

function imdbOf(title: KidsTitle): string | null {
  const raw = title.ProviderIds?.Imdb || title.ProviderIds?.imdb;
  return raw && /^tt\d+$/i.test(raw) ? raw.toLowerCase() : null;
}

/** MPAA / TV mark from Wikidata when TMDB is not configured. */
async function wikidataCertification(imdb: string): Promise<string | null> {
  const key = `wd:${imdb}`;
  const cached = await cache.get(key);
  if (cached !== undefined) return cached || null;
  const query = `SELECT ?ratingLabel WHERE {
    ?item wdt:P345 "${imdb}".
    ?item wdt:P1657 ?rating.
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
  } LIMIT 8`;
  const url =
    'https://query.wikidata.org/sparql?format=json&query=' +
    encodeURIComponent(query);
  let response = await makeRequest(url, {
    timeout: 8000,
    headers: {
      Accept: 'application/sparql-results+json',
      'User-Agent':
        'ThiatroKidsRatings/1.0 (https://github.com/artelerr4/streamberry)',
    },
  });
  if (!response.ok) {
    response = await makeRequest(url, {
      timeout: 8000,
      headers: {
        Accept: 'application/sparql-results+json',
        'User-Agent':
          'ThiatroKidsRatings/1.0 (https://github.com/artelerr4/streamberry)',
      },
    });
  }
  if (!response.ok) return null;
  const json = (await response.json()) as {
    results?: { bindings?: { ratingLabel?: { value?: string } }[] };
  };
  let best: { value: string; age: number } | null = null;
  for (const row of json.results?.bindings ?? []) {
    const value = row.ratingLabel?.value?.trim();
    if (!value) continue;
    const age = strictestKnownAge(value, 'US');
    if (age == null) continue;
    if (!best || age > best.age) best = { value, age };
  }
  if (!best) {
    await cache.set(key, '', TTL);
    return null;
  }
  await cache.set(key, best.value, TTL);
  return best.value;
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
    strictestKnownAge(title.OfficialRating, region),
    strictestKnownAge(title.CustomRating, region)
  );
  if (known != null) {
    return {
      certification: title.OfficialRating ?? title.CustomRating ?? null,
      local: title.CustomRating ?? null,
      age: known,
    };
  }
  const tmdb = tmdbClient(userData);
  if (tmdb) {
    const found = await tmdbIdOf(tmdb, title).catch(() => null);
    if (found) {
      const key = `${found.media}:${found.id}`;
      const cached = await cache.get(key);
      if (cached) {
        return {
          certification: cached,
          local: cached,
          age: strictestKnownAge(cached, region),
        };
      }
      if (cached === undefined) {
        try {
          const picked =
            found.media === 'movie'
              ? await tmdb.getMovieCertification(found.id, region)
              : await tmdb.getTvCertification(found.id, region);
          if (picked && strictestKnownAge(picked, region) != null) {
            await cache.set(key, picked, TTL);
            return {
              certification: picked,
              local: picked,
              age: strictestKnownAge(picked, region),
            };
          }
          await cache.set(key, '', TTL);
        } catch {
          // Fall through to the public certification lookup.
        }
      }
    }
  }
  const imdb = imdbOf(title);
  if (imdb) {
    const picked = await wikidataCertification(imdb).catch(() => null);
    if (picked) {
      return {
        certification: picked,
        local: picked,
        age: strictestKnownAge(picked, region),
      };
    }
  }
  return {
    certification: title.OfficialRating ?? null,
    local: null,
    age: null,
  };
}

export async function fillTitleRating(
  userData: UserData,
  title: KidsTitle,
  language?: string | null
): Promise<KidsTitle> {
  const region = regionOf(language);
  if (
    strictestKnownAge(title.OfficialRating, region) != null ||
    strictestKnownAge(title.CustomRating, region) != null
  ) {
    return title;
  }
  const looked = await lookupCertification(userData, title, language);
  if (!looked.certification) return title;
  return {
    ...title,
    OfficialRating: looked.certification,
    CustomRating: title.CustomRating ?? looked.local,
  };
}
