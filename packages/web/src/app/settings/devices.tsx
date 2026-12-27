import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Button } from '@aiostreams/ui/button';
import {
  ConfirmationDialog,
  useConfirmationDialog,
} from '@aiostreams/ui/shared/confirmation-dialog';
import { tvLayout } from '@/lib/device';
import { useSession } from '@/lib/jellyfin/session';
import {
  listOwnedDevices,
  listOwnedProfiles,
  readDeviceToken,
  renameOwnedDevice,
  revokeOwnedDevice,
  type OwnedDevice,
  type OwnedProfile,
} from '@/lib/owned-auth';
import { SettingsCard, SettingsRow } from './_components/settings-card';
import { toast } from '@/lib/toast';

function when(ms: number): string {
  const delta = Date.now() - ms;
  if (delta < 60_000) return t`Just now`;
  if (delta < 3_600_000) return t`Minutes ago`;
  if (delta < 86_400_000) return t`Hours ago`;
  return new Date(ms).toLocaleString();
}

export function DevicesSection() {
  const { client } = useSession();
  const [devices, setDevices] = React.useState<OwnedDevice[]>([]);
  const [profiles, setProfiles] = React.useState<OwnedProfile[]>([]);
  const [currentId, setCurrentId] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<OwnedDevice | null>(null);

  const reload = React.useCallback(async () => {
    if (!readDeviceToken(client.base)) return;
    const [deviceData, profileData] = await Promise.all([
      listOwnedDevices(client.base),
      listOwnedProfiles(client.base).catch(() => ({ profiles: [] })),
    ]);
    setDevices(deviceData.devices);
    setCurrentId(deviceData.currentDeviceId);
    setProfiles(profileData.profiles);
  }, [client.base]);

  React.useEffect(() => {
    void reload().catch((err: Error) => toast.error(err.message));
  }, [reload]);

  const confirm = useConfirmationDialog({
    title: t`Revoke this device?`,
    description: t`It will be signed out on its next request. Other devices stay signed in.`,
    actionText: t`Revoke`,
    onConfirm: async () => {
      if (!pending) return;
      await revokeOwnedDevice(client.base, pending.id);
      setPending(null);
      await reload();
    },
  });

  if (!readDeviceToken(client.base)) {
    return (
      <SettingsCard>
        <SettingsRow
          label={t`Devices`}
          help={t`Sign in with a Thiatro account to manage the devices that can play here.`}
        >
          <span />
        </SettingsRow>
      </SettingsCard>
    );
  }

  const current = devices.find((d) => d.id === currentId) ?? devices[0];
  const others = devices.filter((d) => d.id !== current?.id);
  const profileName = (id: string | null) =>
    profiles.find((p) => p.id === id)?.name ?? t`Unknown profile`;

  const revoke = (device: OwnedDevice) => {
    if (tvLayout()) {
      setPending(device);
      confirm.open();
      return;
    }
    void revokeOwnedDevice(client.base, device.id)
      .then(reload)
      .catch((err: Error) => toast.error(err.message));
  };

  return (
    <>
      {current && (
        <SettingsCard name="this-device" title={t`This Device`}>
          <SettingsRow
            label={current.deviceName}
            help={`${current.clientType} · ${profileName(current.activeProfileId)} · ${when(current.lastSeenAt)}`}
          >
            <Button
              intent="gray-outline"
              className="rounded-full"
              onClick={() => {
                const name = window.prompt(t`Device name`, current.deviceName);
                if (!name) return;
                void renameOwnedDevice(client.base, current.id, name)
                  .then(reload)
                  .catch((err: Error) => toast.error(err.message));
              }}
            >
              <Trans>Rename</Trans>
            </Button>
          </SettingsRow>
        </SettingsCard>
      )}
      <SettingsCard name="signed-in-devices" title={t`Signed-in devices`}>
        {others.length === 0 && (
          <SettingsRow
            label={t`No other devices`}
            help={t`Only this device is signed in.`}
          >
            <span />
          </SettingsRow>
        )}
        {others.map((device) => (
          <SettingsRow
            key={device.id}
            label={device.deviceName}
            help={`${device.clientType} · ${profileName(device.activeProfileId)} · ${when(device.lastSeenAt)}`}
          >
            <Button
              intent="gray-outline"
              className="rounded-full focus-visible:ring-4 focus-visible:ring-white"
              onClick={() => revoke(device)}
            >
              <Trans>Revoke</Trans>
            </Button>
          </SettingsRow>
        ))}
      </SettingsCard>
      <ConfirmationDialog {...confirm} />
    </>
  );
}
