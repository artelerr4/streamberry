import React from 'react';
import { BiPackage } from 'react-icons/bi';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@aiostreams/ui/badge';
import { formatDateTime, relativeTime } from '@aiostreams/ui/core/format';
import type { StatusResponse } from '@/context/status';
import { ReleaseChannel, findDocsEntry } from '@/lib/changelog';
import { docsChangelogQuery } from '@/lib/queries';
import {
  useReleases,
  type UseReleases,
} from '@/components/shared/releases/use-releases';
import { OverviewCard, Reading } from './overview-card';

const CHANNELS = {
  stable: { label: 'Stable', intent: 'success' },
  nightly: { label: 'Nightly', intent: 'blue' },
  dev: { label: 'Dev', intent: 'gray' },
} as const;

function dotted(items: React.ReactNode[]): React.ReactNode {
  const shown = items.filter(Boolean);
  if (shown.length === 0) return undefined;
  return shown.map((item, i) => (
    <React.Fragment key={i}>
      {i > 0 && ' · '}
      {item}
    </React.Fragment>
  ));
}

function LatestReading({
  channel,
  releases,
}: {
  channel: ReleaseChannel;
  releases: UseReleases;
}) {
  if (channel === 'dev') {
    return (
      <Reading label="Latest" value="—" hint="Not checked on dev builds" />
    );
  }
  if (releases.loading) {
    return <Reading label="Latest" value="—" hint="Checking for updates…" />;
  }
  if (releases.error) {
    const hint = `Couldn't check: ${releases.error}`;
    return (
      <Reading
        label="Latest"
        value="—"
        hint={<span title={hint}>{hint}</span>}
      />
    );
  }

  const latest = releases.newer[0];
  if (!latest) {
    return (
      <Reading
        label="Latest"
        value={<span className="text-emerald-500">Up to date</span>}
        hint={`No newer ${channel === 'nightly' ? 'nightly' : 'release'}`}
      />
    );
  }

  const behind = releases.newer.length;
  const noun = channel === 'nightly' ? 'build' : 'release';
  return (
    <Reading
      label="Latest"
      value={<span className="text-amber-500">{latest.tag_name}</span>}
      hint={`${behind} ${noun}${behind === 1 ? '' : 's'} behind · released ${relativeTime(
        Date.parse(latest.published_at)
      )}`}
    />
  );
}

export function VersionCard({ status }: { status: StatusResponse }) {
  const { tag, channel, commit } = status;
  const releases = useReleases(tag, channel, true);
  const docs = useQuery(docsChangelogQuery);

  const builtAt = Date.parse(status.buildTime);
  const showCommit = channel !== 'stable' && commit && commit !== 'unknown';

  // Nightly and dev tags name no release, so use the version they build on.
  const entry = findDocsEntry(
    docs.data ?? [],
    channel === 'stable' ? (releases.newer[0]?.tag_name ?? tag) : status.version
  );

  return (
    <OverviewCard
        icon={BiPackage}
        title="Version"
        aside={
          <Badge intent={CHANNELS[channel].intent} size="sm">
            {CHANNELS[channel].label}
          </Badge>
        }
      >
        <div className="grid gap-4 page-sm:grid-cols-3">
          <Reading
            label="Running"
            value={tag}
            hint={dotted([
              !Number.isNaN(builtAt) && (
                <span title={formatDateTime(status.buildTime)}>
                  Built {relativeTime(builtAt)}
                </span>
              ),
              showCommit && <span className="font-mono">{commit}</span>,
            ])}
          />
          <LatestReading channel={channel} releases={releases} />
          <Reading
            label={
              entry
                ? `What's new in ${entry.version ?? entry.title}`
                : "What's new"
            }
            value={
              docs.isLoading ? (
                '—'
              ) : entry ? (
                <span title={entry.description ?? entry.title}>
                  {entry.title}
                </span>
              ) : (
                '—'
              )
            }

          />
        </div>
      </OverviewCard>
  );
}
