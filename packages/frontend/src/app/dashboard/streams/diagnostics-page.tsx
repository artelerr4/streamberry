import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@aiostreams/ui/card';
import { cn } from '@aiostreams/ui/core/styling';
import { DashboardQueryBoundary } from '@/components/shared/dashboard-query-boundary';
import { api } from '@/lib/api';
import { formatBytes } from '@aiostreams/ui/core/format';

interface DiagnosticSource {
  name: string;
  rawCount: number;
  status: string;
  disposition: string;
  latencyMs: number;
}

interface DiagnosticFilterReason {
  reason: string;
  total: number;
  details: Record<string, number>;
}

interface DiagnosticRankedStream {
  rank: number;
  name: string;
  addon: string;
  type: string;
  cached?: boolean;
  size?: number;
  resolution?: string;
  regexScore?: number;
  streamExpressionScore?: number;
  pin?: 'top' | 'bottom';
  sortKeys: { key: string; direction: string; value: number }[];
}

interface StreamRequestDiagnostic {
  id: string;
  at: number;
  userKey: string;
  uuid?: string;
  type: string;
  contentId: string;
  cached: boolean;
  sources: DiagnosticSource[];
  fetched: number;
  returned: number;
  filtered: DiagnosticFilterReason[];
  ranked: DiagnosticRankedStream[];
  rankedTruncated: boolean;
}

interface DiagnosticsPayload {
  users: {
    userKey: string;
    uuid?: string;
    requests: StreamRequestDiagnostic[];
  }[];
}

function reasonLabel(reason: string): string {
  return reason
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (s) => s.toUpperCase());
}

function shortUser(key: string): string {
  if (key === 'anonymous') return 'Anonymous';
  return key.length > 18 ? `${key.slice(0, 8)}…${key.slice(-4)}` : key;
}

export function StreamsDiagnosticsPage() {
  const query = useQuery({
    queryKey: ['dashboard', 'streams', 'diagnostics'],
    queryFn: () => api<DiagnosticsPayload>('/dashboard/streams/diagnostics'),
    refetchInterval: 10_000,
  });
  const [selected, setSelected] = React.useState<string | null>(null);

  return (
    <DashboardQueryBoundary query={query}>
      {(data) => {
        const requests = data.users.flatMap((u) => u.requests);
        requests.sort((a, b) => b.at - a.at);
        const current =
          requests.find((r) => r.id === selected) ?? requests[0] ?? null;
        if (requests.length === 0) {
          return (
            <Card className="p-4 text-sm text-[--muted]">
              No stream requests have been recorded yet. Open a title in a
              client and the last few requests for each configuration will
              appear here. This view does not change which streams are returned
              or their order.
            </Card>
          );
        }
        return (
          <div className="grid grid-cols-1 page-lg:grid-cols-[18rem_1fr] gap-4">
            <Card className="p-2 max-h-[70vh] overflow-auto">
              <ul className="space-y-1">
                {requests.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(r.id)}
                      className={cn(
                        'w-full rounded-md px-3 py-2 text-left text-sm',
                        current?.id === r.id
                          ? 'bg-brand/10 text-brand'
                          : 'hover:bg-white/5'
                      )}
                    >
                      <div className="font-medium truncate">
                        {r.type} · {r.contentId}
                      </div>
                      <div className="text-xs text-[--muted]">
                        {shortUser(r.userKey)} · {r.returned} streams
                        {r.cached ? ' · cache' : ''}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
            {current && <RequestDetail request={current} />}
          </div>
        );
      }}
    </DashboardQueryBoundary>
  );
}

function RequestDetail({ request }: { request: StreamRequestDiagnostic }) {
  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-1">
        <div className="text-lg font-semibold">
          {request.type} · {request.contentId}
        </div>
        <div className="text-sm text-[--muted]">
          {shortUser(request.userKey)} · fetched {request.fetched} · returned{' '}
          {request.returned}
          {request.cached ? ' · served from the pipeline cache' : ''}
        </div>
      </Card>

      <Card className="p-4">
        <div className="text-sm font-semibold mb-2">Sources</div>
        {request.sources.length === 0 ? (
          <div className="text-sm text-[--muted]">
            {request.cached
              ? 'Source counts are not kept for a cache hit.'
              : 'No sources recorded.'}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-[--muted] text-left">
              <tr>
                <th className="py-1">Source</th>
                <th>Returned</th>
                <th>Status</th>
                <th>Disposition</th>
                <th>Latency</th>
              </tr>
            </thead>
            <tbody>
              {request.sources.map((s) => (
                <tr
                  key={s.name + s.disposition}
                  className="border-t border-[--border]"
                >
                  <td className="py-1.5">{s.name}</td>
                  <td>{s.rawCount}</td>
                  <td>{s.status}</td>
                  <td>{s.disposition}</td>
                  <td>{s.latencyMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card className="p-4">
        <div className="text-sm font-semibold mb-2">Filtered out</div>
        {request.filtered.length === 0 ? (
          <div className="text-sm text-[--muted]">
            {request.cached
              ? 'Filter counts are not kept for a cache hit.'
              : 'Nothing was filtered out.'}
          </div>
        ) : (
          <ul className="space-y-2 text-sm">
            {request.filtered.map((f) => (
              <li key={f.reason}>
                <div>
                  {reasonLabel(f.reason)}{' '}
                  <span className="text-[--muted]">({f.total})</span>
                </div>
                {Object.keys(f.details).length > 0 && (
                  <div className="text-xs text-[--muted]">
                    {Object.entries(f.details)
                      .map(([d, n]) => `${n}× ${d}`)
                      .join(' · ')}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4 overflow-auto">
        <div className="text-sm font-semibold mb-2">Ranking</div>
        {request.ranked.length === 0 ? (
          <div className="text-sm text-[--muted]">No streams returned.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-[--muted] text-left">
              <tr>
                <th className="py-1">#</th>
                <th>Stream</th>
                <th>Source</th>
                <th>Resolution</th>
                <th>Size</th>
                <th>Scores</th>
                <th>Sort keys</th>
              </tr>
            </thead>
            <tbody>
              {request.ranked.map((s) => (
                <tr
                  key={s.rank}
                  className="border-t border-[--border] align-top"
                >
                  <td className="py-1.5">{s.rank}</td>
                  <td className="max-w-[16rem] truncate" title={s.name}>
                    {s.name}
                    {s.pin ? ` · pin ${s.pin}` : ''}
                  </td>
                  <td>{s.addon}</td>
                  <td>{s.resolution ?? '—'}</td>
                  <td>{s.size != null ? formatBytes(s.size) : '—'}</td>
                  <td className="text-xs">
                    {s.regexScore != null ? `regex ${s.regexScore}` : ''}
                    {s.streamExpressionScore != null
                      ? ` sel ${s.streamExpressionScore}`
                      : ''}
                    {s.cached != null
                      ? s.cached
                        ? ' cached'
                        : ' uncached'
                      : ''}
                  </td>
                  <td className="text-xs text-[--muted]">
                    {s.sortKeys
                      .map((k) => `${k.key} ${k.direction} ${k.value}`)
                      .join(', ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {request.rankedTruncated && (
          <div className="text-xs text-[--muted] mt-2">
            Showing the first {request.ranked.length} streams in the returned
            order.
          </div>
        )}
      </Card>
    </div>
  );
}
