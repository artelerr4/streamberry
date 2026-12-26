import { Download, ExternalLink } from 'lucide-react';
import { openDownloadMenu } from '@/components/menu/download-menu';
import hero from '@/assets/app/hero-3device.webp';
import home from '@/assets/app/home-new.webp';
import details from '@/assets/app/details.webp';
import mobile from '@/assets/app/mobile.webp';
import livetv from '@/assets/app/livetv.webp';
import castComments from '@/assets/app/cast-comments.webp';

const HERO = {
  src: hero,
  alt: 'Thiatro on three devices: the home screen on a TV, the 1899 details page on a desktop window, and the 1899 mobile page on an Android phone',
};

type Shot = {
  src: string;
  title: string;
  detail: string;
  portrait?: boolean;
  bullets?: string[];
};

const TOP: Shot[] = [
  {
    src: home,
    title: 'Home & Continue Watching',
    detail:
      'A cinematic hero banner with a floating glass menu bar. Continue Watching keeps every title with its progress and time left, and Live TV sits one row below.',
  },
  {
    src: details,
    title: 'Rich Show & Movie Details',
    detail:
      'Every title opens over its full backdrop with the poster, quality badges, ratings from six sources, an instant Resume button and Seasons & Episodes below.',
  },
];

const MOBILE: Shot = {
  src: mobile,
  title: 'Mobile Experience',
  detail:
    'The same rich details on your phone: a full-bleed backdrop, all six rating sources, genre pills and a wide Resume button made for one-handed use.',
  portrait: true,
  bullets: [
    'Full-bleed backdrop behind the title',
    'All six rating sources and genre pills',
    'Trailer, Watched, Favorite and More actions under Resume',
  ],
};

const BOTTOM: Shot[] = [
  {
    src: livetv,
    title: 'Live TV & EPG Guide',
    detail:
      'An interactive multi-channel program guide with a red live playhead, channel search, Favorites, Recent and group filters, and a live preview of the selected channel.',
  },
  {
    src: castComments,
    title: 'Cast & Trakt Comments',
    detail:
      'Episode cards with TMDB ratings and air dates, a row of circular cast portraits with roles, and built-in Trakt comments for the show or a single episode.',
  },
];

function ShotFigure({ shot }: { shot: Shot }) {
  return (
    <figure className="space-y-2">
      <a href={shot.src} target="_blank" rel="noopener noreferrer">
        <img
          src={shot.src}
          alt={shot.title}
          loading="lazy"
          decoding="async"
          className="w-full rounded-lg border border-[--border]"
        />
      </a>
      <figcaption className="text-xs text-[--muted]">
        <span className="block text-sm font-medium text-[--foreground]">
          {shot.title}
        </span>
        {shot.detail}
      </figcaption>
    </figure>
  );
}

export function AppPreview() {
  return (
    <div className="space-y-4">
      <a href={HERO.src} target="_blank" rel="noopener noreferrer">
        <img
          src={HERO.src}
          alt={HERO.alt}
          decoding="async"
          className="mx-auto w-full max-w-3xl"
        />
      </a>
      <div className="grid gap-4 sm:grid-cols-2">
        {TOP.map((shot) => (
          <ShotFigure key={shot.title} shot={shot} />
        ))}
      </div>
      <figure className="grid items-center gap-4 sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)]">
        <a
          href={MOBILE.src}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-auto block w-[60%] max-w-[220px] sm:w-full"
        >
          <img
            src={MOBILE.src}
            alt={MOBILE.title}
            loading="lazy"
            decoding="async"
            className="w-full rounded-[22px] border-[5px] border-[#1d1d1f]"
          />
        </a>
        <figcaption className="text-xs text-[--muted]">
          <span className="block text-sm font-medium text-[--foreground]">
            {MOBILE.title}
          </span>
          {MOBILE.detail}
          <ul className="mt-2 list-disc space-y-0.5 pl-4">
            {MOBILE.bullets?.map((b) => <li key={b}>{b}</li>)}
          </ul>
        </figcaption>
      </figure>
      <div className="grid gap-4 sm:grid-cols-2">
        {BOTTOM.map((shot) => (
          <ShotFigure key={shot.title} shot={shot} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <button
          type="button"
          onClick={() => openDownloadMenu()}
          className="inline-flex items-center gap-1 text-xs text-[--brand] hover:underline"
        >
          Download
          <Download className="h-3 w-3" />
        </button>
        <a
          href="https://github.com/artelerr4/streamberry"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-[--brand] hover:underline"
        >
          Thiatro Plugins
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
}
