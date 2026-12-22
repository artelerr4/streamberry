import React from 'react';
import { BiChevronLeft, BiChevronRight } from 'react-icons/bi';
import { Button } from '@aiostreams/ui/button';
import { Modal } from '@aiostreams/ui/modal';
import { formatLocale } from '@/lib/i18n';
import { useSession } from '@/lib/jellyfin/session';
import {
  useEpisodes,
  useSeasons,
  openingSeason,
} from '@/lib/jellyfin/queries';
import { tab } from '@/lib/input';
import { PillRow } from '@/components/pill-row';
import { PillTabs } from '@/components/pill-tabs';
import { MediaRow } from './media-row';
import type { BaseItemDto } from '@/lib/jellyfin/types';

export interface TraktComment {
  id: number;
  author: string;
  username: string | null;
  text: string;
  spoiler: boolean;
  review: boolean;
  rating: number | null;
  likes: number;
  replies: number;
  createdAt: string | null;
}

interface CommentsPage {
  items: TraktComment[];
  page: number;
  pageCount: number;
  totalCount: number;
}

const PAGE_SIZE = 50;
const CARD_WIDTH = 'basis-[17rem] sm:basis-[19rem] lg:basis-[21rem]';

/**
 * Trakt comments are plain text but some users type Markdown. Drop the raw
 * Markdown punctuation so previews read cleanly.
 */
