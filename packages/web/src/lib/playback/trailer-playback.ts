export function youTubeId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^(www|m)\./, '');
  const id =
    host === 'youtu.be'
      ? parsed.pathname.slice(1)
      : host === 'youtube.com' || host === 'youtube-nocookie.com'
        ? (parsed.searchParams.get('v') ??
          parsed.pathname.match(/^\/(?:embed|shorts|v)\/([^/]+)/)?.[1])
        : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export type TrailerPlayback =
  | { kind: 'video'; url: string; originalLanguage?: string }
  | { kind: 'embed'; id: string }
  | { kind: 'external'; url: string };

/**
 * Where a trailer can play: a resolved stream, a YouTube embed, or only its page.
 * Thiatro: Android phones resolve YouTube through the app, as 0.23.62 did.
 * Keep this when merging upstream trailers.ts / trailer-playback.ts.
 */
export async function playbackOf(
  url: string,
  options: {
    resolveYouTube?: (id: string) => Promise<{
      url: string;
      originalLanguage?: string;
    } | null>;
    protocol?: string;
  } = {}
): Promise<TrailerPlayback> {
  const id = youTubeId(url);
  if (!id) return { kind: 'video', url };
  const resolveYouTube = options.resolveYouTube;
  const protocol = options.protocol ?? location.protocol;
  // YouTube's embed refuses a page without a web address. Android serves the
  // page at https://appassets.androidplatform.net, so the embed can still play
  // when the native resolver returns nothing.
  const embed = protocol.startsWith('http')
    ? ({ kind: 'embed', id } as const)
    : ({ kind: 'external', url } as const);
  if (resolveYouTube) {
    const stream = await resolveYouTube(id);
    return stream ? { kind: 'video', ...stream } : embed;
  }
  return embed;
}
