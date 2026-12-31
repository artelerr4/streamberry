import { config as appConfig } from '../../../config/index.js';
import { makeRequest } from '../../../utils/http/index.js';
import type {
  ProviderContext,
  SegmentLookup,
  SegmentProvider,
} from '../types.js';
import { parseSkipDb, SKIPDB_MIN_MOVIE_MS } from './skipdb-parse.js';

export { parseSkipDb, SKIPDB_MIN_MOVIE_MS } from './skipdb-parse.js';

/**
 * Movie skip times from SkipDB, matched to this file's length. Data is ODbL.
 */
export const skipDbProvider: SegmentProvider = {
  id: 'skipdb',
  name: 'SkipDB',
  defaultBaseUrl: 'https://api.skipdb.tv/api',
  kinds: ['movie'],
  idKeys: ['imdb'],

  supports(lookup) {
    return (
      lookup.kind === 'movie' &&
      !!lookup.ids.imdb &&
      typeof lookup.runtimeMs === 'number' &&
      lookup.runtimeMs >= SKIPDB_MIN_MOVIE_MS
    );
  },

  async fetch(lookup: SegmentLookup, ctx: ProviderContext) {
    const durationMs = lookup.runtimeMs ?? 0;
    const seconds = Math.round(durationMs / 1000);
    const params = new URLSearchParams({
      imdb_id: String(lookup.ids.imdb),
      duration: String(seconds),
    });
    const response = await makeRequest(
      `${ctx.baseUrl.replace(/\/+$/, '')}/segments?${params}`,
      {
        timeout: ctx.timeoutMs,
        headers: {
          accept: 'application/json',
          'user-agent': appConfig.http.defaultUserAgent,
        },
      }
    );
    // A miss is an empty answer. A failed request must throw so it is not
    // cached as a miss for the negative TTL.
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`SkipDB ${response.status}`);
    return parseSkipDb(await response.json(), durationMs);
  },
};
