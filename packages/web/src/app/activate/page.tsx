import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Button } from '@aiostreams/ui/button';
import { TextInput } from '@aiostreams/ui/text-input';
import { PasswordInput } from '@aiostreams/ui/password-input';
import { QrCode } from '@/components/qr-code';
import { tvLayout } from '@/lib/device';
import { currentHost } from '@/lib/hosts';
import {
  approveActivation,
  listOwnedProfiles,
  loginOwned,
  lookupActivation,
  pollActivation,
  readDeviceToken,
  saveActiveProfileId,
  saveDeviceToken,
  startActivation,
  type OwnedProfile,
} from '@/lib/owned-auth';
import { saveCredentials } from '@/lib/jellyfin/credentials';

function spaced(code: string): string {
  return code.split('').join(' ');
}

function activateUrl(code: string): string {
  return `${window.location.origin}/activate?code=${code}`;
}

export function activateSearch(): { active: boolean; code: string } {
  const hash = window.location.hash.replace(/^#/, '');
  const [path, query = ''] = hash.split('?');
  const params = new URLSearchParams(query);
  const search = new URLSearchParams(window.location.search);
  const code = params.get('code') || search.get('code') || '';
  return {
    active: path === '/activate' || window.location.pathname === '/activate',
    code,
  };
}

export function TvActivateScreen({
  base,
  onActivated,
  onBack,
}: {
  base: string;
  onActivated: (result: {
    jellyfinToken: string;
    userId: string;
    token: string;
  }) => void;
  onBack: () => void;
}) {
  const [code, setCode] = React.useState('');
  const [secret, setSecret] = React.useState('');
  const [expiresAt, setExpiresAt] = React.useState(0);
  const [left, setLeft] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const newCodeRef = React.useRef<HTMLButtonElement>(null);

  const begin = React.useCallback(async () => {
    setError(null);
    try {
      const started = await startActivation(base, {
        deviceName: currentHost().device?.()?.name || 'TV',
        clientType: currentHost().tv ? 'tv' : 'web',
      });
      setCode(started.code);
      setSecret(started.pollSecret);
      setExpiresAt(started.expiresAt);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [base]);

  React.useEffect(() => {
    void begin();
  }, [begin]);

  React.useEffect(() => {
    if (!expiresAt) return;
    const tick = () =>
      setLeft(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  React.useEffect(() => {
    if (left === 0 && code) newCodeRef.current?.focus();
  }, [left, code]);

  React.useEffect(() => {
    if (!secret) return;
    const id = window.setInterval(() => {
      void pollActivation(base, secret)
        .then((result) => {
          if (
            result.status === 'approved' &&
            result.token &&
            result.jellyfinToken &&
            result.userId
          ) {
            saveDeviceToken(result.token, base);
            onActivated({
              jellyfinToken: result.jellyfinToken,
              userId: result.userId,
              token: result.token,
            });
          }
        })
        .catch((err: Error & { status?: number }) => {
          if (err.status === 410) setLeft(0);
        });
    }, 2000);
    return () => window.clearInterval(id);
  }, [base, onActivated, secret]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] px-6 text-white">
      <h1 className="text-3xl font-semibold">
        <Trans>Activate this TV</Trans>
      </h1>
      <p className="mt-3 max-w-md text-center text-white/70">
        <Trans>Enter this code on your phone, or scan the QR code.</Trans>
      </p>
      <p
        data-ui="activation-code"
        className="mt-8 font-mono text-6xl tracking-[0.4em] text-white"
      >
        {code ? spaced(code) : '······'}
      </p>
      <p className="mt-4 text-lg text-white/80">
        {left > 0 ? (
          <Trans>Expires in {left} seconds</Trans>
        ) : (
          <Trans>This code has expired</Trans>
        )}
      </p>
      {code && left > 0 && (
        <div className="mt-8 rounded-2xl bg-white p-4">
          <QrCode
            text={activateUrl(code)}
            label={t`QR code to activate this TV`}
            className="size-48"
          />
        </div>
      )}
      {error && <p className="mt-4 text-red-300">{error}</p>}
      <div className="mt-8 flex gap-3">
        <Button
          ref={newCodeRef}
          intent="primary"
          className="rounded-full focus-visible:ring-4 focus-visible:ring-white"
          onClick={() => void begin()}
        >
          <Trans>Get New Code</Trans>
        </Button>
        <Button intent="gray-outline" className="rounded-full" onClick={onBack}>
          <Trans>Back</Trans>
        </Button>
      </div>
    </div>
  );
}

export function ApproveActivateScreen({
  base,
  initialCode,
}: {
  base: string;
  initialCode: string;
}) {
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [pin, setPin] = React.useState('');
  const [code, setCode] = React.useState(initialCode);
  const [deviceName, setDeviceName] = React.useState('');
  const [profiles, setProfiles] = React.useState<OwnedProfile[]>([]);
  const [profileId, setProfileId] = React.useState('');
  const [signedIn, setSignedIn] = React.useState(!!readDeviceToken(base));
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!code || code.replace(/\D/g, '').length !== 6) return;
    void lookupActivation(base, code).then((info) => {
      if (info.deviceName) setDeviceName(info.deviceName);
      if (info.status === 'invalid') setError(t`That code is not valid`);
      if (info.status === 'expired') setError(t`That code has expired`);
      if (info.status === 'consumed' || info.status === 'approved')
        setError(t`That code has already been used`);
    });
  }, [base, code]);

  React.useEffect(() => {
    if (!signedIn) return;
    void listOwnedProfiles(base)
      .then((data) => {
        setProfiles(data.profiles);
        setProfileId(data.profiles[0]?.id ?? '');
      })
      .catch(() => setSignedIn(false));
  }, [base, signedIn]);

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await loginOwned(base, {
        username,
        password,
        deviceName: 'Phone',
        clientType: 'web',
        pin: pin || undefined,
      });
      saveDeviceToken(result.token, base);
      saveActiveProfileId(result.profile.id);
      setSignedIn(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const approve = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await approveActivation(base, {
        code,
        profileId: profileId || undefined,
        deviceName: deviceName || undefined,
        pin: pin || undefined,
      });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#09090B] px-4 text-white">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-black/40 p-6">
        <h1 className="text-center text-2xl font-semibold">
          <Trans>Approve this TV</Trans>
        </h1>
        {done ? (
          <p className="text-center text-white/80">
            <Trans>The TV is signed in. You can put your phone away.</Trans>
          </p>
        ) : !signedIn ? (
          <form className="space-y-3" onSubmit={(e) => void signIn(e)}>
            <TextInput
              label={t`Username`}
              autoComplete="username"
              value={username}
              onValueChange={setUsername}
            />
            <PasswordInput
              label={t`Password`}
              autoComplete="current-password"
              value={password}
              onValueChange={setPassword}
            />
            <TextInput
              label={t`Profile PIN`}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onValueChange={(v) => setPin(v.replace(/\D/g, '').slice(0, 12))}
            />
            {error && <p className="text-sm text-red-300">{error}</p>}
            <Button
              type="submit"
              intent="primary"
              className="w-full rounded-full"
              loading={busy}
            >
              <Trans>Sign in</Trans>
            </Button>
          </form>
        ) : (
          <form className="space-y-3" onSubmit={(e) => void approve(e)}>
            <TextInput
              label={t`6-digit code`}
              inputMode="numeric"
              value={code}
              onValueChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            />
            <TextInput
              label={t`Device name`}
              value={deviceName}
              onValueChange={setDeviceName}
            />
            {profiles.length > 0 && (
              <label className="block text-sm">
                <span className="mb-1 block text-white/70">
                  <Trans>Default profile</Trans>
                </span>
                <select
                  className="w-full rounded-lg border border-white/15 bg-black px-3 py-2"
                  value={profileId}
                  onChange={(e) => setProfileId(e.target.value)}
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {profiles.find((profile) => profile.id === profileId)?.hasPin && (
              <TextInput
                label={t`Profile PIN`}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={pin}
                onValueChange={(v) => setPin(v.replace(/\D/g, '').slice(0, 12))}
              />
            )}
            {error && <p className="text-sm text-red-300">{error}</p>}
            <Button
              type="submit"
              intent="primary"
              className="w-full rounded-full"
              loading={busy}
            >
              <Trans>Approve</Trans>
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

export function ActivateGate({
  base,
  onActivated,
}: {
  base: string;
  onActivated?: () => void;
}) {
  const search = activateSearch();
  if (!search.active) return null;
  if (tvLayout() && !search.code) {
    return (
      <TvActivateScreen
        base={base}
        onBack={() => {
          window.location.hash = '';
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        }}
        onActivated={(result) => {
          saveCredentials(base, {
            serverId: 'thiatro',
            token: result.jellyfinToken,
            userId: result.userId,
          });
          onActivated?.();
          window.location.reload();
        }}
      />
    );
  }
  return <ApproveActivateScreen base={base} initialCode={search.code} />;
}
