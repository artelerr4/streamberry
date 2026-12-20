import React from 'react';
import { useUserData } from '@/context/userData';
import { cn } from '@aiostreams/ui/core/styling';

const PRESETS = [
  {
    id: 'cinema',
    title: '4K Cinema TV',
    detail: 'Shield Pro · 4K DV',
    resolutions: ['2160p', '1440p', '1080p'],
    formatter: 'gdrive',
  },
  {
    id: 'balanced',
    title: 'Balanced',
    detail: 'Default',
    resolutions: ['2160p', '1440p', '1080p', '720p'],
    formatter: 'gdrive',
  },
  {
    id: 'phone',
    title: 'Phone / Low Data',
    detail: '≤ 1080p · ≤ 8 GB',
    resolutions: ['1080p', '720p', '480p'],
    formatter: 'torrentio',
  },
  {
    id: 'family',
    title: 'Family Safe',
    detail: 'Kids profile',
    resolutions: ['1080p', '720p'],
    formatter: 'torrentio',
  },
] as const;

const CHIPS = [
  { id: 'quality', label: 'Quality', token: '{stream.quality}' },
  { id: 'source', label: 'Source', token: '{addon.name}' },
  { id: 'size', label: 'Size', token: '{stream.size::sbytes}' },
  { id: 'hdr', label: 'HDR / DV', token: '{stream.visualTags::join(" · ")}' },
  { id: 'audio', label: 'Audio', token: '{stream.audioTags::join(" · ")}' },
  { id: 'codec', label: 'Codec', token: '{stream.encode}' },
  { id: 'cached', label: 'Cached', token: '{service.cached["⚡ Instant Cached"||""]}' },
  { id: 'language', label: 'Language', token: '{stream.languages::join(" · ")}' },
] as const;

type ChipId = (typeof CHIPS)[number]['id'];

const DEFAULT_CHIPS: ChipId[] = [
  'quality',
  'source',
  'size',
  'hdr',
  'audio',
  'cached',
];

function formatterName(chips: ChipId[]) {
  const parts = CHIPS.filter((chip) => chips.includes(chip.id)).map(
    (chip) => chip.token
  );
  return `{stream.resolution::exists["{stream.resolution}"||"Unknown"]} {?${parts.join(' · ')}?}`;
}

export function PlaybackCardsBuilder() {
  const { userData, setUserData } = useUserData();
  const [preset, setPreset] = React.useState<(typeof PRESETS)[number]['id']>(
    'balanced'
  );
  const [chips, setChips] = React.useState<ChipId[]>(DEFAULT_CHIPS);

  const applyPreset = (id: (typeof PRESETS)[number]['id']) => {
    const next = PRESETS.find((item) => item.id === id);
    if (!next) return;
    setPreset(id);
      setUserData((prev) => ({
        ...prev,
        preferredResolutions: [...next.resolutions],
        formatter: { ...prev.formatter, id: next.formatter },
        excludeUncached: true,
      }));
  };

  const toggleChip = (id: ChipId) => {
    setChips((prev) => {
      const next = prev.includes(id)
        ? prev.filter((chip) => chip !== id)
        : [...prev, id];
      setUserData((data) => ({
        ...data,
        formatter: {
          id: 'custom',
          definitions: {
            ...data.formatter.definitions,
            custom: {
              name: formatterName(next),
              description:
                data.formatter.definitions?.custom?.description ??
                '{stream.filename}',
            },
          },
        },
      }));
      return next;
    });
  };

  const show = (id: ChipId) => chips.includes(id);

  return (
    <section className="space-y-5">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[--muted]">
          Device preset
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {PRESETS.map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => applyPreset(item.id)}
                className={cn(
                  'rounded-[12px] border px-3 py-3 text-left',
                  active
                    ? 'border-[rgba(255,24,24,0.55)] bg-[rgba(255,24,24,0.12)]'
                    : 'border-[rgba(255,255,255,0.08)] bg-[#111114]'
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'text-sm font-semibold',
                      active ? 'text-[#FF4D4D]' : 'text-white'
                    )}
                  >
                    {item.title}
                  </span>
                  {active && <span className="text-[#FF4D4D]">✓</span>}
                </span>
                <span className="mt-1 block text-xs text-[--muted]">
                  {item.detail}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[--muted]">
            Stream card chips
          </p>
          <p className="text-xs text-[--muted]">Tap to show / hide</p>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {CHIPS.map((chip) => {
            const active = show(chip.id);
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => toggleChip(chip.id)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-xs font-medium',
                  active
                    ? 'border-[rgba(255,24,24,0.45)] bg-[rgba(255,24,24,0.12)] text-[#FF4D4D]'
                    : 'border-[rgba(255,255,255,0.08)] bg-[#111114] text-[--muted]'
                )}
              >
                {active ? '✓ ' : ''}
                {chip.label}
                {chip.id === 'cached' ? ' ⚡' : ''}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[--muted]">
            Live Stremio preview
          </p>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#34E065]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10CC46]" />
            Live
          </span>
        </div>
        <div className="space-y-2 rounded-[16px] border border-[rgba(255,255,255,0.08)] bg-[#111114] p-3">
          <PreviewCard
            title="2160p"
            meta={[
              show('quality') ? 'BluRay Remux' : null,
              show('hdr') ? 'DV' : null,
              show('audio') ? 'Atmos' : null,
            ]}
            size={show('size') ? '48.2 GB' : null}
            source={show('source') ? 'TorBox Usenet' : null}
            cached={show('cached')}
          />
          <PreviewCard
            title="1080p"
            meta={[
              show('quality') ? 'WEB-DL' : null,
              show('hdr') ? 'HDR' : null,
            ]}
            size={show('size') ? '6.1 GB' : null}
            source={show('source') ? 'TorBox' : null}
            cached={show('cached')}
          />
        </div>
        <p className="mt-2 text-xs text-[--muted]">
          Current formatter: {userData.formatter.id}. Cached-only stays on for
          these presets.
        </p>
      </div>
    </section>
  );
}

function PreviewCard({
  title,
  meta,
  size,
  source,
  cached,
}: {
  title: string;
  meta: Array<string | null>;
  size: string | null;
  source: string | null;
  cached: boolean;
}) {
  const line = meta.filter(Boolean).join(' · ');
  return (
    <div className="rounded-[12px] border border-[rgba(255,255,255,0.08)] bg-[#18181D] px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-white">
          {title}
          {line ? (
            <span className="font-medium text-[--muted]"> · {line}</span>
          ) : null}
        </p>
        {size && (
          <span className="font-mono text-xs text-[--muted]">{size}</span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {cached && (
          <span className="rounded-full bg-[rgba(16,204,70,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#34E065]">
            ⚡ Instant Cached
          </span>
        )}
        {source && (
          <span className="text-[11px] text-[#34E065]">· {source}</span>
        )}
      </div>
    </div>
  );
}
