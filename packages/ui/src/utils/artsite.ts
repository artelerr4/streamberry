export const THEME_STORAGE_KEY = 'streamberry_active_theme';
export const AVATAR_STORAGE_KEY = 'streamberry_active_avatar';
export const ARTSITE_EVENT = 'streamberry-artsite';
const THEME_LINK_ID = 'streamberry-artsite-theme';
const SLUG = /^[a-z0-9-]+$/;
const AVATAR_ID = /^[a-zA-Z0-9_-]+$/;

/** Where the native apps look when no Streamberry server has been picked yet. */
export const DEFAULT_ARTSITE_ORIGIN = 'https://streamberry.davetrd.party';
/** Written by packages/web's standalone build: the server it is signed in to. */
const CONNECTED_SERVER_KEY = 'aiostreams-web-server';

let explicitOrigin: string | null = null;

/**
 * Points every theme and avatar request at a Streamberry server, e.g. the one
 * the app is signed in to. Pass a server address or base; only its origin is
 * kept. Pass null to go back to automatic resolution.
 */
export function setArtsiteOrigin(server: string | null | undefined) {
  explicitOrigin = server ? httpOrigin(server) : null;
}

function httpOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function connectedServerOrigin(): string | null {
  try {
    const raw = localStorage.getItem(CONNECTED_SERVER_KEY);
    if (!raw) return null;
    const base = JSON.parse(raw) as unknown;
    return typeof base === 'string' ? httpOrigin(base) : null;
  } catch {
    return null;
  }
}

/**
 * Whether the page is served from a normal hosted web origin, where the
 * Streamberry API lives on the same origin. The native apps bundle the web app
 * and serve it from their own shell origin instead.
 */
function isHostedWebOrigin(): boolean {
  if (typeof window === 'undefined') return true;
  const { origin, protocol, hostname } = window.location;
  if (!origin || origin === 'null') return false;
  if (protocol !== 'http:' && protocol !== 'https:') return false;
  const host = hostname.toLowerCase();
  if (host === 'appassets.androidplatform.net') return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]')
    return false;
  if (host.endsWith('.localhost')) return false;
  return true;
}

/**
 * The prefix for Streamberry artsite paths: '' (same origin) on the hosted web
 * app, otherwise the connected server's origin, else the default server.
 */
export function resolveArtsiteOrigin(baseUrl?: string): string {
  const passed = baseUrl ? httpOrigin(baseUrl) : null;
  if (passed) return passed;
  if (explicitOrigin) return explicitOrigin;
  if (isHostedWebOrigin()) return '';
  return connectedServerOrigin() ?? DEFAULT_ARTSITE_ORIGIN;
}

/** Makes a relative artsite path absolute against the Streamberry server. */
export function resolveArtsiteUrl(
  path: string | null | undefined,
  baseUrl?: string
): string {
  if (!path) return '';
  if (
    /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(path) ||
    /^(?:data|blob):/i.test(path)
  )
    return path;
  const origin = resolveArtsiteOrigin(baseUrl);
  return path.startsWith('/') ? origin + path : origin + '/' + path;
}

export interface ArtsiteTheme {
  id: string;
  slug: string;
  name: string;
  version: string;
  description: string;
  author: string;
  featured: boolean;
  updatedAt: string;
  previewUrl: string | null;
  previewThumbUrl: string | null;
  cssUrl: string;
}

export interface ArtsiteAvatar {
  id: string;
  slug: string;
  name: string;
  imageUrl: string;
}

export interface ArtsiteCatalog {
  configured: boolean;
  updatedAt?: string;
  themes: ArtsiteTheme[];
  avatars: ArtsiteAvatar[];
}

export function themeStylesheet(slug: string, baseUrl?: string): string {
  return resolveArtsiteUrl(
    `/api/v1/streamberry/themes/${encodeURIComponent(slug)}.css`,
    baseUrl
  );
}

export function avatarImage(id: string, baseUrl?: string): string {
  return resolveArtsiteUrl(
    `/api/v1/streamberry/avatars/${encodeURIComponent(id)}`,
    baseUrl
  );
}

function notify() {
  window.dispatchEvent(new Event(ARTSITE_EVENT));
}

export function activeTheme(): string | null {
  try {
    const slug = localStorage.getItem(THEME_STORAGE_KEY);
    return slug && SLUG.test(slug) ? slug : null;
  } catch {
    return null;
  }
}

export function activeAvatar(): string | null {
  try {
    const id = localStorage.getItem(AVATAR_STORAGE_KEY);
    return id && AVATAR_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function applyTheme(slug: string | null) {
  const existing = document.getElementById(THEME_LINK_ID);
  if (!slug || !SLUG.test(slug)) {
    existing?.remove();
    try {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {}
    notify();
    return;
  }
  const link =
    existing instanceof HTMLLinkElement
      ? existing
      : document.createElement('link');
  link.id = THEME_LINK_ID;
  link.rel = 'stylesheet';
  link.href = themeStylesheet(slug);
  if (!existing) document.head.appendChild(link);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, slug);
  } catch {}
  notify();
}

export function applyStoredTheme() {
  const slug = activeTheme();
  if (slug) applyTheme(slug);
}

export function applyAvatar(id: string | null) {
  try {
    if (!id || !AVATAR_ID.test(id)) localStorage.removeItem(AVATAR_STORAGE_KEY);
    else localStorage.setItem(AVATAR_STORAGE_KEY, id);
  } catch {}
  notify();
}

export async function fetchArtsiteCatalog(): Promise<ArtsiteCatalog> {
  const response = await fetch(
    resolveArtsiteUrl('/api/v1/streamberry/themes/catalog')
  );
  if (!response.ok) throw new Error('Could not load themes');
  const data = (await response.json()) as ArtsiteCatalog;
  const themes = Array.isArray(data.themes) ? data.themes : [];
  const avatars = Array.isArray(data.avatars) ? data.avatars : [];
  return {
    configured: Boolean(data.configured),
    updatedAt: data.updatedAt,
    themes: themes.map((theme) => ({
      ...theme,
      previewUrl: theme.previewUrl
        ? resolveArtsiteUrl(theme.previewUrl)
        : theme.previewUrl,
      previewThumbUrl: theme.previewThumbUrl
        ? resolveArtsiteUrl(theme.previewThumbUrl)
        : theme.previewThumbUrl,
      cssUrl: theme.cssUrl
        ? resolveArtsiteUrl(theme.cssUrl)
        : themeStylesheet(theme.slug),
    })),
    avatars: avatars.map((avatar) => ({
      ...avatar,
      imageUrl: avatar.imageUrl
        ? resolveArtsiteUrl(avatar.imageUrl)
        : avatarImage(avatar.id),
    })),
  };
}