export function plainCommentText(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}>\s?/, '')
        .replace(/^\s{0,3}(?:-{3,}|_{3,}|\*{3,}|={3,})\s*$/, '')
        .replace(/^\s{0,3}#{1,6}\s+/, '')
    )
    .join('\n')
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[\s(\[{"'])\*([^\s*][^*\n]*?)\*(?=$|[\s)\]}"'.,!?:;])/g, '$1$2')
    .replace(/(^|[\s(\[{"'])_([^\s_][^_\n]*?)_(?=$|[\s)\]}"'.,!?:;])/g, '$1$2')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const pad = (n: number) => String(n).padStart(2, '0');
const episodeCode = (season: number, episode: number) =>
  'S' + pad(season) + 'E' + pad(episode);

function Likes({ n }: { n: number }) {
  return <>{n === 1 ? '1 like' : `${n} likes`}</>;
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(formatLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

/** Loads Trakt comments a page at a time from the Thiatro server, which holds the Trakt key. */
function useTraktComments(query: {
  type: 'movie' | 'show';
  imdbId?: string;
  tmdbId?: string;
  season?: number;
  episode?: number;
  enabled: boolean;
}) {
  const { client } = useSession();
  const { type, imdbId, tmdbId, season, episode, enabled } = query;
  const key = [
    type,
    imdbId ?? '',
    tmdbId ?? '',
    season ?? '',
    episode ?? '',
  ].join('|');
  const [state, setState] = React.useState({
    key: '',
    items: [] as TraktComment[],
    page: 0,
    pageCount: 0,
    totalCount: 0,
    loading: false,
    loadingMore: false,
    error: false,
  });
  const busy = React.useRef(false);
  const keyRef = React.useRef(key);
  keyRef.current = key;

  const load = React.useCallback(
    async (page: number, forKey: string) => {
      if (busy.current) return;
      busy.current = true;
      setState((s) =>
        page === 1
          ? { ...s, key: forKey, loading: true, error: false, items: [] }
          : { ...s, loadingMore: true }
      );
      try {
        const result = await client.get<CommentsPage>('/thiatro/comments', {
          type,
          imdbId,
          tmdbId,
          season,
          episode,
          page,
          limit: PAGE_SIZE,
        });
        setState((s) => {
          if (keyRef.current !== forKey) return s;
          const seen = new Set(page === 1 ? [] : s.items.map((c) => c.id));
          const fresh = (result.items ?? []).filter((c) => !seen.has(c.id));
          return {
            key: forKey,
            items: page === 1 ? fresh : [...s.items, ...fresh],
            page: result.page ?? page,
            pageCount: result.pageCount ?? 0,
            totalCount: result.totalCount ?? fresh.length,
            loading: false,
            loadingMore: false,
            error: false,
          };
        });
      } catch {
        setState((s) =>
          keyRef.current !== forKey
            ? s
            : {
                ...s,
                key: forKey,
                loading: false,
                loadingMore: false,
                error: page === 1,
              }
        );
      } finally {
        busy.current = false;
      }
    },
    [client, type, imdbId, tmdbId, season, episode]
  );

  React.useEffect(() => {
    if (!enabled) return;
    busy.current = false;
    void load(1, key);
  }, [enabled, key, load]);

  const current = state.key === key;
  const loadMore = React.useCallback(() => {
    if (!current || state.loading || state.loadingMore || busy.current) return;
    if (state.page >= state.pageCount) return;
    void load(state.page + 1, key);
  }, [current, state, load, key]);

  return {
    items: current ? state.items : [],
    loading: enabled && (!current || state.loading),
    loadingMore: current && state.loadingMore,
    error: current && state.error,
    totalCount: current ? state.totalCount : 0,
    hasMore: current && state.page < state.pageCount,
    loadMore,
    retry: () => {
      busy.current = false;
      void load(1, key);
    },
  };
}

const CommentCard = React.forwardRef<
  HTMLButtonElement,
  { comment: TraktComment; onOpen: () => void }
>(function CommentCard({ comment, onOpen }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      data-ui="comment-card"
      data-spoiler={comment.spoiler || undefined}
      onClick={onOpen}
      className="group flex h-[12.5rem] w-full flex-col rounded-2xl bg-gray-900/80 p-4 text-start ring-1 ring-white/10 transition hover:ring-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <p
        data-ui="comment-author"
        className="truncate text-sm font-semibold sm:text-base"
      >
        {comment.author}
      </p>
      {comment.spoiler ? (
        <p
          data-ui="comment-spoiler"
          className="mt-2 text-sm font-medium text-amber-500"
        >
          Spoiler — tap or press OK to read
        </p>
      ) : (
        <p
          data-ui="comment-text"
          dir="auto"
          className="mt-2 line-clamp-5 whitespace-pre-line text-sm text-[--muted]"
        >
          {plainCommentText(comment.text)}
        </p>
      )}
      <div
        data-ui="comment-meta"
        className="mt-auto flex items-center gap-3 pt-2 text-xs text-[--muted]"
      >
        {comment.rating != null && <span>{comment.rating}/10</span>}
        <span><Likes n={comment.likes} /></span>
        {comment.review && (
          <span
            data-ui="comment-review"
            className="rounded-full bg-white/10 px-2 py-0.5 text-[0.7rem] font-medium"
          >
            Review
          </span>
        )}
      </div>
    </button>
  );
});

function CommentReader({
  comments,
  index,
  episode,
  hasMore,
  loadingMore,
  onIndex,
  onLoadMore,
  onClose,
}: {
  comments: TraktComment[];
  index: number;
  episode: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onIndex: (index: number) => void;
  onLoadMore: () => void;
  onClose: () => void;
}) {
  const comment = comments[index];
  const [revealed, setRevealed] = React.useState<Set<number>>(new Set());
  const revealRef = React.useRef<HTMLButtonElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const hidden = !!comment?.spoiler && !revealed.has(comment.id);
  const canPrev = index > 0;
  const canNext = index < comments.length - 1 || hasMore;
  const rtl =
    typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

  // Next at the end asks for the next page; step onto it once it arrives.
  const pendingNext = React.useRef(false);
  const goNext = React.useCallback(() => {
    if (index < comments.length - 1) {
      onIndex(index + 1);
    } else if (hasMore) {
      pendingNext.current = true;
      onLoadMore();
    }
  }, [index, comments.length, hasMore, onIndex, onLoadMore]);
  const goPrev = React.useCallback(() => {
    if (index > 0) onIndex(index - 1);
  }, [index, onIndex]);
  React.useEffect(() => {
    if (pendingNext.current && index < comments.length - 1) {
      pendingNext.current = false;
      onIndex(index + 1);
    }
  }, [comments.length, index, onIndex]);

  React.useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
    if (hidden) revealRef.current?.focus({ preventScroll: true });
    else bodyRef.current?.focus({ preventScroll: true });
    // Only when the shown comment changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comment?.id]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const prevKey = rtl ? 'ArrowRight' : 'ArrowLeft';
    const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === prevKey) {
      e.preventDefault();
      e.stopPropagation();
      goPrev();
    } else if (e.key === nextKey) {
      e.preventDefault();
      e.stopPropagation();
      goNext();
    }
  };

  if (!comment) return null;
  const date = formatDate(comment.createdAt);
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      data-ui="dialog"
      data-name="comment"
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          Comments
          {episode && (
            <span className="text-sm font-normal text-[--muted]">
              {episode}
            </span>
          )}
        </span>
      }
      contentClass="max-w-2xl"
      onOpenAutoFocus={(e) => e.preventDefault()}
    >
      <div
        data-ui="comment-reader"
        onKeyDown={onKeyDown}
        className="flex min-h-0 flex-col gap-3"
      >
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span data-ui="comment-author" className="text-lg font-semibold">
            {comment.author}
          </span>
          {comment.username && (
            <span dir="ltr" className="text-sm text-[--muted]">
              @{comment.username}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[--muted]">
          {comment.review && (
            <span className="rounded-full bg-white/10 px-2 py-0.5 font-medium">
              Review
            </span>
          )}
          {comment.spoiler && (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-500">
              Spoiler
            </span>
          )}
          {comment.rating != null && <span>{comment.rating}/10</span>}
          <span><Likes n={comment.likes} /></span>
          {date && <span>{date}</span>}
        </div>
        <div
          ref={bodyRef}
          tabIndex={0}
          data-ui="comment-body"
          className="max-h-[55vh] min-h-[6rem] overflow-y-auto rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          {hidden ? (
            <div className="flex flex-col items-start gap-3 py-4">
              <p className="text-sm font-medium text-amber-500">
                This comment may contain spoilers.
              </p>
              <Button
                ref={revealRef}
                size="sm"
                intent="white"
                className="rounded-full"
                onClick={() => setRevealed((s) => new Set(s).add(comment.id))}
              >
                Reveal Spoiler
              </Button>
            </div>
          ) : (
            <p
              dir="auto"
              className="whitespace-pre-line text-[0.95rem] leading-relaxed"
            >
              {plainCommentText(comment.text)}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            size="sm"
            intent="gray-outline"
            className="rounded-full"
            disabled={!canPrev}
            leftIcon={<BiChevronLeft className="rtl:-scale-x-100" />}
            onClick={goPrev}
          >
            Previous
          </Button>
          <span className="text-xs text-[--muted]">
            {index + 1} / {comments.length}
            {loadingMore ? ' …' : ''}
          </span>
          <Button
            size="sm"
            intent="gray-outline"
            className="rounded-full"
            disabled={!canNext || (loadingMore && index >= comments.length - 1)}
            rightIcon={<BiChevronRight className="rtl:-scale-x-100" />}
            onClick={goNext}
          >
            Next
          </Button>
        </div>
      </div>
    </Modal>
  );
}

type Mode = 'show' | 'episode';

/** Trakt comments for a movie or show, with a Show / Episode switch for series. */
export function Comments({
  item,
  season,
}: {
  item: BaseItemDto;
  /** The season the series page is showing, for the episode picker default. */
  season?: BaseItemDto;
}) {
  const isSeries = item.Type === 'Series';
  const ids = (item.ProviderIds ?? {}) as Record<string, string | undefined>;
  const imdbId = ids.Imdb || undefined;
  const tmdbId = ids.Tmdb || undefined;
  const hasId = !!(imdbId || tmdbId);

  const [mode, setMode] = React.useState<Mode>('show');
  const episodeMode = isSeries && mode === 'episode';

  const seasons = useSeasons(item.Id!, episodeMode);
  const seasonList = React.useMemo(
    () => (seasons.data?.Items ?? []).filter((s) => s.IndexNumber != null),
    [seasons.data]
  );
  const [seasonId, setSeasonId] = React.useState<string>();
  React.useEffect(() => {
    if (!episodeMode || seasonId || !seasonList.length) return;
    const preferred =
      season && seasonList.find((s) => s.Id === season.Id)
        ? season.Id!
        : openingSeason(seasonList)?.Id;
    setSeasonId(preferred);
  }, [episodeMode, seasonId, seasonList, season]);
  const pickedSeason = seasonList.find((s) => s.Id === seasonId);

  const episodes = useEpisodes(item.Id!, episodeMode ? seasonId : undefined);
  const episodeList = React.useMemo(
    () => (episodes.data?.Items ?? []).filter((e) => e.IndexNumber != null),
    [episodes.data]
  );
  const [episodeId, setEpisodeId] = React.useState<string>();
  React.useEffect(() => {
    if (!episodeMode || !episodeList.length) return;
    if (episodeId && episodeList.some((e) => e.Id === episodeId)) return;
    const active = episodeList.find((e) => !e.UserData?.Played) ?? episodeList[0];
    setEpisodeId(active?.Id);
  }, [episodeMode, episodeId, episodeList]);
  const pickedEpisode = episodeList.find((e) => e.Id === episodeId);

  const seasonNumber =
    pickedSeason?.IndexNumber ?? pickedEpisode?.ParentIndexNumber ?? undefined;
  const episodeNumber = pickedEpisode?.IndexNumber ?? undefined;
  const target =
    episodeMode && seasonNumber != null && episodeNumber != null
      ? { season: seasonNumber, episode: episodeNumber }
      : undefined;
  const waitingForEpisode = episodeMode && !target;

  const comments = useTraktComments({
    type: item.Type === 'Movie' ? 'movie' : 'show',
    imdbId,
    tmdbId,
    season: target?.season,
    episode: target?.episode,
    enabled: hasId && (!episodeMode || !!target),
  });

  const [openIndex, setOpenIndex] = React.useState<number | null>(null);
  const cardRefs = React.useRef(new Map<number, HTMLButtonElement>());
  const returnIndex = React.useRef<number | null>(null);
  const close = React.useCallback(() => {
    returnIndex.current = openIndex;
    setOpenIndex(null);
  }, [openIndex]);
  React.useEffect(() => {
    if (openIndex !== null || returnIndex.current === null) return;
    const el = cardRefs.current.get(returnIndex.current);
    returnIndex.current = null;
    el?.focus({ preventScroll: true });
  }, [openIndex]);
  React.useEffect(() => setOpenIndex(null), [mode, episodeId, seasonId]);

  if (item.Type !== 'Movie' && !isSeries) return null;
  if (!hasId) return null;
  // Nothing to show for the title itself: leave the page as it was.
  if (
    !episodeMode &&
    !comments.loading &&
    !comments.error &&
    comments.items.length === 0
  )
    return null;

  const code = target ? episodeCode(target.season, target.episode) : null;

  const header = (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <h2
        data-ui="media-row-title"
        data-nav="skip"
        className="-m-1 min-w-0 truncate p-1 text-lg font-semibold sm:text-xl"
      >
        Comments
        {!comments.loading && comments.totalCount > 0 && (
          <span className="ms-2 text-sm font-normal text-[--muted]">
            {comments.totalCount}
          </span>
        )}
      </h2>
      {isSeries && (
        <PillTabs<Mode>
          name="comments-mode"
          options={[
            { value: 'show', label: 'Show' },
            { value: 'episode', label: 'Episode' },
          ]}
          value={mode}
          onChange={setMode}
        />
      )}
    </div>
  );

  const picker = episodeMode && (
    <div data-ui="comment-episode-picker" className="space-y-2">
      {seasonList.length > 1 && (
        <PillRow
          data-ui="comment-season-pills"
          selected={seasonList.findIndex((s) => s.Id === seasonId)}
        >
          {seasonList.map((s) => (
            <Button
              key={s.Id}
              data-ui="comment-season-pill"
              data-selected={s.Id === seasonId || undefined}
              size="sm"
              intent={s.Id === seasonId ? 'white' : 'gray-subtle'}
              className="rounded-full"
              {...tab(s.Id === seasonId, () => setSeasonId(s.Id!))}
              onClick={() => setSeasonId(s.Id!)}
            >
              {s.Name}
            </Button>
          ))}
        </PillRow>
      )}
      {episodeList.length > 0 && (
        <PillRow
          data-ui="comment-episode-pills"
          selected={episodeList.findIndex((e) => e.Id === episodeId)}
        >
          {/* Direct children, like the season pills: PillRow wraps each child in
              its own slide, so a wrapper here would put every pill in one slide
              and the row's -ms-2 would clip the first pill's left edge. */}
          {episodeList.map((e) => (
            <Button
              key={e.Id}
              data-ui="comment-episode-pill"
              data-selected={e.Id === episodeId || undefined}
              size="xs"
              intent={e.Id === episodeId ? 'white' : 'gray-subtle'}
              className="rounded-full"
              title={e.Name ?? undefined}
              {...tab(e.Id === episodeId, () => setEpisodeId(e.Id!))}
              onClick={() => setEpisodeId(e.Id!)}
            >
              {episodeCode(
                e.ParentIndexNumber ?? seasonNumber ?? 0,
                e.IndexNumber ?? 0
              )}
            </Button>
          ))}
        </PillRow>
      )}
    </div>
  );

  const episodeEmpty =
    episodeMode &&
    !waitingForEpisode &&
    !comments.loading &&
    !comments.error &&
    comments.items.length === 0;
  const noEpisodes =
    episodeMode &&
    waitingForEpisode &&
    !seasons.isLoading &&
    !episodes.isLoading &&
    !episodeList.length;

  return (
    <div data-ui="comments-section" className="space-y-3">
      {comments.error ? (
        <section data-nav-group className="space-y-3">
          {header}
          {picker}
          <p className="text-sm text-[--muted]">
            Could not load comments.{' '}
            <button type="button" className="underline" onClick={comments.retry}>
              Retry
            </button>
          </p>
        </section>
      ) : episodeEmpty || noEpisodes ? (
        <section data-nav-group className="space-y-3">
          {header}
          {picker}
          <p data-ui="comments-empty" className="text-sm text-[--muted]">
            {code ? `No comments for ${code} yet` : 'No comments yet'}
          </p>
        </section>
      ) : (
        <>
          {picker}
          <MediaRow
            id={'comments-' + mode + '-' + (code ?? '')}
            header={header}
            shape="wide"
            itemClass={CARD_WIDTH}
            loading={comments.loading || waitingForEpisode}
            loadingMore={comments.loadingMore}
            onEndReached={comments.loadMore}
          >
            {comments.items.map((comment, i) => (
              <CommentCard
                key={comment.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(i, el);
                  else cardRefs.current.delete(i);
                }}
                comment={comment}
                onOpen={() => setOpenIndex(i)}
              />
            ))}
          </MediaRow>
        </>
      )}
      {openIndex !== null && comments.items[openIndex] && (
        <CommentReader
          comments={comments.items}
          index={openIndex}
          episode={episodeMode ? code : null}
          hasMore={comments.hasMore}
          loadingMore={comments.loadingMore}
          onIndex={setOpenIndex}
          onLoadMore={comments.loadMore}
          onClose={close}
        />
      )}
    </div>
  );
}

export default Comments;
