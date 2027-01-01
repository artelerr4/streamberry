import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { Select } from '@aiostreams/ui/select';
import { Combobox } from '@aiostreams/ui/combobox';
import { Switch } from '@/components/switch';
import { phone, touchScreen } from '@/lib/device';
import { useLiveTvView, useViews } from '@/lib/jellyfin/queries';
import { libraryLabel } from '@/lib/format';
import {
  settings,
  useSetting,
  MAX_FEATURED,
  HERO_SECONDS,
  ROW_LENGTHS,
  TRAILER_SPOTS,
  type EpisodeLayout,
  type HeroMode,
  type ImportedCollection,
  type LiveTvPlace,
  type PosterLine,
  type PosterSize,
} from '@/lib/settings';
import { TextInput } from '@aiostreams/ui/text-input';
import { Button } from '@aiostreams/ui/button';
import { useSession } from '@/lib/jellyfin/session';
import { SettingsCard } from './_components/settings-card';
import { seconds, deviceOnly, DeviceOnly } from './_components/common';

const NOTHING = 'none';

const option = (value: string, label: string) => ({
  value,
  label,
  textValue: label,
});

function HomeCard() {
  const views = useViews();
  const [featured, setFeatured] = useSetting(settings.interface.featured);
  const [heroMode, setHeroMode] = useSetting(settings.interface.heroMode);
  const [heroSeconds, setHeroSeconds] = useSetting(
    settings.interface.heroSeconds
  );
  const [mergeNextUp, setMergeNextUp] = useSetting(
    settings.interface.mergeNextUp
  );
  const [liveTv, setLiveTv] = useSetting(settings.interface.liveTv);
  const [cleanChannelNames, setCleanChannelNames] = useSetting(
    settings.interface.cleanChannelNames
  );
  const [rowLength, setRowLength] = useSetting(settings.interface.rowLength);
  const hasLiveTv = !!useLiveTvView().data;

  const featuredOptions = [
    option('resume', t`Continue watching`),
    option('next-up', t`Next up`),
    ...(views.data?.Items ?? []).map((v) =>
      option(
        `view:${v.Id}`,
        [v.Name, libraryLabel(v)].filter(Boolean).join(' · ')
      )
    ),
    option(NOTHING, t`Nothing`),
  ];
  // Catalogs since removed would count towards the limit without showing.
  const known = new Set(featuredOptions.map((o) => o.value));
  const featuredValue =
    featured === 'auto'
      ? []
      : !featured.length
        ? [NOTHING]
        : views.data
          ? featured.filter((s) => known.has(s))
          : featured;
  // Nothing excludes every other choice.
  const changeFeatured = (next: string[]) => {
    const added = next.filter((v) => !featuredValue.includes(v));
    if (added.includes(NOTHING)) setFeatured([]);
    else {
      const sources = next.filter((v) => v !== NOTHING);
      setFeatured(sources.length ? sources : 'auto');
    }
  };

  return (
    <SettingsCard name="home" title={t`Home`} holds="profile">
      <Combobox
        multiple
        label={t`Featured on home`}
        help={t`Up to ${MAX_FEATURED}, mixed together. Left empty, your first movie and show libraries are featured.`}
        placeholder={t`Automatic`}
        emptyMessage={t`Nothing matches.`}
        options={featuredOptions}
        maxItems={MAX_FEATURED}
        value={featuredValue}
        onValueChange={changeFeatured}
      />
      <Select
        label={t`Hero`}
        help={t`Following pins it above the rows and shows the card the pointer, keyboard or remote is on, starting with a featured title, behind the whole page or in its top corner. Touch screens and narrow windows keep it rotating.`}
        options={[
          { value: 'rotate', label: t`Rotates through featured titles` },
          { value: 'follow', label: t`Follows the selected card` },
          {
            value: 'corner',
            label: t`Follows the selected card, in the corner`,
          },
        ]}
        value={heroMode}
        onValueChange={(value) => setHeroMode(value as HeroMode)}
      />
      <Select
        label={t`Time on each title`}
        help={t`How long the hero stays on a featured title while it rotates.`}
        options={HERO_SECONDS.map((s) => ({
          value: String(s),
          label: seconds(s),
        }))}
        value={String(heroSeconds)}
        onValueChange={(v) => setHeroSeconds(Number(v))}
      />
      <Select
        label={t`Titles in each library row`}
        help={t`A row with more ends with a card that opens the whole library in Discover.`}
        options={ROW_LENGTHS.map((length) => ({
          value: String(length),
          label: length === 'all' ? t`All` : String(length),
        }))}
        value={String(rowLength)}
        onValueChange={(value) =>
          setRowLength(
            ROW_LENGTHS.find((length) => String(length) === value) ?? 'all'
          )
        }
      />
      <Switch
        side="right"
        label={t`Merge continue watching and next up`}
        help={t`Shows next episodes in the continue watching row, after what you are partway through.`}
        value={mergeNextUp}
        onValueChange={setMergeNextUp}
      />
      {hasLiveTv && (
        <Select
          label={t`Live TV`}
          help={t`Hidden, channels also leave search and favourites.`}
          options={[
            { value: 'home', label: t`On home and in the navigation` },
            { value: 'nav', label: t`In the navigation only` },
            { value: 'off', label: t`Hidden` },
          ]}
          value={liveTv}
          onValueChange={(value) => setLiveTv(value as LiveTvPlace)}
        />
      )}
      {hasLiveTv && (
        <Switch
          side="right"
          label={t`Clean channel names`}
          help={t`Shows shorter Live TV names without country prefixes, quality tags and provider junk. Search still finds the original name.`}
          value={cleanChannelNames}
          onValueChange={setCleanChannelNames}
        />
      )}
      <ImportedCollectionsSetting />
    </SettingsCard>
  );
}

