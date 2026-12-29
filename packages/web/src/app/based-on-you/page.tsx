import React from 'react';
import { Trans } from '@lingui/react/macro';
import { Skeleton } from '@aiostreams/ui/skeleton';
import { useSession } from '@/lib/jellyfin/session';
import { useBasedOnYouGenre, useRecommendations } from '@/lib/jellyfin/queries';
import { posterUrl, animatedPosterOf } from '@/lib/artwork/urls';
import { href, itemPath } from '@/lib/paths';
import { itemSubtitle } from '@/lib/format';
import { PosterCard } from '@/components/media/cards';
import { ItemMenu } from '@/components/media/item-menu';
import { PageBody } from '@/components/shell/page';
import { useSearchParam } from '@/hooks/use-search-param';
import { useInView } from '@/hooks/use-in-view';
import { useStart } from '@/lib/input';
import {
  appendUniqueItems,
  recommendationItems,
} from '@/app/home/based-on-you-data';
import type { BaseItemDto } from '@/lib/jellyfin/types';

export function BasedOnYouPage() {
  const { client } = useSession();
  const recommendations = useRecommendations();
  const [genre] = useSearchParam('genre');
  const pages = useBasedOnYouGenre(genre);
  const box = React.useRef<HTMLDivElement>(null);
  const allItems = recommendationItems(recommendations.data?.Rows ?? []);
  const genreItems = React.useMemo(() => {
    let items: BaseItemDto[] = [];
    for (const page of pages.data?.pages ?? []) {
      items = appendUniqueItems(items, page.Items ?? []);
    }
    return items;
  }, [pages.data?.pages]);
  const items = genre ? genreItems : allItems;
  const loading = genre
    ? pages.isLoading
    : recommendations.isLoading || !!recommendations.data?.Pending;
  const failed = genre
    ? pages.isError && !items.length
    : recommendations.isError;
  const loadMoreFailed =
    !!genre &&
    items.length > 0 &&
    (pages.isFetchNextPageError || pages.isError);
  const canLoadMore =
    !!genre &&
    !!pages.hasNextPage &&
    !pages.isError &&
    !pages.isFetchNextPageError;

  useStart(box, !loading && items.length > 0);

  React.useEffect(() => {
    if (!canLoadMore || pages.isFetchingNextPage || pages.isLoading) return;
    if (!items.length) void pages.fetchNextPage();
  }, [
    canLoadMore,
    items.length,
    pages.isFetchingNextPage,
    pages.isLoading,
    pages.fetchNextPage,
  ]);

  const sentinel = useInView<HTMLDivElement>(
    () => {
      if (!canLoadMore || pages.isFetchingNextPage) return;
      void pages.fetchNextPage();
    },
    '800px',
    [genre, items.length, pages.hasNextPage, pages.isFetchingNextPage]
  );

  return (
    <div ref={box} className="min-h-[100dvh] bg-[var(--background,#09090b)]">
      <PageBody>
        <div className="space-y-4 px-4 pb-16 pt-6 lg:ps-[var(--page-start,0px)] lg:pe-10">
          <h1 className="text-2xl font-semibold" data-nav-top>
            {genre ?? <Trans>Based on You</Trans>}
          </h1>
          {loading && !items.length ? (
            <div
              data-ui="based-on-you-loading"
              className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6"
            >
              {Array.from({ length: 12 }, (_, index) => (
                <Skeleton key={index} className="aspect-[2/3] rounded-xl" />
              ))}
            </div>
          ) : (
            <div
              data-nav-group
              className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6"
            >
              {items.map((item, index) => (
                <div
                  key={item.Id}
                  {...(index === 0 ? { 'data-nav-start': '' } : {})}
                >
                  <ItemMenu item={item}>
                    <PosterCard
                      href={href(itemPath(item))}
                      image={(width) =>
                        posterUrl(client, item, { maxWidth: width })
                      }
                      animated={animatedPosterOf(item)}
                      title={item.Name ?? ''}
                      subtitle={itemSubtitle(item)}
                      itemType={item.Type}
                      watched={item.UserData?.Played}
                      favourite={item.UserData?.IsFavorite}
                    />
                  </ItemMenu>
                </div>
              ))}
            </div>
          )}
          {canLoadMore && (
            <div ref={sentinel} data-ui="based-on-you-more" className="h-8" />
          )}
          {genre && pages.isFetchingNextPage && (
            <p className="text-[--muted]">
              <Trans>Loading more…</Trans>
            </p>
          )}
          {!loading && !failed && !items.length && !canLoadMore && (
            <p className="text-[--muted]">
              <Trans>Nothing here.</Trans>
            </p>
          )}
          {failed && (
            <p className="text-[--muted]">
              <Trans>Could not load these titles.</Trans>
            </p>
          )}
          {loadMoreFailed && (
            <p className="text-[--muted]">
              <Trans>Could not load more titles.</Trans>
            </p>
          )}
        </div>
      </PageBody>
    </div>
  );
}
