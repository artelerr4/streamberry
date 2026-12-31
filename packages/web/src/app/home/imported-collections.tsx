import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/lib/jellyfin/session';
import { useKey } from '@/lib/jellyfin/queries';
import { posterUrl } from '@/lib/artwork/urls';
import { href, itemPath, navigate, to } from '@/lib/paths';
import { settings, useSetting } from '@/lib/settings';
import { MediaRow } from '@/components/media/media-row';
import { PosterCard } from '@/components/media/cards';
import { PageHeader, PageMessage, PAGE_TOP } from '@/components/shell/page';
import { LuffyError } from '@aiostreams/ui/shared/luffy-error';
import { cn } from '@aiostreams/ui/core/styling';
import type { BaseItemDto } from '@/lib/jellyfin/types';

export interface ImportedCollectionResult {
  Name?: string;
  Items?: BaseItemDto[];
}

export function useImportedCollection(url: string | undefined) {
  const { client } = useSession();
  const key = useKey();
  return useQuery({
    queryKey: [...key, 'imported-collection', url],
    enabled: !!url,
    staleTime: 10 * 60_000,
    queryFn: () =>
      client.get<ImportedCollectionResult>('/AIOStreams/ImportedCollection', {
        Url: url,
      }),
  });
}

function CollectionRow({
  id,
  url,
  name,
}: {
  id: string;
  url: string;
  name: string;
}) {
  const { client } = useSession();
  const loaded = useImportedCollection(url);
  const items = loaded.data?.Items ?? [];
  if (!loaded.isLoading && !items.length) return null;
  return (
    <MediaRow
      id={`imported:${id}`}
      title={loaded.data?.Name || name}
      shape="poster"
      loading={loaded.isLoading}
      action={
        <button
          type="button"
          className="text-sm text-[--muted]"
          onClick={() => navigate(to.importedCollection(id))}
        >
          <Trans>Open</Trans>
        </button>
      }
    >
      {items.slice(0, 20).map((item) => (
        <PosterCard
          key={item.Id}
          href={href(itemPath(item))}
          image={(width) => posterUrl(client, item, { maxWidth: width })}
          title={item.Name ?? ''}
          subtitle={item.ProductionYear ? String(item.ProductionYear) : ''}
          itemType={item.Type}
        />
      ))}
    </MediaRow>
  );
}

/** Extra Home rows for lists the profile imported. Existing collection rows stay as they are. */
export function ImportedCollectionRows() {
  const [collections] = useSetting(settings.interface.importedCollections);
  if (!collections.length) return null;
  return (
    <>
      {collections.map((collection) => (
        <CollectionRow
          key={collection.id}
          id={collection.id}
          url={collection.url}
          name={collection.name}
        />
      ))}
    </>
  );
}

export function ImportedCollectionPage({ id }: { id: string }) {
  const { client } = useSession();
  const [collections] = useSetting(settings.interface.importedCollections);
  const collection = collections.find((item) => item.id === id);
  const loaded = useImportedCollection(collection?.url);
  if (!collection)
    return (
      <PageMessage>
        <LuffyError title={t`This collection is not on Home`} />
      </PageMessage>
    );
  const items = loaded.data?.Items ?? [];
  return (
    <div
      className={cn(
        'relative z-[1] space-y-6 px-4 pb-16 lg:ps-[var(--page-start,0px)] lg:pe-10',
        PAGE_TOP
      )}
    >
      <PageHeader title={loaded.data?.Name || collection.name} />
      {loaded.isError && (
        <p className="text-[--muted]">
          <Trans>Could not load this collection.</Trans>
        </p>
      )}
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
        {items.map((item) => (
          <PosterCard
            key={item.Id}
            href={href(itemPath(item))}
            image={(width) => posterUrl(client, item, { maxWidth: width })}
            title={item.Name ?? ''}
            subtitle={item.ProductionYear ? String(item.ProductionYear) : ''}
            itemType={item.Type}
          />
        ))}
      </div>
    </div>
  );
}
