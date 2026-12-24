import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { BiHide, BiShow, BiChevronDown, BiChevronUp } from 'react-icons/bi';
import { Button, IconButton } from '@aiostreams/ui/button';
import { TextInput } from '@aiostreams/ui/text-input';
import { Modal } from '@aiostreams/ui/modal';
import { Switch } from '@aiostreams/ui/switch';
import { LuffyError } from '@aiostreams/ui/shared/luffy-error';
import {
  moveChannel,
  type LineupPrefs,
} from '@aiostreams/core/src/jellyfin/lineup-prefs';
import {
  organizeChannels,
  sourceName,
  useAllChannels,
  useCleanChannelNames,
  useLineupPrefs,
} from '@/features/live-tv/lineup';
import { ChannelSearch } from '@/features/live-tv/channel-search';
import { searchWords } from '@/features/live-tv/channel-match';
import { foldName } from '@/features/live-tv/organize-match';
import { navigate, to } from '@/lib/paths';
import {
  FIT_WINDOW,
  PAGE_TOP,
  PageHeader,
  PageMessage,
} from '@/components/shell/page';
import { cn } from '@aiostreams/ui/core/styling';
import type { BaseItemDto } from '@/lib/jellyfin/types';
import { settings, useSetting } from '@/lib/settings';

const PAGE = cn(
  'relative z-[1] flex flex-col gap-4 px-4 lg:ps-[var(--page-start,0px)] lg:pe-10',
  PAGE_TOP,
  FIT_WINDOW
);

function newGroupId() {
  return `g${Date.now().toString(36)}`;
}

