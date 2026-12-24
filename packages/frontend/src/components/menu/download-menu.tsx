import React from 'react';
import { encode } from 'uqr';
import { Modal } from '@aiostreams/ui/modal';
import { Button } from '@aiostreams/ui/button';
import { cn } from '@aiostreams/ui/core/styling';
import { copyToClipboard } from '@aiostreams/ui/utils/clipboard';
import { toast } from 'sonner';
import type { IconType } from 'react-icons';
import { SiApple, SiLinux, SiAndroid, SiSamsung, SiLg } from 'react-icons/si';
import { FaWindows } from 'react-icons/fa6';
import { Copy, Download, Link2, RefreshCw, Trash2, Tv } from 'lucide-react';

export type DownloadGroup =
  'macos' | 'windows' | 'linux' | 'android' | 'android-tv' | 'samsung' | 'lg';

interface LinkInfo {
  token: string;
  url: string;
  createdAt: string;
  expiresAt: string | null;
}

interface PlatformInfo {
  id: string;
  group: DownloadGroup;
  label: string;
  filename: string;
  available: boolean;
  sizeBytes: number | null;
  updatedAt: string | null;
  downloadUrl: string;
  downloaderCode: string | null;
  links: LinkInfo[];
}

interface DownloadsData {
  platforms: PlatformInfo[];
  isAdmin: boolean;
}

const GROUPS: {
  id: DownloadGroup;
  label: string;
  sub: string;
  icon: IconType;
  color: string;
}[] = [
  {
    id: 'macos',
    label: 'macOS',
    sub: 'Apple Silicon',
    icon: SiApple,
    color: '#f5f5f7',
  },
  {
    id: 'windows',
    label: 'Windows',
    sub: 'x64',
    icon: FaWindows,
    color: '#00a4ef',
  },
  {
    id: 'linux',
    label: 'Linux',
    sub: 'x64 .deb',
    icon: SiLinux,
    color: '#fcc624',
  },
  {
    id: 'android',
    label: 'Android',
    sub: 'Phones & tablets',
    icon: SiAndroid,
    color: '#3ddc84',
  },
  {
    id: 'android-tv',
    label: 'Android TV & Fire TV',
    sub: 'arm64 & 32-bit',
    icon: SiAndroid,
    color: '#3ddc84',
  },
  {
    id: 'samsung',
    label: 'Samsung TV',
    sub: 'Tizen',
    icon: SiSamsung,
    color: '#4d8dff',
  },
  {
    id: 'lg',
    label: 'LG TV',
    sub: 'webOS',
    icon: SiLg,
    color: '#e6007e',
  },
];

const OPEN_EVENT = 'thiatro:open-downloads';

/** Opens the Download Menu, optionally pre-selecting an OS. */
export function openDownloadMenu(group?: DownloadGroup) {
  window.dispatchEvent(
    new CustomEvent<DownloadGroup | undefined>(OPEN_EVENT, { detail: group })
  );
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  let json: {
    success?: boolean;
    data?: T;
    detail?: string;
    error?: { message?: string };
  } | null = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok || !json?.success) {
    if (response.status === 401) {
      throw new Error('Sign in to Thiatro to download the apps.');
    }
    throw new Error(
      json?.detail ||
        json?.error?.message ||
        `Request failed (${response.status})`
    );
  }
  return json.data as T;
}

