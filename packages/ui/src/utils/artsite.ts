export const THEME_STORAGE_KEY = 'streamberry_active_theme';
export const AVATAR_STORAGE_KEY = 'streamberry_active_avatar';
export const ARTSITE_EVENT = 'streamberry-artsite';
const THEME_LINK_ID = 'streamberry-artsite-theme';
const SLUG = /^[a-z0-9-]+$/;
const AVATAR_ID = /^[a-zA-Z0-9_-]+$/;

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

export function themeStylesheet(slug: string): string {
  return `/api/v1/streamberry/themes/${encodeURIComponent(slug)}.css`;
}

export function avatarImage(id: string): string {
  return `/api/v1/streamberry/avatars/${encodeURIComponent(id)}`;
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
  const response = await fetch('/api/v1/streamberry/themes/catalog');
  if (!response.ok) throw new Error('Could not load themes');
  const data = (await response.json()) as ArtsiteCatalog;
  return {
    configured: Boolean(data.configured),
    updatedAt: data.updatedAt,
    themes: Array.isArray(data.themes) ? data.themes : [],
    avatars: Array.isArray(data.avatars) ? data.avatars : [],
  };
}
