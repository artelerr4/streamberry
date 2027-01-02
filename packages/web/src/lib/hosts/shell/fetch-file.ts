import type { FetchPastCors } from '..';
import { responseFromFetchedFile } from '@/lib/image-bytes';
import { ask } from './bridge';

let requests = 0;

/**
 * Thiatro: Android WebView `fetch` cannot read a poster that redirects to a
 * CDN without CORS, and cannot call YouTube. The app fetches those with
 * OkHttp. Keep this when merging upstream shell hosts.
 */
export const fetchFile: FetchPastCors = (url, init) => {
  const request = String(++requests);
  return ask(
    {
      type: 'fetch-file',
      request,
      url,
      method: init.method ?? 'GET',
      headers: init.headers,
      body: init.body,
    },
    'file-fetched',
    { timeoutMs: 20_000, matches: (m) => m.request === request }
  ).then(({ status, data, headers }) =>
    responseFromFetchedFile(status, data, headers)
  );
};
