import { useQuery } from '@tanstack/react-query';
import { Alert } from '@aiostreams/ui/alert';
import { api } from '@/lib/api';
import { formatDuration } from '@aiostreams/ui/core/format';

export type ProviderAlertKind =
  'offline' | 'auth_failed' | 'circuit_breaker' | 'throttled' | 'slow';

export interface ProviderAlert {
  id: string;
  providerId: string;
  providerName?: string;
  kind: ProviderAlertKind;
  severity: 'warning' | 'error';
  message: string;
  startedAt: number;
  lastSeenAt: number;
}

export interface ProviderHealthEvent {
  at: number;
  providerId: string;
  providerName?: string;
  kind: ProviderAlertKind;
  action: 'opened' | 'cleared';
  message: string;
}

export interface ProviderHealthReport {
  checkedAt: number;
  engine: string;
  alerts: ProviderAlert[];
  events: ProviderHealthEvent[];
}

export function useProviderHealth() {
  return useQuery({
    queryKey: ['dashboard', 'usenet', 'health'],
    queryFn: () => api<ProviderHealthReport>('/dashboard/usenet/health'),
    refetchInterval: 15_000,
    staleTime: 10_000,
  });
}

function ago(at: number): string {
  const sec = Math.max(0, (Date.now() - at) / 1000);
  return `${formatDuration(sec)} ago`;
}

/** Banner + short history. Renders nothing when there is nothing to report. */
export function ProviderHealthBanner() {
  const query = useProviderHealth();
  const report = query.data;
  if (!report) return null;
  const alerts = report.alerts ?? [];
  const events = report.events ?? [];
  if (alerts.length === 0 && events.length === 0) return null;

  const worst = alerts.some((a) => a.severity === 'error')
    ? 'alert'
    : alerts.length
      ? 'warning'
      : 'info';

  return (
    <div className="space-y-2">
      {alerts.length > 0 && (
        <Alert
          intent={worst}
          title={
            alerts.length === 1
              ? 'Usenet provider problem'
              : `${alerts.length} usenet provider problems`
          }
          description={
            <ul className="mt-1 space-y-1">
              {alerts.map((a) => (
                <li key={a.id}>
                  {a.message}{' '}
                  <span className="text-[--muted]">
                    since {ago(a.startedAt)}
                  </span>
                </li>
              ))}
            </ul>
          }
        />
      )}
      {events.length > 0 && (
        <div className="rounded-xl border border-[--border] px-4 py-3 text-sm">
          <div className="text-xs uppercase tracking-wide text-[--muted] mb-2">
            Recent provider events
          </div>
          <ul className="space-y-1 text-xs">
            {events.slice(0, 8).map((e, i) => (
              <li key={`${e.at}-${e.providerId}-${e.kind}-${i}`}>
                <span className="text-[--muted]">{ago(e.at)}</span>
                {' · '}
                {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
