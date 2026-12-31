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
const tmdbIds = Cache.getInstance<string, string>('tmdb_id_conversion');
/** SQLite rejects an oversized `IN` list, so cache reads stay in batches. */
const CACHE_READ_BATCH = 400;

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
  await rememberCertification(key, best.value, imdb);
  return best.value;
}

function stricterCertification(
  current: string | undefined,
  next: string | undefined
): string | undefined {
  if (!next) return current;
  if (!current) return next;
  return (strictestKnownAge(next) ?? -1) > (strictestKnownAge(current) ?? -1)
    ? next
    : current;
}

async function rememberCertification(
  key: string,
  value: string,
  imdb?: string | null
): Promise<void> {
  await cache.set(key, value, TTL);
  if (!imdb || !value) return;
  const current = await cache.get(`imdb:${imdb}`);
  const kept = stricterCertification(current || undefined, value);
  if (kept) await cache.set(`imdb:${imdb}`, kept, TTL);
}

async function readCacheMany(
  store: Cache<string, string>,
  keys: string[]
): Promise<(string | undefined)[]> {
  const out: (string | undefined)[] = [];
  for (let i = 0; i < keys.length; i += CACHE_READ_BATCH) {
    out.push(...(await store.getMany(keys.slice(i, i + CACHE_READ_BATCH))));
  }
  return out;
}

function imdbKey(raw: string | null | undefined): string | null {
  const value = raw?.trim().toLowerCase();
  return value && /^tt\d+$/.test(value) ? value : null;
}

export interface CachedCertificationState {
  ratings: Map<string, string>;
  /** IMDb ids whose lookup finished and found no certification. */
  unrated: Set<string>;
}

/**
 * Certifications already stored for these IMDb ids. This reads the cache only
 * and never calls TMDB or Wikidata, so a guide page can use a rating that a
 * lookup already saved without waiting on the network.
 */
export async function peekCachedCertificationState(
  imdbIds: Iterable<string | null | undefined>
): Promise<CachedCertificationState> {
  const ids = [
    ...new Set(
      [...imdbIds].map(imdbKey).filter((id): id is string => Boolean(id))
    ),
  ];
  const ratings = new Map<string, string>();
  const unrated = new Set<string>();
  if (!ids.length) return { ratings, unrated };

  const [byImdb, byWikidata] = await Promise.all([
    readCacheMany(
      cache,
      ids.map((id) => `imdb:${id}`)
    ),
    readCacheMany(
      cache,
      ids.map((id) => `wd:${id}`)
    ),
  ]);
  ids.forEach((id, index) => {
    // Keep every cached mark. A milder imdb: or wd: hit must not hide a
    // stricter movie: or tv: rating stored for the same IMDb id.
    const hit = stricterCertification(
      byImdb[index] || undefined,
      byWikidata[index] || undefined
    );
    if (hit) ratings.set(id, hit);
  });

  const movieKeys = ids.map((id) => {
    const parsed = IdParser.parse(id, 'movie');
    return parsed ? `${parsed.type}:${parsed.value}:movie` : '';
  });
  const seriesKeys = ids.map((id) => {
    const parsed = IdParser.parse(id, 'series');
    return parsed ? `${parsed.type}:${parsed.value}:series` : '';
  });
  const [movieIds, seriesIds] = await Promise.all([
    readCacheMany(
      tmdbIds,
      movieKeys.map((key) => key || 'missing')
    ),
    readCacheMany(
      tmdbIds,
      seriesKeys.map((key) => key || 'missing')
    ),
  ]);
  const tmdbLookups: { imdb: string; key: string }[] = [];
  ids.forEach((imdb, index) => {
    if (movieIds[index])
      tmdbLookups.push({ imdb, key: `movie:${movieIds[index]}` });
    if (seriesIds[index])
      tmdbLookups.push({ imdb, key: `tv:${seriesIds[index]}` });
  });
  const finishUnrated = (
    tmdbFinished: Map<string, boolean>
  ): CachedCertificationState => {
    ids.forEach((id, index) => {
      if (ratings.has(id)) return;
      // Only a completed lookup writes an empty imdb: entry. A Wikidata miss
      // alone is not finished, because TMDB can still return a rating.
      if (byImdb[index] === '') unrated.add(id);
    });
    return { ratings, unrated };
  };
  if (!tmdbLookups.length) {
    return finishUnrated(new Map(ids.map((id) => [id, true])));
  }
  const cached = await readCacheMany(
    cache,
    tmdbLookups.map((entry) => entry.key)
  );
  const tmdbSeen = new Map<
    string,
    { hits: number; misses: number; reads: number }
  >();
  tmdbLookups.forEach((entry, index) => {
    const hit = cached[index];
    const seen = tmdbSeen.get(entry.imdb) ?? { hits: 0, misses: 0, reads: 0 };
    seen.reads += 1;
    if (hit) {
      seen.hits += 1;
      const kept = stricterCertification(ratings.get(entry.imdb), hit);
      if (kept) ratings.set(entry.imdb, kept);
      unrated.delete(entry.imdb);
    } else if (hit === '') {
      seen.misses += 1;
    }
    tmdbSeen.set(entry.imdb, seen);
  });
  const tmdbFinished = new Map<string, boolean>();
  ids.forEach((id) => tmdbFinished.set(id, true));
  for (const [imdb, seen] of tmdbSeen) {
    // A resolved TMDB id with no cache entry is still unread.
    tmdbFinished.set(
      imdb,
      seen.hits > 0 || (seen.misses === seen.reads && seen.reads > 0)
    );
  }
  return finishUnrated(tmdbFinished);
}

