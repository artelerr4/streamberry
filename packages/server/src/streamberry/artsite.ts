import fs from 'node:fs';

const SLUG = /^[a-z0-9-]+$/;
const AVATAR_ID = /^[a-zA-Z0-9_-]+$/;
const MAX_CSS_BYTES = 2_000_000;
const MAX_IMAGE_BYTES = 5_000_000;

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

export function artsiteSlug(value: string): boolean {
  return SLUG.test(value);
}

export function artsiteAvatarId(value: string): boolean {
  return AVATAR_ID.test(value);
}

function cleanBase(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** Prefer the env key; otherwise the trimmed contents of the key file. */
export function artsiteKey(): string | null {
  const direct = (process.env.THIATRO_ARTSITE_KEY || process.env.STREAMBERRY_ARTSITE_KEY)?.trim();
  if (direct) return direct;
  const file = (process.env.THIATRO_ARTSITE_KEY_FILE || process.env.STREAMBERRY_ARTSITE_KEY_FILE)?.trim();
  if (!file) return null;
  try {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    const key = fs.readFileSync(file, 'utf8').trim();
    return key || null;
  } catch {
    return null;
  }
}

export function artsiteBase(): string | null {
  return cleanBase((process.env.THIATRO_ARTSITE_URL || process.env.STREAMBERRY_ARTSITE_URL));
}

export function artsiteConfigured(): boolean {
  return Boolean(artsiteBase() && artsiteKey());
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Proxied gallery copy still names the upstream app; show Streamberry instead. */
export function brandArtsiteCopy(value: string): string {
  return value.replace(/aio\s*streams/gi, 'Streamberry');
}

function publicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function rewriteCatalog(payload: unknown): ArtsiteCatalog {
  const body = payload && typeof payload === 'object' ? payload : {};
  const record = body as Record<string, unknown>;
  const themes = Array.isArray(record.themes) ? record.themes : [];
  const avatars = Array.isArray(record.avatars) ? record.avatars : [];
  return {
    configured: true,
    updatedAt: text(record.updatedAt) || undefined,
    themes: themes.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      const theme = entry as Record<string, unknown>;
      const slug = text(theme.slug);
      if (!artsiteSlug(slug)) return [];
      return [
        {
          id: text(theme.id) || slug,
          slug,
          name: brandArtsiteCopy(text(theme.name) || slug),
          version: text(theme.version),
          description: brandArtsiteCopy(text(theme.description)),
          author: text(theme.author),
          featured: theme.featured === true,
          updatedAt: text(theme.updatedAt),
          previewUrl: publicUrl(theme.previewUrl),
          previewThumbUrl: publicUrl(theme.previewThumbUrl),
          cssUrl: `/api/v1/streamberry/themes/${encodeURIComponent(slug)}.css`,
        },
      ];
    }),
    avatars: avatars.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      const avatar = entry as Record<string, unknown>;
      const id = text(avatar.id);
      if (!artsiteAvatarId(id)) return [];
      return [
        {
          id,
          slug: text(avatar.slug) || id,
          name: brandArtsiteCopy(text(avatar.name) || id),
          imageUrl: `/api/v1/streamberry/avatars/${encodeURIComponent(id)}`,
        },
      ];
    }),
  };
}

async function artsiteFetch(path: string): Promise<Response> {
  const base = artsiteBase();
  const key = artsiteKey();
  if (!base || !key) {
    throw new Error('Art gallery is not configured');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await fetch(`${base}${path}`, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        Accept: '*/*',
        'X-Streamberry-Key': key,
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchArtsiteCatalog(): Promise<ArtsiteCatalog> {
  if (!artsiteConfigured()) {
    return { configured: false, themes: [], avatars: [] };
  }
  const response = await artsiteFetch('/api/streamberry/catalog');
  if (!response.ok) {
    throw new Error(`Art gallery catalog failed (${response.status})`);
  }
  return rewriteCatalog(await response.json());
}

export async function fetchArtsiteCss(
  slug: string
): Promise<{ status: number; body: Buffer; contentType: string }> {
  const response = await artsiteFetch(
    `/api/streamberry/theme/${encodeURIComponent(slug)}.css`
  );
  const body = Buffer.from(await response.arrayBuffer());
  if (body.byteLength > MAX_CSS_BYTES) {
    throw new Error('Theme stylesheet is too large');
  }
  return {
    status: response.status,
    body,
    contentType: 'text/css; charset=utf-8',
  };
}

export async function fetchArtsiteAvatar(
  id: string
): Promise<{ status: number; body: Buffer; contentType: string }> {
  const response = await artsiteFetch(
    `/api/streamberry/avatar/${encodeURIComponent(id)}`
  );
  const body = Buffer.from(await response.arrayBuffer());
  if (body.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('Avatar image is too large');
  }
  const upstream = response.headers.get('content-type') || 'image/png';
  const contentType = upstream.startsWith('image/') ? upstream : 'image/png';
  return { status: response.status, body, contentType };
}
