import React from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@aiostreams/ui/button';
import { Switch } from '@aiostreams/ui/switch';
import { TextInput } from '@aiostreams/ui/text-input';
import { api } from '@/lib/api';
import { useMenu } from '@/context/menu';
import { useUserData } from '@/context/userData';
import { fetchArtsiteCatalog } from '@aiostreams/ui/utils/artsite';

type ServiceId =
  | 'aiometadata'
  | 'pictorium'
  | 'subsyncer'
  | 'nzbhydra'
  | 'prowlarr';

interface SuiteService {
  id: ServiceId;
  name: string;
  role: string;
  url: string | null;
  configured: boolean;
  preconfigured: boolean;
}

interface VerifyResult {
  id: ServiceId;
  ok: boolean;
  status?: number | null;
  latencyMs?: number;
  error?: string;
}

const MARKS: Record<ServiceId, string> = {
  aiometadata: 'AM',
  pictorium: 'PI',
  subsyncer: 'SS',
  nzbhydra: 'NZB',
  prowlarr: 'PR',
};

const CAPTIONS: Record<ServiceId, string> = {
  aiometadata: 'Metadata & Smart Catalogs',
  pictorium: 'Cinematic Badged Posters',
  subsyncer: 'Pre-Synced Subtitles (TorBox + Usenet)',
  nzbhydra: 'Built-in Usenet Meta-Search',
  prowlarr: 'Built-in Torrent Indexer Manager',
};

function manifestUrl(base: string) {
  const trimmed = base.replace(/\/+$/, '');
  return trimmed.endsWith('/manifest.json')
    ? trimmed
    : `${trimmed}/manifest.json`;
}

function posterPattern(base: string) {
  return `${base.replace(/\/+$/, '')}/api/poster/{type}/{imdb_id}`;
}

function hostnameOf(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return url;
  }
}

function uniqueId(existing: { instanceId: string }[]): string {
  const id = Math.floor(Math.random() * 0xfff)
    .toString(16)
    .padStart(3, '0');
  return existing.some((preset) => preset.instanceId === id)
    ? uniqueId(existing)
    : id;
}