export async function peekCachedCertifications(
  imdbIds: Iterable<string | null | undefined>
): Promise<Map<string, string>> {
  return (await peekCachedCertificationState(imdbIds)).ratings;
}

function tmdbMediaOrder(title: KidsTitle): Array<'movie' | 'tv'> {
  const series =
    title.Type === 'Series' ||
    title.Type === 'Season' ||
    title.Type === 'Episode';
  if (series) return ['tv', 'movie'];
  // A guide programme can be a film or an episode. Try both before treating
  // TMDB as finished with no match.
  if (title.Type === 'Program') return ['movie', 'tv'];
  return ['movie'];
}

async function tmdbIdOf(
  tmdb: TMDBMetadata,
  title: KidsTitle
): Promise<
  | { status: 'found'; id: number; media: 'movie' | 'tv' }
  | { status: 'missing' }
  | { status: 'failed' }
> {
  const ids = title.ProviderIds ?? {};
  const order = tmdbMediaOrder(title);
  if (ids.Tmdb && /^\d+$/.test(ids.Tmdb)) {
    return { status: 'found', id: Number(ids.Tmdb), media: order[0]! };
  }
  const raw = ids.Imdb || ids.Tmdb;
  if (!raw) return { status: 'missing' };
  let sawFailure = false;
  for (const media of order) {
    const parsed = IdParser.parse(raw, media === 'tv' ? 'series' : 'movie');
    if (!parsed) continue;
    const found = await tmdb.lookupTmdbId(parsed);
    if ('id' in found) return { status: 'found', id: found.id, media };
    if ('failed' in found) sawFailure = true;
  }
  return sawFailure ? { status: 'failed' } : { status: 'missing' };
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
  let tmdbFinished = !tmdb;
  if (tmdb) {
    const found = await tmdbIdOf(tmdb, title).catch(
      () => ({ status: 'failed' }) as const
    );
    if (found.status === 'missing') tmdbFinished = true;
    if (found.status === 'found') {
      const key = `${found.media}:${found.id}`;
      const cached = await cache.get(key);
      if (cached) {
        await rememberCertification(key, cached, imdbOf(title));
        return {
          certification: cached,
          local: cached,
          age: strictestKnownAge(cached, region),
        };
      }
      if (cached === '') tmdbFinished = true;
      if (cached === undefined) {
        try {
          const picked =
            found.media === 'movie'
              ? await tmdb.getMovieCertification(found.id, region)
              : await tmdb.getTvCertification(found.id, region);
          if (picked && strictestKnownAge(picked, region) != null) {
            await rememberCertification(key, picked, imdbOf(title));
            return {
              certification: picked,
              local: picked,
              age: strictestKnownAge(picked, region),
            };
          }
          await cache.set(key, '', TTL);
          tmdbFinished = true;
        } catch {
          // Fall through to the public certification lookup.
        }
      }
    }
  }
  const imdb = imdbOf(title);
  let wikidataFinished = false;
  if (imdb) {
    const picked = await wikidataCertification(imdb).catch(() => null);
    if (picked) {
      return {
        certification: picked,
        local: picked,
        age: strictestKnownAge(picked, region),
      };
    }
    wikidataFinished = (await cache.get(`wd:${imdb}`)) !== undefined;
  }
  // Record a finished miss only after both sources that can rate the title
  // have answered. A failed lookup stays unmarked so the next request retries.
  if (imdb && tmdbFinished && wikidataFinished)
    await cache.set(`imdb:${imdb}`, '', TTL);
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
