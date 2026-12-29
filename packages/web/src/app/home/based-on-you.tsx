import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useSession } from '@/lib/jellyfin/session';
import { useRecommendations } from '@/lib/jellyfin/queries';
import { landscapeUrls } from '@/lib/artwork/urls';
import { navigate, to } from '@/lib/paths';
import { MediaRow } from '@/components/media/media-row';
import { WideCard } from '@/components/media/cards';
import { recommendationItems } from './based-on-you-data';

/** One collection-style Home entry for the profile's recommendations. */
export function BasedOnYouRow() {
  const { client } = useSession();
  const recommendations = useRecommendations();
  const rows = recommendations.data?.Rows ?? [];
  const items = recommendationItems(rows);
  const pending = recommendations.isLoading || !!recommendations.data?.Pending;
  if (!pending && !items.length) return null;
  const art = items[0];
  return (
    <MediaRow
      id={BASED_ON_YOU_ID}
      title={t`Based on You`}
      shape="wide"
      loading={pending && !items.length}
    >
      {art && (
        <WideCard
          onClick={() => navigate(to.basedOnYou())}
          image={(width) => landscapeUrls(client, art, { maxWidth: width })}
          title={t`Based on You`}
          subtitle={t`Recommendations`}
        />
      )}
    </MediaRow>
  );
}

const BASED_ON_YOU_ID = 'based-on-you';

export function BasedOnYouTitle() {
  return <Trans>Based on You</Trans>;
}