export function OrganizeChannelsPage() {
  const {
    prefs,
    save,
    isLoading: prefsLoading,
    isError: prefsError,
  } = useLineupPrefs();
  const clean = useCleanChannelNames();
  const [, setClean] = useSetting(settings.interface.cleanChannelNames);
  const all = useAllChannels();
  const [query, setQuery] = React.useState('');
  const [groupName, setGroupName] = React.useState('');
  const [renaming, setRenaming] = React.useState<BaseItemDto | null>(null);
  const [renameTo, setRenameTo] = React.useState('');
  const words = searchWords(query);

  const organized = React.useMemo(
    () =>
      organizeChannels(all.channels, prefs, {
        clean,
        includeHidden: true,
      }),
    [all.channels, prefs, clean]
  );
  const listed = React.useMemo(() => {
    if (!words.length) return organized;
    return organized.filter((channel) => {
      const hay = foldName(
        [channel.Name, sourceName(channel), channel.ChannelNumber].join(' ')
      );
      return words.every((word) => hay.includes(word));
    });
  }, [organized, words]);

  const hidden = new Set(prefs.hidden);
  const locked = prefsLoading || all.isLoading;

  const update = (next: (current: LineupPrefs) => LineupPrefs) => {
    if (locked) return;
    void save(next);
  };

  const lineupIdsFor = (current: LineupPrefs) => {
    const lineup = organizeChannels(all.channels, current, {
      clean,
      includeHidden: true,
    });
    const shown = words.length
      ? lineup.filter((channel) => {
          const hay = foldName(
            [channel.Name, sourceName(channel), channel.ChannelNumber].join(' ')
          );
          return words.every((word) => hay.includes(word));
        })
      : lineup;
    return {
      full: lineup.map((channel) => channel.Id!).filter(Boolean),
      visible: shown.map((channel) => channel.Id!).filter(Boolean),
    };
  };

  if (all.isError || prefsError)
    return (
      <PageMessage>
        <LuffyError
          title={
            prefsError
              ? t`Could not load the lineup`
              : t`Could not load channels`
          }
        />
      </PageMessage>
    );

  return (
    <div data-ui="live-organize" className={PAGE}>
      <PageHeader
        title={<Trans>Organize channels</Trans>}
        actions={
          <Button
            intent="gray-subtle"
            className="rounded-full"
            onClick={() => navigate(to.live())}
          >
            <Trans>Back to Live TV</Trans>
          </Button>
        }
      />
      <p className="text-sm text-[--muted]">
        <Trans>
          Hide, reorder, rename and group channels for this profile only. Other
          people on this server keep their own lineup.
        </Trans>
      </p>
      <Switch
        side="right"
        label={t`Clean channel names`}
        help={t`Shows a shorter name. Search still finds the original IPTV name.`}
        value={clean}
        onValueChange={setClean}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <ChannelSearch value={query} onChange={setQuery} />
        <div className="flex min-w-0 flex-1 gap-2">
          <TextInput
            value={groupName}
            onValueChange={setGroupName}
            placeholder={t`New group`}
            aria-label={t`New group`}
            className="rounded-full"
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              const name = groupName.trim();
              if (!name) return;
              update((current) => ({
                ...current,
                groups: [
                  ...current.groups,
                  { id: newGroupId(), name, channels: [] },
                ],
              }));
              setGroupName('');
            }}
          />
          <Button
            intent="white"
            className="rounded-full"
            disabled={locked || !groupName.trim()}
            onClick={() => {
              const name = groupName.trim();
              if (!name) return;
              update((current) => ({
                ...current,
                groups: [
                  ...current.groups,
                  { id: newGroupId(), name, channels: [] },
                ],
              }));
              setGroupName('');
            }}
          >
            <Trans>Add group</Trans>
          </Button>
        </div>
      </div>
      {prefs.groups.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {prefs.groups.map((group) => (
            <span
              key={group.id}
              className="inline-flex items-center gap-2 rounded-full bg-gray-900 px-3 py-1 text-sm"
            >
              {group.name}
              <button
                type="button"
                className="text-[--muted] hover:text-white"
                onClick={() =>
                  update((current) => ({
                    ...current,
                    groups: current.groups.filter((g) => g.id !== group.id),
                  }))
                }
              >
                <Trans>Remove</Trans>
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pb-8">
        {(all.isLoading || prefsLoading) && (
          <p className="p-4 text-[--muted]">
            <Trans>Loading channels…</Trans>
          </p>
        )}
        {listed.map((channel, index) => {
          const id = channel.Id!;
          const isHidden = hidden.has(id);
          return (
            <div
              key={id}
              data-ui="organize-row"
              className={
                isHidden
                  ? 'flex flex-wrap items-center gap-2 rounded-xl bg-white/5 px-3 py-2 opacity-50'
                  : 'flex flex-wrap items-center gap-2 rounded-xl bg-white/5 px-3 py-2'
              }
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{channel.Name}</p>
                {sourceName(channel) !== channel.Name && (
                  <p className="truncate text-xs text-[--muted]">
                    {sourceName(channel)}
                  </p>
                )}
              </div>
              <IconButton
                intent="gray-subtle"
                className="rounded-full"
                icon={<BiChevronUp />}
                aria-label={t`Move up`}
                disabled={locked || index === 0}
                onClick={() =>
                  update((current) => {
                    const { full, visible } = lineupIdsFor(current);
                    return {
                      ...current,
                      order: moveChannel(full, visible, id, -1),
                    };
                  })
                }
              />
              <IconButton
                intent="gray-subtle"
                className="rounded-full"
                icon={<BiChevronDown />}
                aria-label={t`Move down`}
                disabled={locked || index === listed.length - 1}
                onClick={() =>
                  update((current) => {
                    const { full, visible } = lineupIdsFor(current);
                    return {
                      ...current,
                      order: moveChannel(full, visible, id, 1),
                    };
                  })
                }
              />
              <IconButton
                intent="gray-subtle"
                className="rounded-full"
                icon={isHidden ? <BiShow /> : <BiHide />}
                aria-label={isHidden ? t`Show channel` : t`Hide channel`}
                disabled={locked}
                onClick={() =>
                  update((current) => ({
                    ...current,
                    hidden: current.hidden.includes(id)
                      ? current.hidden.filter((item) => item !== id)
                      : [...current.hidden, id],
                  }))
                }
              />
              <Button
                size="sm"
                intent="gray-subtle"
                className="rounded-full"
                onClick={() => {
                  setRenaming(channel);
                  setRenameTo(channel.Name ?? '');
                }}
              >
                <Trans>Rename</Trans>
              </Button>
              {prefs.groups.map((group) => {
                const inGroup = group.channels.includes(id);
                return (
                  <Button
                    key={group.id}
                    size="sm"
                    intent={inGroup ? 'white' : 'gray-subtle'}
                    className="rounded-full"
                    disabled={locked}
                    onClick={() =>
                      update((current) => ({
                        ...current,
                        groups: current.groups.map((g) =>
                          g.id !== group.id
                            ? g
                            : {
                                ...g,
                                channels: g.channels.includes(id)
                                  ? g.channels.filter((item) => item !== id)
                                  : [...g.channels, id],
                              }
                        ),
                      }))
                    }
                  >
                    {group.name}
                  </Button>
                );
              })}
            </div>
          );
        })}
      </div>
      <Modal
        open={!!renaming}
        onOpenChange={(open) => !open && setRenaming(null)}
        title={t`Rename channel`}
      >
        <TextInput
          value={renameTo}
          onValueChange={setRenameTo}
          aria-label={t`Channel name`}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !renaming?.Id) return;
            e.preventDefault();
            const name = renameTo.trim();
            const channelId = renaming.Id;
            update((current) => {
              const names = { ...current.names };
              if (name) names[channelId] = name;
              else delete names[channelId];
              return { ...current, names };
            });
            setRenaming(null);
          }}
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button
            intent="gray-subtle"
            className="rounded-full"
            onClick={() => {
              if (!renaming?.Id) return;
              const channelId = renaming.Id;
              update((current) => {
                const names = { ...current.names };
                delete names[channelId];
                return { ...current, names };
              });
              setRenaming(null);
            }}
          >
            <Trans>Use original</Trans>
          </Button>
          <Button
            intent="white"
            className="rounded-full"
            onClick={() => {
              if (!renaming?.Id) return;
              const name = renameTo.trim();
              const channelId = renaming.Id;
              update((current) => {
                const names = { ...current.names };
                if (name) names[channelId] = name;
                else delete names[channelId];
                return { ...current, names };
              });
              setRenaming(null);
            }}
          >
            <Trans>Save</Trans>
          </Button>
        </div>
      </Modal>
    </div>
  );
}
