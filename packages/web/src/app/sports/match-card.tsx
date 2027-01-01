import React from 'react';
import { Trans } from '@lingui/react/macro';
import {
  hideScoreText,
  type SportKindId,
} from '@aiostreams/core/src/jellyfin/sports';
import {
  isTeamSport,
  parseMatchup,
} from '@aiostreams/core/src/jellyfin/sports-match';
import { useSession } from '@/lib/jellyfin/session';
import { clockTime, hourCycle } from '@/lib/format';

export interface SportsMatchupView {
  key: string;
  sport: SportKindId;
  home?: string;
  away?: string;
  homeBadge?: string;
  awayBadge?: string;
  league?: string;
  leagueBadge?: string;
}

const HEADER: Record<SportKindId, { label: string; color: string }> = {
  football: { label: 'SOCCER', color: '#1f8a4c' },
  'american-football': { label: 'AMERICAN FOOTBALL', color: '#c4843a' },
  basketball: { label: 'BASKETBALL', color: '#e07a2f' },
  baseball: { label: 'BASEBALL', color: '#e08a7a' },
  hockey: { label: 'HOCKEY', color: '#4d8fbf' },
  tennis: { label: 'TENNIS', color: '#c6d15a' },
  golf: { label: 'GOLF', color: '#3f9a62' },
  cricket: { label: 'CRICKET', color: '#d4b15a' },
  rugby: { label: 'RUGBY', color: '#3d7a4a' },
  f1: { label: 'FORMULA 1', color: '#d64545' },
  motorsport: { label: 'MOTORSPORT', color: '#d64545' },
  mma: { label: 'MMA', color: '#c45050' },
  boxing: { label: 'BOXING', color: '#b85a4a' },
  other: { label: 'SPORT', color: '#5c6b82' },
};

function SportIcon({ sport }: { sport: SportKindId }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    'aria-hidden': true,
  } as const;
  if (sport === 'basketball')
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16" />
      </svg>
    );
  if (sport === 'baseball')
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M8 6c2 3 2 9 0 12M16 6c-2 3-2 9 0 12" />
      </svg>
    );
  if (sport === 'american-football')
    return (
      <svg {...common}>
        <ellipse cx="12" cy="12" rx="8" ry="5" transform="rotate(-30 12 12)" />
        <path d="M9 12h6M12 10v4" />
      </svg>
    );
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4v16M4 12h16M7 7l10 10M17 7 7 17" />
    </svg>
  );
}

function Badge({ src, name }: { src?: string; name: string }) {
  const { client } = useSession();
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const href = src
    ? client.url('/LiveTv/SportsBadge', { Url: src })
    : undefined;
  React.useEffect(() => {
    setFailed(false);
    setAttempt(0);
  }, [href]);
  const retry = React.useRef<number>(0);
  React.useEffect(() => () => window.clearTimeout(retry.current), []);
  return (
    <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white">
      {href && !failed ? (
        <img
          key={attempt}
          src={href}
          alt=""
          className="size-9 object-contain"
          onError={() => {
            if (attempt === 0) {
              window.clearTimeout(retry.current);
              retry.current = window.setTimeout(() => setAttempt(1), 1500);
              return;
            }
            setFailed(true);
          }}
        />
      ) : (
        <span className="px-1 text-center text-[10px] font-semibold leading-tight text-slate-700">
          {name.slice(0, 3).toUpperCase()}
        </span>
      )}
    </span>
  );
}

function startLabel(start: number): string {
  const at = new Date(start);
  // No timeZone option: the device or browser zone, with its short name.
  const zone =
    new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value ?? '';
  const time = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    ...hourCycle(),
  })
    .format(at)
    .replace(' AM', ' a.m.')
    .replace(' PM', ' p.m.');
  return zone ? `${time} ${zone}` : clockTime(at);
}

export function SportsMatchCard({
  title,
  start,
  live,
  sport,
  matchup,
  followed,
  hideScores,
  onPlay,
}: {
  title: string;
  start: number;
  live: boolean;
  sport: SportKindId;
  matchup?: SportsMatchupView;
  followed: boolean;
  hideScores?: boolean;
  onPlay(): void;
}) {
  const parsed = parseMatchup(title);
  const team = isTeamSport(sport) && !!(matchup?.home || parsed);
  const header = HEADER[sport] ?? HEADER.other;
  const awayName = matchup?.away ?? parsed?.away ?? '';
  const homeName = matchup?.home ?? parsed?.home ?? '';
  const away = hideScores ? hideScoreText(awayName) : awayName;
  const home = hideScores ? hideScoreText(homeName) : homeName;
  return (
    <button
      type="button"
      data-ui="sports-event"
      data-followed={followed || undefined}
      onClick={onPlay}
      className="flex w-[20.5rem] flex-none flex-col overflow-hidden rounded-2xl bg-[#121a2b] text-start shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <span
        className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold tracking-wide text-white"
        style={{ background: header.color }}
      >
        <SportIcon sport={sport} />
        <span>{header.label}</span>
        {live ? (
          <span className="ms-auto rounded-full bg-black/25 px-2 py-0.5 text-[10px]">
            <Trans>LIVE</Trans>
          </span>
        ) : null}
      </span>
      {team ? (
        <span className="flex flex-col gap-2 px-3 py-3">
          <span className="flex items-center gap-3">
            <Badge src={matchup?.awayBadge} name={away} />
            <span className="min-w-0 flex-1 truncate text-end text-sm font-semibold text-white">
              {away}
            </span>
          </span>
          <span className="flex items-center gap-2 text-[10px] tracking-wide text-slate-400">
            <span className="h-px flex-1 bg-white/15" />
            vs
            <span className="h-px flex-1 bg-white/15" />
          </span>
          <span className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
              {home}
            </span>
            <Badge src={matchup?.homeBadge} name={home} />
          </span>
        </span>
      ) : (
        <span className="flex items-center gap-3 px-3 py-3">
          <Badge
            src={matchup?.leagueBadge ?? matchup?.homeBadge}
            name={matchup?.league ?? title}
          />
          <span className="min-w-0 text-sm font-semibold text-white">
            {title}
          </span>
        </span>
      )}
      <span className="px-3 pb-3 text-xs text-slate-300">
        {startLabel(start)}
        {followed ? (
          <>
            {' · '}
            <Trans>Following</Trans>
          </>
        ) : null}
      </span>
    </button>
  );
}
