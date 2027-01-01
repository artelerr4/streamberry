import type { FetchPastCors } from '..';
import { ask } from './bridge';

let requests = 0;

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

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
  ).then(({ status, data, headers }) => {
    const bytes = data ? bytesOf(data) : new Uint8Array(0);
    return new Response(new Blob([bytes]), {
      status: status || 502,
      headers: headers ?? undefined,
    });
  });
};
