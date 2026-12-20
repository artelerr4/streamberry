import React from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useSave } from '@/context/save';
import { useUserData } from '@/context/userData';
import { cn } from '@aiostreams/ui/core/styling';

interface SuiteService {
  id: string;
  configured: boolean;
}

interface VerifyResult {
  id: string;
  ok: boolean;
  error?: string;
}

export function HealthBar({ compact = false }: { compact?: boolean }) {
  const { userData, uuid, unsaved } = useUserData();
  const { handleSave } = useSave();
  const suite = useQuery({
    queryKey: ['streamberry-suite'],
    queryFn: () => api<{ services: SuiteService[] }>('/streamberry'),
  });
  const verify = useMutation({
    mutationFn: () =>
      api<{ results: VerifyResult[] }>('POST /streamberry/verify', {
        body: {},
      }),
  });

  const configured = (suite.data?.services ?? []).filter(
    (service) => service.configured
  );
  const results = verify.data?.results ?? [];
  const healthy = results.filter((result) => result.ok).length;
  const tested = results.length > 0;
  const allHealthy =
    tested && configured.length > 0 && healthy === configured.length;
  const cachedOnly = userData.excludeUncached ?? true;
  const proxyOn = Boolean(userData.proxy?.enabled && userData.proxy?.url);
  const synced = Boolean(uuid) && !unsaved;

  const suiteLabel = !configured.length
    ? 'Suite URLs not set'
    : !tested
      ? `${configured.length} Suite service${configured.length === 1 ? '' : 's'} ready`
      : allHealthy
        ? configured.length === 5
          ? 'All 5 Suite Services Healthy'
          : `${healthy} Suite Services Healthy`
        : `${healthy} of ${configured.length} Suite Services Healthy`;

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2',
        compact ? 'px-4 pb-3' : 'px-4 pb-3 sm:px-8'
      )}
    >
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-full border px-3 py-1.5',
          cachedOnly
            ? 'border-[rgba(16,204,70,0.28)] bg-[rgba(16,204,70,0.14)]'
            : 'border-[rgba(255,255,255,0.08)] bg-[#111114]'
        )}
      >
        {compact ? (
          <span
            className={cn(
              'inline-flex items-center gap-1.5 text-xs font-medium',
              cachedOnly ? 'text-[#34E065]' : 'text-[#FF4D4D]'
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                cachedOnly ? 'bg-[#10CC46]' : 'bg-[#FF1818]'
              )}
            />
            {cachedOnly ? 'Cached-Only Protected' : 'Uncached allowed'}
            {synced ? ' · Synced' : ''}
          </span>
        ) : (
          <>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-xs font-medium',
                allHealthy || (!tested && configured.length)
                  ? 'text-[#34E065]'
                  : 'text-[--muted]'
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  allHealthy ? 'bg-[#10CC46]' : 'bg-white/30'
                )}
              />
              {suiteLabel}
            </span>
            <span className="text-white/20">·</span>
            <span
              className={cn(
                'text-xs font-medium',
                proxyOn ? 'text-[#34E065]' : 'text-[--muted]'
              )}
            >
              {proxyOn ? 'Proxy Active' : 'Proxy Off'}
            </span>
            <span className="text-white/20">·</span>
            <span
              className={cn(
                'text-xs font-medium',
                cachedOnly ? 'text-[#34E065]' : 'text-[#FF4D4D]'
              )}
            >
              {cachedOnly ? 'Cached-Only Locked' : 'Uncached allowed'}
            </span>
          </>
        )}
      </div>
      {!compact && (
        <button
          type="button"
          className="rounded-full border border-[rgba(255,255,255,0.08)] bg-[#18181D] px-3 py-1.5 text-xs font-medium text-white hover:border-[rgba(255,24,24,0.28)]"
          onClick={() =>
            verify.mutate(undefined, {
              onSuccess: (data) => {
                const failed = data.results.filter(
                  (result) => !result.ok && result.error !== 'No URL configured'
                ).length;
                if (failed)
                  toast.error(`${failed} suite service(s) did not answer`);
                else toast.success('Suite services re-tested');
              },
              onError: () => toast.error('Re-test failed'),
            })
          }
        >
          {verify.isPending ? 'Testing…' : 'Re-test'}
        </button>
      )}
      {!compact && (
        <button
          type="button"
          onClick={() => {
            if (uuid && unsaved) void handleSave();
          }}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium',
            synced
              ? 'border-[rgba(16,204,70,0.28)] bg-[rgba(16,204,70,0.14)] text-[#34E065]'
              : 'border-[rgba(255,255,255,0.08)] bg-[#111114] text-[--muted]'
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              synced ? 'bg-[#10CC46]' : 'bg-white/30'
            )}
          />
          {synced
            ? 'Synced · Live in Stremio'
            : uuid
              ? 'Unsaved changes'
              : 'Not created yet'}
        </button>
      )}
    </div>
  );
}