export function StreamberrySuitePanel() {
  const { userData, setUserData } = useUserData();
  const { setPage } = useMenu();
  const suite = useQuery({
    queryKey: ['streamberry-suite'],
    queryFn: () => api<{ services: SuiteService[] }>('/streamberry'),
  });
  const artsite = useQuery({
    queryKey: ['streamberry-artsite'],
    queryFn: fetchArtsiteCatalog,
  });
  const [urls, setUrls] = React.useState<Partial<Record<ServiceId, string>>>(
    {}
  );
  const [keys, setKeys] = React.useState<Partial<Record<ServiceId, string>>>(
    {}
  );
  const [editing, setEditing] = React.useState<ServiceId | null>(null);
  const [checks, setChecks] = React.useState<
    Partial<Record<ServiceId, VerifyResult>>
  >({});

  React.useEffect(() => {
    if (!suite.data) return;
    setUrls((prev) => {
      const next = { ...prev };
      for (const service of suite.data.services) {
        if (!next[service.id] && service.url) next[service.id] = service.url;
      }
      return next;
    });
  }, [suite.data]);

  const verify = useMutation({
    mutationFn: () =>
      api<{ results: VerifyResult[] }>('POST /streamberry/verify', {
        body: { urls },
      }),
    onSuccess: (data) => {
      const next: Partial<Record<ServiceId, VerifyResult>> = {};
      for (const result of data.results) next[result.id] = result;
      setChecks(next);
    },
  });

  React.useEffect(() => {
    if (!suite.data) return;
    const ready = suite.data.services.some(
      (service) => service.url || urls[service.id]
    );
    if (ready && !verify.isSuccess && !verify.isPending) verify.mutate();
    // Re-test once the environment URLs have landed in the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suite.data, urls.aiometadata, urls.pictorium, urls.subsyncer]);

  const connected = (id: ServiceId) => {
    if (id === 'pictorium') {
      return (
        userData.posterService === 'custom' &&
        Boolean(userData.customPosterUrl?.includes('/api/poster/'))
      );
    }
    if (id === 'nzbhydra')
      return userData.presets.some((preset) => preset.type === 'nzbhydra');
    if (id === 'prowlarr')
      return userData.presets.some((preset) => preset.type === 'prowlarr');
    const url = urls[id];
    if (!url) return false;
    const manifest = manifestUrl(url);
    return userData.presets.some(
      (preset) =>
        preset.type === 'custom' && preset.options?.manifestUrl === manifest
    );
  };

  const disconnect = (id: ServiceId) => {
    if (id === 'pictorium') {
      setUserData((prev) => ({
        ...prev,
        posterService: prev.posterService === 'custom' ? 'none' : prev.posterService,
        customPosterUrl:
          prev.customPosterUrl?.includes('/api/poster/')
            ? undefined
            : prev.customPosterUrl,
      }));
      return;
    }
    if (id === 'nzbhydra' || id === 'prowlarr') {
      setUserData((prev) => ({
        ...prev,
        presets: prev.presets.filter((preset) => preset.type !== id),
      }));
      return;
    }
    const url = urls[id];
    if (!url) return;
    const manifest = manifestUrl(url);
    setUserData((prev) => ({
      ...prev,
      presets: prev.presets.filter(
        (preset) =>
          !(
            preset.type === 'custom' &&
            preset.options?.manifestUrl === manifest
          )
      ),
    }));
  };

  const connect = (service: SuiteService) => {
    const url = (urls[service.id] || service.url || '').trim();
    if (!url && !service.preconfigured) {
      setEditing(service.id);
      toast.error(`Set a ${service.name} URL first`);
      return;
    }

    if (service.id === 'pictorium') {
      setUserData((prev) => ({
        ...prev,
        posterService: 'custom',
        customPosterUrl: posterPattern(url),
      }));
      toast.success('Pictorium poster URL wired');
      return;
    }

    if (service.id === 'aiometadata' || service.id === 'subsyncer') {
      const manifest = manifestUrl(url);
      if (
        userData.presets.some(
          (preset) =>
            preset.type === 'custom' && preset.options?.manifestUrl === manifest
        )
      ) {
        return;
      }
      setUserData((prev) => ({
        ...prev,
        presets: [
          ...prev.presets,
          {
            type: 'custom',
            instanceId: uniqueId(prev.presets),
            enabled: true,
            options: {
              name: service.name,
              manifestUrl: manifest,
            },
          },
        ],
      }));
      toast.success(`${service.name} added`);
      return;
    }

    if (service.id === 'nzbhydra' || service.id === 'prowlarr') {
      if (userData.presets.some((preset) => preset.type === service.id)) return;
      const options: Record<string, unknown> = { name: service.name };
      if (!service.preconfigured) {
        if (service.id === 'nzbhydra') {
          options.api = {
            url,
            ...(keys.nzbhydra ? { apiKey: keys.nzbhydra } : {}),
          };
        } else {
          options.prowlarrUrl = url;
          if (keys.prowlarr) options.prowlarrApiKey = keys.prowlarr;
        }
      }
      setUserData((prev) => ({
        ...prev,
        presets: [
          ...prev.presets,
          {
            type: service.id,
            instanceId: uniqueId(prev.presets),
            enabled: true,
            options,
          },
        ],
      }));
      toast.success(`${service.name} added to this configuration`);
    }
  };

  const services = suite.data?.services ?? [];
  const torbox = (userData.services ?? []).find(
    (service) => service.id === 'torbox'
  );
  const cachedOnly = userData.excludeUncached ?? true;
  const addonCount = userData.presets.filter((preset) => preset.enabled !== false)
    .length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-3xl font-semibold tracking-tight text-white">
            Streamberry Suite
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-[--muted]">
            Companion services wired over the deploy network. Changes sync to
            every device instantly.
          </p>
        </div>
        <Button intent="primary" onClick={() => setPage('addons')}>
          + Add Service
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {services.map((service) => {
          const on = connected(service.id);
          const check = checks[service.id];
          const url = urls[service.id] || service.url || '';
          return (
            <article key={service.id} className="sb-card flex flex-col p-4">
              <div className="flex items-start justify-between gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#18181D] text-[11px] font-semibold tracking-wide text-white">
                  {MARKS[service.id]}
                </span>
                <Switch
                  size="sm"
                  value={on}
                  onValueChange={(value) =>
                    value ? connect(service) : disconnect(service.id)
                  }
                />
              </div>
              <h3 className="mt-4 text-base font-semibold text-white">
                {service.name}
              </h3>
              <p className="mt-1 text-xs text-[--muted]">
                {CAPTIONS[service.id]}
              </p>
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-[rgba(255,255,255,0.08)] pt-3">
                <span
                  className={
                    check?.ok
                      ? 'inline-flex items-center gap-1.5 rounded-full bg-[rgba(16,204,70,0.14)] px-2 py-0.5 font-mono text-[11px] text-[#34E065]'
                      : 'inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2 py-0.5 font-mono text-[11px] text-[--muted]'
                  }
                >
                  <span
                    className={
                      check?.ok
                        ? 'h-1.5 w-1.5 rounded-full bg-[#10CC46]'
                        : 'h-1.5 w-1.5 rounded-full bg-white/30'
                    }
                  />
                  {check?.ok
                    ? `${check.latencyMs}ms · Connected`
                    : on
                      ? 'Connected'
                      : check?.error && check.error !== 'No URL configured'
                        ? check.error
                        : 'Not connected'}
                </span>
                <button
                  type="button"
                  className="truncate font-mono text-[11px] text-[--muted] hover:text-white"
                  onClick={() =>
                    setEditing((current) =>
                      current === service.id ? null : service.id
                    )
                  }
                >
                  {url ? hostnameOf(url) : 'Set URL'}
                </button>
              </div>
              {editing === service.id && (
                <div className="mt-3 space-y-2">
                  <TextInput
                    label="URL"
                    value={urls[service.id] ?? ''}
                    onValueChange={(value) =>
                      setUrls((prev) => ({ ...prev, [service.id]: value }))
                    }
                    placeholder="https://"
                    className="font-mono"
                  />
                  {(service.id === 'nzbhydra' || service.id === 'prowlarr') &&
                    !service.preconfigured && (
                      <TextInput
                        label="API key"
                        type="password"
                        value={keys[service.id] ?? ''}
                        onValueChange={(value) =>
                          setKeys((prev) => ({
                            ...prev,
                            [service.id]: value,
                          }))
                        }
                      />
                    )}
                  <Button
                    size="sm"
                    intent="primary"
                    onClick={() => connect(service)}
                  >
                    Connect
                  </Button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <div className="flex items-center gap-3">
        <h3 className="text-lg font-semibold text-white">Active Engines</h3>
        {cachedOnly && (
          <span className="rounded-full bg-[rgba(16,204,70,0.14)] px-2.5 py-1 text-[11px] font-medium text-[#34E065]">
            Uncached results never shown
          </span>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <article className="sb-card flex items-center gap-4 p-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-[#18181D] text-lg text-[#FF4D4D]">
            ⚡
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-white">TorBox Debrid</p>
            <span className="mt-1 inline-flex rounded-full bg-[rgba(16,204,70,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#34E065]">
              {cachedOnly ? 'Cached-Only Enforced' : 'Uncached allowed'}
            </span>
          </div>
          <Switch
            size="sm"
            value={Boolean(torbox?.enabled)}
            onValueChange={(value) =>
              setUserData((prev) => ({
                ...prev,
                services: (prev.services ?? []).map((service) =>
                  service.id === 'torbox'
                    ? { ...service, enabled: value }
                    : service
                ),
              }))
            }
          />
        </article>
        <button
          type="button"
          onClick={() => setPage('addons')}
          className="sb-card flex items-center gap-4 p-4 text-left"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-[#18181D] text-sm text-white">
            ▦
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-white">
              Community Addons Marketplace
            </p>
            <p className="mt-1 text-xs text-[--muted]">
              {addonCount} addon{addonCount === 1 ? '' : 's'} · Health failover
            </p>
          </div>
          <span className="rounded-full bg-[rgba(16,204,70,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#34E065]">
            Open
          </span>
        </button>
      </div>

      {artsite.data?.configured && (
        <button
          type="button"
          onClick={() => setPage('themes')}
          className="sb-card flex w-full items-center gap-4 p-4 text-left"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-[#18181D] text-sm text-white">
            Aa
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-white">Themes & Avatars</p>
            <p className="mt-1 text-xs text-[--muted]">
              themeberry.davetrd.party · {artsite.data.themes.length} themes ·{' '}
              {artsite.data.avatars.length} avatars
            </p>
          </div>
          <span className="rounded-full bg-[rgba(16,204,70,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#34E065]">
            Connected
          </span>
        </button>
      )}
    </div>
  );
}
