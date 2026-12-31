import { config as appConfig } from '../../../config/index.js';
import { makeRequest } from '../../../utils/http/index.js';
import type {
  ProviderContext,
  SegmentLookup,
  SegmentProvider,
} from '../types.js';
import { parseIntroHater } from './introhater-parse.js';

export { parseIntroHater } from './introhater-parse.js';

/**
 * Community skip times from IntroHater, keyed by imdb:season:episode.
 * Data is ODbL.
 */
export const introHaterProvider: SegmentProvider = {
  id: 'introhater',
  name: 'IntroHater',
  defaultBaseUrl: 'https://introhater.com/api/v1',
  kinds: ['episode'],
  idKeys: ['imdb'],

  supports(lookup) {
    return (
      lookup.kind === 'episode' &&
      !!lookup.ids.imdb &&
      lookup.season != null &&
      lookup.episode != null
    );
  },

  async fetch(lookup: SegmentLookup, ctx: ProviderContext) {
    const videoId = `${lookup.ids.imdb}:${lookup.season}:${lookup.episode}`;
    const response = await makeRequest(
      `${ctx.baseUrl.replace(/\/+$/, '')}/segments/${encodeURIComponent(videoId)}`,
      {
        timeout: ctx.timeoutMs,
        headers: {
          accept: 'application/json',
          'user-agent': appConfig.http.defaultUserAgent,
        },
      }
    );
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`IntroHater ${response.status}`);
    return parseIntroHater(await response.json());
  },
};