function ImportedCollectionsSetting() {
  const { client } = useSession();
  const [collections, setCollections] = useSetting(
    settings.interface.importedCollections
  );
  const [draft, setDraft] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const add = async () => {
    const url = draft.trim();
    if (!url || busy) return;
    setBusy(true);
    setError('');
    try {
      const loaded = await client.get<{ Name?: string }>(
        '/AIOStreams/ImportedCollection',
        { Url: url }
      );
      const next: ImportedCollection = {
        id: `${Date.now().toString(36)}`,
        url,
        name: loaded.Name || url,
      };
      if (collections.some((item) => item.url === url)) {
        setDraft('');
        return;
      }
      if (collections.length >= 20) {
        setError(t`You can keep 20 imported collections.`);
        return;
      }
      setCollections([...collections, next]);
      setDraft('');
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : t`Could not import this list`
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">
        <Trans>Import a collection</Trans>
      </p>
      <p className="text-sm text-[--muted]">
        <Trans>
          Paste a public TMDB list or collection, Trakt list, or MDBList URL. It
          appears on Home with your other collections.
        </Trans>
      </p>
      <div className="flex flex-wrap gap-2">
        <TextInput
          value={draft}
          onValueChange={setDraft}
          placeholder={t`https://www.themoviedb.org/list/…`}
          aria-label={t`Collection URL`}
          className="min-w-[16rem] flex-1"
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add();
          }}
        />
        <Button
          size="sm"
          intent="white"
          className="rounded-full"
          disabled={busy}
          onClick={() => void add()}
        >
          <Trans>Add</Trans>
        </Button>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
      {collections.map((collection) => (
        <div
          key={collection.id}
          className="flex items-center justify-between gap-3"
        >
          <span className="truncate text-sm">{collection.name}</span>
          <Button
            size="sm"
            intent="gray-subtle"
            className="rounded-full"
            onClick={() =>
              setCollections(
                collections.filter((item) => item.id !== collection.id)
              )
            }
          >
            <Trans>Remove</Trans>
          </Button>
        </div>
      ))}
    </div>
  );
}

