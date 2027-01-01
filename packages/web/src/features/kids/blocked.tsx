import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { Button } from '@aiostreams/ui/button';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/lib/jellyfin/session';
import { PageMessage } from '@/components/shell/page';
import { KidsPinPad } from './pin-pad';

export function KidsBlockedTitle({
  itemId,
  onOpened,
}: {
  itemId: string;
  onOpened(): void;
}) {
  const { client } = useSession();
  const queryClient = useQueryClient();
  const [asking, setAsking] = React.useState<'unlock' | 'approve' | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const unlock = async (pin: string, approve: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await client.post(
        approve ? '/AIOStreams/Kids/Approve' : '/AIOStreams/Kids/Unlock',
        { Pin: pin, ItemId: itemId }
      );
      await queryClient.invalidateQueries({ queryKey: ['jf'] });
      onOpened();
    } catch {
      setError(t`That PIN did not match.`);
    } finally {
      setBusy(false);
    }
  };

  if (asking) {
    return (
      <KidsPinPad
        title={t`Parent PIN`}
        help={
          asking === 'approve'
            ? t`Approve this title for this kids profile.`
            : t`Open this title once.`
        }
        error={error}
        busy={busy}
        onCancel={() => setAsking(null)}
        onSubmit={(pin) => unlock(pin, asking === 'approve')}
      />
    );
  }

  return (
    <PageMessage>
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 text-center">
        <h1 data-ui="page-title" className="text-xl font-semibold">
          <Trans>This title is blocked</Trans>
        </h1>
        <p className="text-sm text-[--muted]">
          <Trans>
            It is outside this kids profile’s age limit, or it has no rating.
          </Trans>
        </p>
        <Button
          intent="primary"
          className="rounded-full"
          autoFocus
          onClick={() => setAsking('unlock')}
        >
          <Trans>Ask a parent</Trans>
        </Button>
        <Button
          intent="gray-outline"
          className="rounded-full"
          onClick={() => setAsking('approve')}
        >
          <Trans>Approve for this profile</Trans>
        </Button>
      </div>
    </PageMessage>
  );
}
