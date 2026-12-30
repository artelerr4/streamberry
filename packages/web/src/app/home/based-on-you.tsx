import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useSession } from '@/lib/jellyfin/session';
import { useRecommendations } from '@/lib/jellyfin/queries';
import { landscapeUrls } from '@/lib/artwork/urls';
import { navigate, to } from '@/lib/paths';
import { MediaRow } from '@/components/media/media-row';
import { WideCard } from '@/components/media/cards';
import {
  recommendationGenres,
  recommendationItems,
  recommendationTileArt,
} from './based-on-you-data';

const GENRE_TILES = 8;

/** Collection row of recommendation genres, matching the other Home collection rows. */
export function BasedOnYouRow() {
  const { client } = useSession();
  const recommendations = useRecommendations();
  const rows = recommendations.data?.Rows ?? [];
  const items = recommendationItems(rows);
  const pending = recommendations.isLoading || !!recommendations.data?.Pending;
  if (!pending && !items.length) return null;
  const serverGenres = recommendations.data?.Genres;
  const genres = (
    serverGenres?.length && !recommendations.data?.GenresPending
      ? serverGenres.map((entry) => entry.Name)
      : recommendationGenres(items)
  ).slice(0, GENRE_TILES);
  const art = recommendationTileArt(items, genres);
  return (
    <MediaRow
      id={BASED_ON_YOU_ID}
      title={t`Based on You`}
      shape="wide"
      loading={pending && !items.length}
    >
      {art.all && (
        <WideCard
          unavailable
          onClick={() => navigate(to.basedOnYou())}
          image={(width) =>
            landscapeUrls(client, art.all!, { maxWidth: width })
          }
          title={t`All`}
        />
      )}
      {genres.map((genre) => {
        const item = art.genres[genre];
        if (!item) return null;
        return (
          <WideCard
            key={genre}
            unavailable
            onClick={() => navigate(to.basedOnYou({ genre }))}
            image={(width) => landscapeUrls(client, item, { maxWidth: width })}
            title={genre}
          />
        );
      })}
    </MediaRow>
  );
}

const BASED_ON_YOU_ID = 'based-on-you';

export function BasedOnYouTitle() {
  return <Trans>Based on You</Trans>;
}
