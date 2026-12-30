/** Device setting, read from `index.html` before the app loads. */
export const STARTUP_SETTING_KEY = 'aiostreams-web-interface-startup-animation';

/** Marks this tab as having already started, so reloads skip the animation. */
export const STARTUP_SESSION_KEY = 'thiatro-startup';

/** Full play of the startup animation, dissolve included. */
export const STARTUP_MS = 3000;

/** Always removes the splash, even if the animation never finishes. */
export const STARTUP_LIMIT_MS = 4000;

export function playbackDeepLink(href: string): boolean {
  try {
    const url = new URL(href, 'https://thiatro.local');
    const hash = url.hash.replace(/^#/, '');
    const path = (hash.startsWith('/') ? hash : url.pathname).split('?')[0];
    return /^\/play(\/|$)/.test(path);
  } catch {
    return false;
  }
}

export function startupAnimationOn(raw: string | null): boolean {
  if (raw == null) return true;
  try {
    return JSON.parse(raw) !== false;
  } catch {
    return true;
  }
}

export function shouldPlayStartup(opts: {
  seen: boolean;
  enabled: boolean;
  reducedMotion: boolean;
  playback: boolean;
}): boolean {
  return !opts.seen && opts.enabled && !opts.reducedMotion && !opts.playback;
}

export function playbackAppLink(raw: string): boolean {
  const link = raw.trim();
  return /^thiatro:\/\/play\//i.test(link) || /^thiatro:\/\/open\?/i.test(link);
}

/** Matches `lib/device.ts`: a TV never takes the phone poster wall. */
export function startupIsTv(opts: {
  hostTv?: boolean;
  platform?: string;
  tizen?: boolean;
  webos?: boolean;
  xbox?: boolean;
  tvLayout?: string | null;
}): boolean {
  if (opts.hostTv) return true;
  if (
    opts.platform === 'tizen' ||
    opts.platform === 'webos' ||
    opts.platform === 'tvos'
  )
    return true;
  if (opts.tizen || opts.webos || opts.xbox) return true;
  return opts.tvLayout === 'on';
}

export function startupUsesPosterWall(opts: {
  tv: boolean;
  coarsePointer: boolean;
  shortSide: number;
}): boolean {
  return !opts.tv && opts.coarsePointer && opts.shortSide < 600;
}