export function BrowsingSection() {
  const [combineSearch, setCombineSearch] = useSetting(
    settings.interface.combineSearch
  );
  const [posterSize, setPosterSize] = useSetting(settings.interface.posterSize);
  const [posterLines, setPosterLines] = useSetting(
    settings.interface.posterLines
  );
  const [episodeLayout, setEpisodeLayout] = useSetting(
    settings.interface.episodeLayout
  );
  const [cardPreview, setCardPreview] = useSetting(
    settings.interface.cardPreview
  );
  const [trailers, setTrailers] = useSetting(settings.interface.trailers);
  const [trailerSound, setTrailerSound] = useSetting(
    settings.interface.trailerSound
  );
  const [blurSpoilers, setBlurSpoilers] = useSetting(
    settings.interface.blurSpoilers
  );
  const [markUnaired, setMarkUnaired] = useSetting(settings.next.markUnaired);
  const touch = touchScreen();

  return (
    <>
      <HomeCard />
      <SettingsCard
        name="posters-and-grids"
        title={t`Posters and grids`}
        holds="profile"
      >
        <Select
          label={t`Poster size`}
          help={t`How large cards are in a grid.`}
          options={[
            { value: 'small', label: t`Small` },
            { value: 'medium', label: t`Medium` },
            { value: 'large', label: t`Large` },
          ]}
          value={posterSize}
          onValueChange={(value) => setPosterSize(value as PosterSize)}
        />
        <Combobox
          multiple
          label={t`Under posters`}
          help={t`Left empty, posters stand alone. A poster without artwork still shows its title.`}
          placeholder={t`Nothing`}
          emptyMessage={t`Nothing matches.`}
          options={[option('title', t`Title`), option('year', t`Year`)]}
          value={posterLines}
          onValueChange={(value) => setPosterLines(value as PosterLine[])}
        />
        <Switch
          side="right"
          label={t`Combine movie and show results`}
          help={t`Shows search results in one grid instead of a row each for movies and shows.`}
          value={combineSearch}
          onValueChange={setCombineSearch}
        />
        {!touch && (
          <DeviceOnly>
            <Switch
              side="right"
              label={t`Preview the card you rest on`}
              help={deviceOnly(
                t`On home while the hero rotates, in search and in grids. Under a mouse a card pops out; with a keyboard or remote it opens out to its details.`
              )}
              value={cardPreview}
              onValueChange={setCardPreview}
            />
          </DeviceOnly>
        )}
      </SettingsCard>
      {!phone() && (
        <SettingsCard name="trailers" title={t`Trailers`} holds="device">
          <Combobox
            multiple
            label={t`Play by themselves`}
            help={t`Once you rest on a title for a moment. In the hero, only one you went to.`}
            placeholder={t`Nowhere`}
            emptyMessage={t`Nothing matches.`}
            options={[
              ...(touch ? [] : [option('cards', t`Cards`)]),
              option('hero', t`Hero`),
              option('item', t`Title pages`),
            ]}
            value={TRAILER_SPOTS.filter((spot) => trailers[spot])}
            onValueChange={(value) =>
              setTrailers(
                Object.fromEntries(
                  TRAILER_SPOTS.map((spot) => [spot, value.includes(spot)])
                ) as typeof trailers
              )
            }
          />
          <Switch
            side="right"
            label={t`Sound`}
            help={t`Off, a trailer still plays with sound once you open it whole.`}
            value={trailerSound}
            onValueChange={setTrailerSound}
          />
        </SettingsCard>
      )}
      <SettingsCard name="episodes" title={t`Episodes`} holds="profile">
        <DeviceOnly>
          <Select
            label={t`Episode layout`}
            help={deviceOnly(
              t`Automatic lists episodes on narrow screens and puts them in a row on wide ones.`
            )}
            options={[
              { value: 'auto', label: t`Automatic` },
              { value: 'row', label: t`Row` },
              { value: 'list', label: t`List` },
            ]}
            value={episodeLayout}
            onValueChange={(value) => setEpisodeLayout(value as EpisodeLayout)}
          />
        </DeviceOnly>
        <Switch
          side="right"
          label={t`Blur episodes you haven't started`}
          help={t`Blurs their pictures, titles and descriptions until the pointer, keyboard or remote is on one.`}
          value={blurSpoilers}
          onValueChange={setBlurSpoilers}
        />
        <Switch
          side="right"
          label={t`Mark unaired episodes`}
          help={t`Episodes that haven't aired yet show as unaired, ask before playing, and are passed over when playing on or downloading a season. Turn off if their air dates are often wrong.`}
          value={markUnaired}
          onValueChange={setMarkUnaired}
        />
      </SettingsCard>
    </>
  );
}
