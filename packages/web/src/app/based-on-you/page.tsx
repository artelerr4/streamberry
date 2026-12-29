import { ph, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useSession } from '@/lib/jellyfin/session';
import { useRecommendations } from '@/lib/jellyfin/queries';
import { posterUrl, animatedPosterOf } from '@/lib/artwork/urls';
import { href, itemPath } from '@/lib/paths';
import { itemSubtitle } from '@/lib/format';
import { PosterCard } from '@/components/media/cards';
import { ItemMenu } from '@/components/media/item-menu';
import { FilterChip } from '@/components/filter-bar';
import { PillTabs } from '@/components/pill-tabs';
import { PageBody } from '@/components/shell/page';
import { useSearchParam } from '@/hooks/use-search-param';
import {
  filterRecommendationItems,
  groupItems,
  recommendationGenres,
} from '@/app/home/based-on-you-data';

const ALL = '\u0000all';

export function BasedOnYouPage() {
  const { client } = useSession();
  const recommendations = useRecommendations();
  const rows = recommendations.data?.Rows ?? [];
  const [group, setGroup] = useSearchParam('group');
  const [genre, setGenre] = useSearchParam('genre');
  const grouped = groupItems(rows, group);
  const genres = recommendationGenres(grouped);
  const items = filterRecommendationItems(grouped, genre);
  const groups = [
    { value: '', label: t`All` },
    ...rows.map((row) => ({
      value: row.Id,
      label:
        row.Kind === 'because' && row.SeedTitle
          ? t`Because you watched ${ph({ SeedTitle: row.SeedTitle })}`
          : t`Recommended for you`,
    })),
  ];

  return (
    <PageBody>
      <div className="space-y-4 px-4 pb-16 pt-6 lg:ps-[var(--page-start,0px)] lg:pe-10">
        <h1 className="text-2xl font-semibold">
          <Trans>Based on You</Trans>
        </h1>
        <div
          data-ui="based-on-you-filters"
          data-nav-group
          className="flex flex-wrap items-center gap-2"
        >
          <PillTabs
            pick="press"
            name="group"
            options={groups}
            value={group ?? ''}
            onChange={(next) => setGroup(next || undefined)}
          />
          {genres.length > 0 && (
            <FilterChip
              name="genre"
              label={t`Genre`}
              sections={[
                {
                  options: [
                    { value: ALL, label: t`All` },
                    ...genres.map((name) => ({ value: name, label: name })),
                  ],
                },
              ]}
              value={genre ?? ALL}
              onChange={(next) => setGenre(next === ALL ? undefined : next)}
            />
          )}
        </div>
        <div
          data-nav-group
          className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6"
        >
          {items.map((item) => (
            <ItemMenu key={item.Id} item={item}>
              <PosterCard
                href={href(itemPath(item))}
                image={(width) => posterUrl(client, item, { maxWidth: width })}
                animated={animatedPosterOf(item)}
                title={item.Name ?? ''}
                subtitle={itemSubtitle(item)}
                itemType={item.Type}
                watched={item.UserData?.Played}
                favourite={item.UserData?.IsFavorite}
              />
            </ItemMenu>
          ))}
        </div>
        {!recommendations.isLoading &&
          !recommendations.data?.Pending &&
          !items.length && (
          <p className="text-[--muted]">
            <Trans>Nothing here.</Trans>
          </p>
        )}
      </div>
    </PageBody>
  );
}
