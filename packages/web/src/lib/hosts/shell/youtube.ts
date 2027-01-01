import type { YouTubeStream } from '..';
import { youTubeResolver } from '@/lib/hosts/youtube';
import { ask } from './bridge';
import { fetchFile } from './fetch-file';

let requests = 0;

const viaApp = youTubeResolver(fetchFile);

function nativeResolve(id: string): Promise<YouTubeStream | null> {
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

/**
 * Thiatro: phones play trailers from the app's YouTube resolve, the same
 * path as 0.23.62. If that returns nothing, ask InnerTube through OkHttp
 * (`fetchFile`) because the WebView cannot call YouTube. Keep this when
 * merging upstream youtube.ts.
 */
export async function resolveYouTube(
  id: string
): Promise<YouTubeStream | null> {
  return (await nativeResolve(id)) ?? viaApp(id);
}
