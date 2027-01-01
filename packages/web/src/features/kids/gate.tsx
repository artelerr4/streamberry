import { t } from '@lingui/core/macro';
import React from 'react';
import { useSession } from '@/lib/jellyfin/session';
import type { AiostreamsUser } from '@/lib/jellyfin/types';
import { storage } from '@/lib/storage';
import { KidsPinPad } from './pin-pad';

const unlockedKey = (base: string, userId: string) =>
  `aiostreams-web-kids-settings:${base}:${userId}`;

export function isKidsUser(user: unknown): boolean {
  return !!(user as AiostreamsUser | undefined)?.aiostreams?.kids;
}

export function KidsSettingsGate({ children }: { children: React.ReactNode }) {
  const { client, user } = useSession();
  const kids = isKidsUser(user);
  const [open, setOpen] = React.useState(
    () => !kids || storage.get<boolean>(unlockedKey(client.base, user.Id!))
  );
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setOpen(
      !kids || !!storage.get<boolean>(unlockedKey(client.base, user.Id!))
    );
  }, [kids, client.base, user.Id]);

  if (!kids || open) return <>{children}</>;

  return (
    <KidsPinPad
      title={t`Parent PIN`}
      help={t`Settings on a kids profile need a parent PIN.`}
      error={error}
      busy={busy}
      onSubmit={async (pin) => {
        setBusy(true);
        setError(null);
        try {
          await client.post('/AIOStreams/Kids/Parent', { Pin: pin });
          storage.set(unlockedKey(client.base, user.Id!), true);
          setOpen(true);
        } catch {
          setError(t`That PIN did not match.`);
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}