function formatSize(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatExpiry(expiresAt: string | null): string {
  if (!expiresAt) return 'Never expires';
  return `Expires ${new Date(expiresAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })}`;
}

function Qr({ text }: { text: string }) {
  const path = React.useMemo(() => {
    const { data } = encode(text, { ecc: 'M', border: 2 });
    let d = '';
    data.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) d += `M${x} ${y}h1v1h-1z`;
      })
    );
    return { d, size: data.length };
  }, [text]);
  return (
    <svg
      viewBox={`0 0 ${path.size} ${path.size}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code for the short auto-download link"
      className="h-36 w-36 rounded-lg"
    >
      <rect width={path.size} height={path.size} fill="white" />
      <path d={path.d} fill="black" />
    </svg>
  );
}

function CopyButton({
  text,
  label = 'Copy',
  className,
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  return (
    <Button
      size="sm"
      intent="gray-outline"
      rounded
      className={className}
      leftIcon={<Copy className="h-3.5 w-3.5" />}
      onClick={async () => {
        try {
          await copyToClipboard(text);
          toast.success('Copied');
        } catch {
          toast.error('Could not copy');
        }
      }}
    >
      {label}
    </Button>
  );
}

function DownloaderCode({
  platform,
  isAdmin,
  onSaved,
}: {
  platform: PlatformInfo;
  isAdmin: boolean;
  onSaved: () => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [value, setValue] = React.useState(platform.downloaderCode ?? '');
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    setValue(platform.downloaderCode ?? '');
    setEditing(false);
  }, [platform.id, platform.downloaderCode]);

  const save = async (code: string | null) => {
    setSaving(true);
    try {
      await apiJson('/api/v1/downloads/downloader-code', {
        method: 'PUT',
        body: JSON.stringify({ platform: platform.id, code }),
      });
      toast.success(code ? 'Downloader code saved' : 'Downloader code cleared');
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  if (!platform.downloaderCode && !isAdmin) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-400">
      <span>Optional AFTVnews Downloader code:</span>
      {platform.downloaderCode && !editing ? (
        <span className="rounded-md border border-gray-700 bg-black/40 px-2 py-0.5 font-mono text-sm tracking-widest text-white">
          {platform.downloaderCode}
        </span>
      ) : !editing ? (
        <span className="text-gray-500">none saved</span>
      ) : null}
      {isAdmin && !editing && (
        <button
          type="button"
          className="text-[--brand] hover:underline"
          onClick={() => setEditing(true)}
        >
          {platform.downloaderCode ? 'Edit' : 'Add'}
        </button>
      )}
      {isAdmin && editing && (
        <>
          <input
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
            placeholder="e.g. 123456"
            className="w-28 rounded-md border border-gray-700 bg-black/40 px-2 py-1 font-mono text-sm text-white outline-none focus:border-gray-500"
          />
          <Button
            size="sm"
            intent="primary"
            rounded
            loading={saving}
            onClick={() => save(value || null)}
          >
            Save
          </Button>
          {platform.downloaderCode && (
            <Button
              size="sm"
              intent="gray-outline"
              rounded
              disabled={saving}
              onClick={() => save(null)}
            >
              Clear
            </Button>
          )}
          <button
            type="button"
            className="hover:underline"
            onClick={() => setEditing(false)}
          >
            Cancel
          </button>
        </>
      )}
    </div>
  );
}

function PackageCard({
  platform,
  isAdmin,
  showDownloader,
  refresh,
}: {
  platform: PlatformInfo;
  isAdmin: boolean;
  showDownloader: boolean;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = React.useState(false);
  const minting = React.useRef(false);
  const link = platform.links[0];

  const mint = React.useCallback(async () => {
    setBusy(true);
    try {
      await apiJson('/api/v1/downloads/links', {
        method: 'POST',
        body: JSON.stringify({ platform: platform.id }),
      });
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not create a link'
      );
    } finally {
      setBusy(false);
    }
  }, [platform.id, refresh]);

  // Make sure a short link (and so the QR code) is ready as soon as it shows.
  React.useEffect(() => {
    if (platform.available && !link && !minting.current) {
      minting.current = true;
      mint().finally(() => {
        minting.current = false;
      });
    }
  }, [platform.available, link, mint]);

  const revoke = async () => {
    if (!link) return;
    setBusy(true);
    try {
      await apiJson(
        `/api/v1/downloads/links/${encodeURIComponent(link.token)}`,
        { method: 'DELETE' }
      );
      toast.success('Short link revoked');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not revoke');
    } finally {
      setBusy(false);
    }
  };

  const generateNew = async () => {
    setBusy(true);
    try {
      if (link) {
        await apiJson(
          `/api/v1/downloads/links/${encodeURIComponent(link.token)}`,
          { method: 'DELETE' }
        );
      }
      await apiJson('/api/v1/downloads/links', {
        method: 'POST',
        body: JSON.stringify({ platform: platform.id }),
      });
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not create a link'
      );
    } finally {
      setBusy(false);
    }
  };

  const shortForTyping = link ? link.url.replace(/^https?:\/\//, '') : '';

  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#0f0f12] p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">{platform.label}</p>
          <p className="truncate font-mono text-xs text-gray-500">
            {platform.filename}
            {platform.available && platform.sizeBytes !== null
              ? ` · ${formatSize(platform.sizeBytes)}`
              : ''}
          </p>
        </div>
        {platform.available ? (
          <Button
            size="sm"
            intent="primary"
            rounded
            className="shrink-0"
            leftIcon={<Download className="h-4 w-4" />}
            onClick={() => {
              window.location.href = platform.downloadUrl;
            }}
          >
            Download
          </Button>
        ) : (
          <span className="shrink-0 rounded-full border border-gray-700 px-3 py-1 text-xs text-gray-500">
            Not available yet
          </span>
        )}
      </div>

      {platform.available && (
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-white/[0.06] pt-4 sm:grid-cols-[auto_1fr]">
          <div className="flex justify-center sm:block">
            {link ? (
              <Qr text={link.url} />
            ) : (
              <div className="flex h-36 w-36 items-center justify-center rounded-lg border border-dashed border-gray-700 text-xs text-gray-500">
                {busy ? 'Preparing…' : 'No link'}
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-medium text-gray-300">
              <Link2 className="h-3.5 w-3.5" />
              Short auto-download link
            </p>
            {link ? (
              <>
                <p className="break-all rounded-md border border-gray-800 bg-black/40 px-2.5 py-1.5 font-mono text-xs text-gray-100">
                  {link.url}
                </p>
                <p className="text-[11px] text-gray-500">
                  {formatExpiry(link.expiresAt)} · opens the download without
                  signing in, so scan it on a phone or TV.
                </p>
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={link.url} />
                  <Button
                    size="sm"
                    intent="gray-outline"
                    rounded
                    loading={busy}
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={generateNew}
                  >
                    Generate new link
                  </Button>
                  <Button
                    size="sm"
                    intent="gray-outline"
                    rounded
                    disabled={busy}
                    leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={revoke}
                  >
                    Revoke
                  </Button>
                </div>
              </>
            ) : (
              <Button
                size="sm"
                intent="gray-outline"
                rounded
                loading={busy}
                onClick={mint}
              >
                Create short link
              </Button>
            )}
          </div>
        </div>
      )}

      {platform.available && showDownloader && (
        <div className="mt-4 rounded-lg border border-white/[0.06] bg-black/30 p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-gray-300">
            <Tv className="h-3.5 w-3.5" />
            TV install with the Downloader app
          </p>
          <p className="mt-1 text-[11px] text-gray-500">
            On the TV, open Downloader and type this address in its URL bar:
          </p>
          {link && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-gray-800 bg-black/50 px-2.5 py-1 font-mono text-sm text-white">
                {shortForTyping}
              </span>
              <CopyButton text={shortForTyping} label="Copy address" />
            </div>
          )}
          <DownloaderCode
            platform={platform}
            isAdmin={isAdmin}
            onSaved={refresh}
          />
        </div>
      )}
    </div>
  );
}

function DownloadMenuModal({
  open,
  onOpenChange,
  initialGroup,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialGroup: DownloadGroup;
}) {
  const [group, setGroup] = React.useState<DownloadGroup>(initialGroup);
  const [data, setData] = React.useState<DownloadsData | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) setGroup(initialGroup);
  }, [open, initialGroup]);

  const refresh = React.useCallback(async () => {
    try {
      const next = await apiJson<DownloadsData>('/api/v1/downloads');
      setData(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load downloads');
    }
  }, []);

  React.useEffect(() => {
    if (open) {
      setData(null);
      setError(null);
      refresh();
    }
  }, [open, refresh]);

  const packages = data?.platforms.filter((p) => p.group === group) ?? [];
  const current = GROUPS.find((g) => g.id === group)!;
  const showDownloader =
    group === 'android-tv' ||
    group === 'android' ||
    group === 'samsung' ||
    group === 'lg'
      ? group === 'android-tv' || group === 'android'
      : false;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Download Thiatro"
      description="Get the Thiatro app for your devices."
      contentClass="max-w-4xl bg-[#09090b]"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[13rem_1fr]">
        <div
          role="tablist"
          aria-label="Operating systems"
          className="flex gap-2 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0"
        >
          {GROUPS.map((g) => {
            const Icon = g.icon;
            const selected = g.id === group;
            const anyAvailable = data?.platforms.some(
              (p) => p.group === g.id && p.available
            );
            return (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setGroup(g.id)}
                className={cn(
                  'flex shrink-0 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                  selected
                    ? 'border-white/20 bg-white/[0.07]'
                    : 'border-transparent hover:bg-white/[0.04]'
                )}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-black/50 ring-1 ring-white/[0.06]">
                  <Icon className="h-5 w-5" style={{ color: g.color }} />
                  {g.id === 'android-tv' && (
                    <Tv className="-ml-1 mt-3 h-3 w-3 text-gray-300" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block whitespace-nowrap text-sm font-medium text-white md:whitespace-normal">
                    {g.label}
                  </span>
                  <span className="block text-[11px] text-gray-500">
                    {data && !anyAvailable ? 'Not available yet' : g.sub}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="min-w-0 space-y-3">
          <div className="flex items-center gap-3">
            <current.icon
              className="h-6 w-6"
              style={{ color: current.color }}
            />
            <h3 className="text-base font-semibold text-white">
              {current.label}
            </h3>
          </div>
          {error && (
            <p className="rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-sm text-red-200">
              {error}
            </p>
          )}
          {!data && !error && (
            <p className="p-3 text-sm text-gray-500">Loading downloads…</p>
          )}
          {packages.map((p) => (
            <PackageCard
              key={p.id}
              platform={p}
              isAdmin={Boolean(data?.isAdmin)}
              showDownloader={showDownloader}
              refresh={refresh}
            />
          ))}
          {group === 'android-tv' && (
            <p className="text-[11px] text-gray-500">
              Use the arm64 APK on NVIDIA Shield and other 64-bit TVs. Use the
              32-bit Onn / armeabi-v7a APK on Walmart Onn and other TVs that
              reject the arm64 package.
            </p>
          )}
          {(group === 'samsung' || group === 'lg') && (
            <p className="text-[11px] text-gray-500">
              Native is the full app with its own player. Web is the lighter
              web-based package. Install either with the TV&apos;s developer
              tools.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** Mount once in the Configure layout; listens for openDownloadMenu(). */
export function DownloadMenuHost() {
  const [open, setOpen] = React.useState(false);
  const [group, setGroup] = React.useState<DownloadGroup>('macos');
  React.useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<DownloadGroup | undefined>).detail;
      setGroup(detail ?? 'macos');
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, handler);
    return () => window.removeEventListener(OPEN_EVENT, handler);
  }, []);
  return (
    <DownloadMenuModal
      open={open}
      onOpenChange={setOpen}
      initialGroup={group}
    />
  );
}
