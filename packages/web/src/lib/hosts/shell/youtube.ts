import type { YouTubeStream } from '..';
import { ask } from './bridge';

let requests = 0;

/**
 * Thiatro: phones and desktop play trailers from the app's native YouTube
 * resolve, the same path as 0.23.62. Keep this when merging upstream
 * youtube.ts. Android adds an OkHttp fallback in `android.ts`; desktop
 * must not wait on `fetch-file`, which that app does not answer.
 */
export function resolveYouTube(id: string): Promise<YouTubeStream | null> {
  const request = String(++requests);
  return ask({ type: 'youtube-resolve', request, id }, 'youtube-resolved', {
    timeoutMs: 20_000,
    matches: (m) => m.request === request,
  })
    .then(({ url, originalLanguage }) =>
      url ? { url, originalLanguage } : null
    )
    .catch(() => null);
}
