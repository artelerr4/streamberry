import { useMenu } from '@/context/menu';
import { useUserData } from '@/context/userData';

const TILES = [
  {
    page: 'suite' as const,
    title: 'Streamberry Suite',
    body: 'Connect metadata, posters, subtitles, NZBHydra2 and Prowlarr.',
  },
  {
    page: 'services' as const,
    title: 'Services',
    body: 'Debrid, TorBox and Usenet accounts. Cached streams stay the default.',
  },
  {
    page: 'addons' as const,
    title: 'Marketplace',
    body: 'Add the stream, subtitle and catalog addons you want in one list.',
  },
  {
    page: 'filters' as const,
    title: 'Filters',
    body: 'Uncached debrid results stay hidden unless you turn that filter off.',
  },
  {
    page: 'formatter' as const,
    title: 'Formatting',
    body: 'Name every result the way you want it to read in Stremio or the app.',
  },
  {
    page: 'stremio' as const,
    title: 'Install',
    body: 'Save this configuration and install Streamberry where you watch.',
  },
];

export function HomeBento() {
  const { setPage } = useMenu();
  const { userData } = useUserData();
  const cachedOnly = userData.excludeUncached ?? true;

  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#FF4D4D]">
            Streamberry
          </p>
          <h2 className="text-xl font-semibold tracking-tight text-white">
            Your stack, one place
          </h2>
        </div>
        <span
          className={
            cachedOnly
              ? 'rounded-full bg-[rgba(16,204,70,0.12)] px-2.5 py-1 text-[11px] font-medium text-[#34E065]'
              : 'rounded-full bg-[rgba(255,24,24,0.12)] px-2.5 py-1 text-[11px] font-medium text-[#FF4D4D]'
          }
        >
          {cachedOnly ? 'Cached only' : 'Uncached allowed'}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {TILES.map((tile) => (
          <button
            key={tile.page}
            type="button"
            onClick={() => setPage(tile.page)}
            className="sb-card p-4 text-left transition-colors hover:border-[rgba(255,24,24,0.28)] hover:bg-[#18181D]"
          >
            <p className="text-sm font-semibold text-white">{tile.title}</p>
            <p className="mt-1 text-xs leading-5 text-[--muted]">{tile.body}</p>
          </button>
        ))}
      </div>
    </section>
  );
}
