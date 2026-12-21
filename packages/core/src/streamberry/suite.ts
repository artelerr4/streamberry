/**
 * Streamberry Suite companion services.
 *
 * URLs come from STREAMBERRY_* environment variables so a Dokploy deploy can
 * pre-populate internal container addresses. API keys stay on the server.
 */

export type StreamberryServiceId =
  | 'aiometadata'
  | 'pictorium'
  | 'subsyncer'
  | 'nzbhydra'
  | 'prowlarr';

export interface StreamberryService {
  id: StreamberryServiceId;
  name: string;
  role: string;
  url: string | null;
  configured: boolean;
  preconfigured: boolean;
}

function cleanUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function envUrl(...names: string[]): string | null {
  for (const name of names) {
    const url = cleanUrl(process.env[name]);
    if (url) return url;
  }
  return null;
}

function envSet(...names: string[]): boolean {
  return names.some((name) => Boolean(process.env[name]?.trim()));
}

export function streamberrySuite(): {
  services: StreamberryService[];
} {
  const aiometadata = envUrl('THIATRO_AIOMETADATA_URL', 'STREAMBERRY_AIOMETADATA_URL');
  const pictorium = envUrl('THIATRO_PICTORIUM_URL', 'STREAMBERRY_PICTORIUM_URL');
  const subsyncer = envUrl('THIATRO_SUBSYNCER_URL', 'STREAMBERRY_SUBSYNCER_URL');
  const nzbhydra = envUrl('THIATRO_NZBHYDRA_URL', 'STREAMBERRY_NZBHYDRA_URL', 'BUILTIN_NZBHYDRA_URL');
  const prowlarr = envUrl('THIATRO_PROWLARR_URL', 'STREAMBERRY_PROWLARR_URL', 'BUILTIN_PROWLARR_URL');

  return {
    services: [
      {
        id: 'aiometadata',
        name: 'AIOMetadata',
        role: 'Metadata and catalogs',
        url: aiometadata,
        configured: Boolean(aiometadata),
        preconfigured: Boolean(aiometadata),
      },
      {
        id: 'pictorium',
        name: 'Pictorium',
        role: 'Custom posters',
        url: pictorium,
        configured: Boolean(pictorium),
        preconfigured: Boolean(pictorium),
      },
      {
        id: 'subsyncer',
        name: 'SubSyncer',
        role: 'Pre-synced subtitles',
        url: subsyncer,
        configured: Boolean(subsyncer),
        preconfigured: Boolean(subsyncer),
      },
      {
        id: 'nzbhydra',
        name: 'NZBHydra2',
        role: 'Usenet indexer',
        url: nzbhydra,
        configured: Boolean(nzbhydra),
        preconfigured:
          Boolean(nzbhydra) &&
          envSet('THIATRO_NZBHYDRA_API_KEY', 'STREAMBERRY_NZBHYDRA_API_KEY', 'BUILTIN_NZBHYDRA_API_KEY'),
      },
      {
        id: 'prowlarr',
        name: 'Prowlarr',
        role: 'Torrent indexer',
        url: prowlarr,
        configured: Boolean(prowlarr),
        preconfigured:
          Boolean(prowlarr) &&
          envSet('THIATRO_PROWLARR_API_KEY', 'STREAMBERRY_PROWLARR_API_KEY', 'BUILTIN_PROWLARR_API_KEY'),
      },
    ],
  };
}

export function manifestUrlFor(base: string): string {
  return base.endsWith('/manifest.json') ? base : `${base}/manifest.json`;
}

export function pictoriumPosterPattern(base: string): string {
  return `${base.replace(/\/+$/, '')}/api/poster/{type}/{imdb_id}`;
}
