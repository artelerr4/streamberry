import React from 'react';
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DashboardPage } from '@/app/dashboard/dashboard-page';
import { Card } from '@aiostreams/ui/card';
import { Button } from '@aiostreams/ui/button';
import { TextInput } from '@aiostreams/ui/text-input';
import { Alert } from '@aiostreams/ui/alert';
import { DashboardQueryBoundary } from '@/components/shared/dashboard-query-boundary';
import { api, APIError } from '@/lib/api';
import { formatBytes } from '@aiostreams/ui/core/format';

interface BackupInfo {
  id: string;
  filename: string;
  createdAt: number;
  size: number;
  dialect: string;
  safety: boolean;
  keyFingerprint: string;
  keyMatches: boolean;
}

interface BackupStatus {
  keySource: string;
  keyFingerprint: string;
  directory: string;
  keep: number;
  intervalSeconds: number;
  enabled: boolean;
}

interface BackupsPayload {
  backups: BackupInfo[];
  status: BackupStatus;
}

function when(at: number): string {
  return new Date(at).toLocaleString();
}

export function BackupsPage() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['dashboard', 'backups'],
    queryFn: () => api<BackupsPayload>('/dashboard/backups'),
    refetchInterval: 15_000,
  });
  const [restoreId, setRestoreId] = React.useState<string | null>(null);
  const [typed, setTyped] = React.useState('');

  const create = useMutation({
    mutationFn: () => api('POST /dashboard/backups'),
    onSuccess: () => {
      toast.success('Backup written');
      qc.invalidateQueries({ queryKey: ['dashboard', 'backups'] });
    },
    onError: (err) =>
      toast.error(err instanceof APIError ? err.message : 'Backup failed'),
  });

  const restore = useMutation({
    mutationFn: (id: string) =>
      api(`POST /dashboard/backups/${id}/restore`, {
        body: { confirm: true, typed: 'RESTORE' },
      }),
    onSuccess: () => {
      toast.success('Database restored. Reload the dashboard.');
      setRestoreId(null);
      setTyped('');
      qc.invalidateQueries({ queryKey: ['dashboard', 'backups'] });
    },
    onError: (err) =>
      toast.error(err instanceof APIError ? err.message : 'Restore failed'),
  });

  return (
    <DashboardPage
      actions={
        <Button
          intent="primary"
          onClick={() => create.mutate()}
          disabled={create.isPending}
        >
          Back up now
        </Button>
      }
    >
      <DashboardQueryBoundary query={query}>
        {(data) => (
          <>
            {data.status && (
              <Alert
                intent="info"
                title="Encryption key"
                description={
                  <>
                    Backups are encrypted with {data.status.keySource}{' '}
                    (fingerprint {data.status.keyFingerprint}). The key is never
                    stored in the backup files. If the key used to encrypt a
                    backup no longer matches, restore fails and the current
                    database is left unchanged. Schedule and retention are on
                    Settings → Data & Retention. Currently{' '}
                    {data.status.enabled ? 'on' : 'off'}, every{' '}
                    {Math.round(data.status.intervalSeconds / 3600)}h, keep{' '}
                    {data.status.keep}.
                  </>
                }
              />
            )}

            <Card className="p-4 overflow-auto">
              {data.backups.length === 0 ? (
                <div className="text-sm text-[--muted]">
                  No backups yet. The scheduled task writes one on its interval,
                  or use Back up now.
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-[--muted] text-left">
                    <tr>
                      <th className="py-1">When</th>
                      <th>Kind</th>
                      <th>Size</th>
                      <th>Key</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.backups.map((b) => (
                      <tr key={b.id} className="border-t border-[--border]">
                        <td className="py-2">{when(b.createdAt)}</td>
                        <td>
                          {b.safety ? 'Safety copy' : 'Backup'} · {b.dialect}
                        </td>
                        <td>{formatBytes(b.size)}</td>
                        <td>
                          {b.keyMatches ? (
                            b.keyFingerprint
                          ) : (
                            <span className="text-amber-500">
                              different key ({b.keyFingerprint})
                            </span>
                          )}
                        </td>
                        <td className="text-right space-x-2">
                          <Button
                            size="sm"
                            intent="gray-outline"
                            onClick={() => {
                              window.open(
                                `/api/v1/dashboard/backups/${encodeURIComponent(b.id)}/download`,
                                '_blank'
                              );
                            }}
                          >
                            Download
                          </Button>
                          <Button
                            size="sm"
                            intent="alert-subtle"
                            disabled={!b.keyMatches}
                            onClick={() => {
                              setRestoreId(b.id);
                              setTyped('');
                            }}
                          >
                            Restore
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>

            {restoreId && (
              <Card className="p-4 space-y-3">
                <div className="font-medium">Restore this backup?</div>
                <div className="text-sm text-[--muted]">
                  This replaces every configuration on this instance. A safety
                  copy of the current database is taken first. Type{' '}
                  <span className="font-mono">RESTORE</span> to confirm.
                </div>
                <TextInput
                  value={typed}
                  onValueChange={setTyped}
                  placeholder="RESTORE"
                />
                <div className="flex gap-2">
                  <Button
                    intent="alert-subtle"
                    disabled={typed !== 'RESTORE' || restore.isPending}
                    onClick={() => restore.mutate(restoreId)}
                  >
                    Restore
                  </Button>
                  <Button
                    intent="gray-outline"
                    onClick={() => {
                      setRestoreId(null);
                      setTyped('');
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </Card>
            )}
          </>
        )}
      </DashboardQueryBoundary>
    </DashboardPage>
  );
}
