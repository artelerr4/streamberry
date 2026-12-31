import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@aiostreams/ui/button';
import { cn } from '@aiostreams/ui/core/styling';
import { useAction } from '@/lib/input';
import { usePageShown } from '@/lib/page-shown';

const KEYS = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '',
  '0',
  '⌫',
] as const;

export function KidsPinPad({
  title,
  help,
  error,
  busy,
  onSubmit,
  onCancel,
}: {
  title: string;
  help?: string;
  error?: string | null;
  busy?: boolean;
  onSubmit(pin: string): void | Promise<void>;
  onCancel?: () => void;
}) {
  const shown = usePageShown();
  const [pin, setPin] = React.useState('');
  const submit = React.useCallback(
    (next: string) => {
      if (next.length < 4 || busy) return;
      void onSubmit(next);
    },
    [busy, onSubmit]
  );
  const press = (key: string) => {
    if (busy) return;
    if (key === '⌫') {
      setPin((p) => p.slice(0, -1));
      return;
    }
    if (!/^\d$/.test(key)) return;
    setPin((p) => (p + key).slice(0, 12));
  };
  useAction('back', () => onCancel?.(), shown);
  React.useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') press(e.key);
      else if (e.key === 'Backspace') press('⌫');
      else if (e.key === 'Enter') submit(pin);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  React.useEffect(() => {
    if (!shown) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [shown]);

  if (!shown) return null;

  return createPortal(
    <div
      data-ui="kids-pin"
      role="dialog"
      data-state="open"
      aria-modal="true"
      aria-labelledby="kids-pin-title"
      className="fixed inset-0 z-[200] flex h-[100dvh] w-screen items-center justify-center overflow-y-auto bg-[--background] px-4 py-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto flex w-full max-w-xs flex-col items-center gap-4">
        <h1
          id="kids-pin-title"
          data-ui="page-title"
          className="text-center text-xl font-semibold"
        >
          {title}
        </h1>
        {help && <p className="text-center text-sm text-[--muted]">{help}</p>}
        <div
          aria-live="polite"
          className="flex h-8 items-center gap-2"
          aria-label={t`PIN digits entered`}
        >
          {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
            <span
              key={i}
              className={cn(
                'size-3 rounded-full',
                i < pin.length ? 'bg-white' : 'bg-white/25'
              )}
            />
          ))}
        </div>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <div className="grid w-full grid-cols-3 gap-2 overflow-visible p-1">
          {KEYS.map((key, i) =>
            key ? (
              <Button
                key={key}
                type="button"
                intent="gray-subtle"
                className="h-14 rounded-2xl text-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[--ring]"
                disabled={busy}
                autoFocus={i === 0}
                onClick={() => press(key)}
              >
                {key}
              </Button>
            ) : (
              <span key={`empty-${i}`} />
            )
          )}
        </div>
        <Button
          intent="primary"
          className="rounded-full"
          disabled={busy || pin.length < 4}
          onClick={() => submit(pin)}
        >
          <Trans>OK</Trans>
        </Button>
        {onCancel && (
          <Button
            intent="gray-outline"
            className="rounded-full"
            onClick={onCancel}
          >
            <Trans>Cancel</Trans>
          </Button>
        )}
      </div>
    </div>,
    document.body
  );
}
