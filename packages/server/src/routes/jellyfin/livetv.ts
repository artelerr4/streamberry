import { Router, type Request } from 'express';
import {
  buildChannelItem,
  buildProgramItem,
  descriptorForWatchRow,
  getWatchStateProvider,
  guideDaysBack,
  listChannels,
  liveCatalogs,
  loadSportsGuide,
  peekSportsGuide,
  programmesFor,
  rememberSportsGuideWindow,
  sportsGuideNeedsRefresh,
  sportsGuideWindow,
  sportsMatchedChannels,
  sportsTimeZone,
  sportsTimezoneOffset,
  sportsTodayWindow,
  stripInternal,
  type JellyfinItem,
  type MetaPreview,
  type SportsGuideSnapshot,
  Cache,
  isKidsProfile,
} from '@aiostreams/core';
import { jf, param, qb, qi, qlist, qs } from './context.js';
import type { JellyfinRequestContext } from './context.js';
import {
  attachUserData,
  channelListItems,
  decodeForRequest,
  itemFromDescriptor,
} from './items.js';
import { kidsScanPage, send } from './library.js';
import {
  filterKidsItems,
  kidsBlocksItem,
  kidsLanguage,
  sessionHasUnlocks,
  stripKidsCurrentPrograms,
} from './kids.js';
import { rememberSportsGuideSession } from './sports-guide.js';
import { attachSportsPlayback } from './sports-play.js';

/*
 * Live TV over the user's live catalogs. Recordings, timers, tuners and
 * listing providers have no counterpart in an addon and stay empty (stubs.ts).
 */
const router: Router = Router({ mergeParams: true });

const DAY_MS = 86_400_000;

function sportsRequestOffset(req: Request): number | undefined {
  return sportsTimezoneOffset(qi(req, 'TimezoneOffset', Number.NaN));
}

function sportsRequestZone(req: Request): string | undefined {
  return sportsTimeZone(qs(req, 'TimeZone'));
}

/** Start today's Sports prepare without holding the request that noticed Live TV. */
function warmSportsGuide(
  req: Request,
  engine: Awaited<ReturnType<JellyfinRequestContext['engine']>>,
  scope: string,
  ctx: JellyfinRequestContext
): void {
  const timezoneOffset = sportsRequestOffset(req);
  const timeZone = sportsRequestZone(req);
  const { from, to } = sportsTodayWindow(Date.now(), timezoneOffset, timeZone);
  rememberSportsGuideSession(
    ctx.uuid,
    ctx.userData,
    scope,
    ctx.encryptedPassword,
    {
      variants: ctx.userData.activeVariants,
      timezoneOffset,
      timeZone,
      from,
      to,
    }
  );
  rememberSportsGuideWindow(scope, from, to);
  void loadSportsGuide(engine, scope, from, to).catch(() => undefined);
}
const GUIDE_DAYS = 7;
const MAX_LIMIT = 500;
/** Channels read for a request that names none, such as what is on now. */
const UNNAMED_CHANNELS = 100;
const MAX_FAVOURITES = 200;
/** Stay under cache.maxValueBytes when a kids guide is stored for paging. */
const KIDS_GUIDE_CHUNK_BYTES = 1_500_000;
const KIDS_GUIDE_TTL = 60;
const kidsGuideMeta = Cache.getInstance<
  string,
  { chunks: number; total: number; generation: string }
>('jellyfin-kids-guide-meta', 200, 'memory');
const kidsGuideChunks = Cache.getInstance<string, JellyfinItem[]>(
  'jellyfin-kids-guide',
  2_000,
  'memory'
);
const kidsGuideInflight = new Map<string, Promise<JellyfinItem[]>>();

async function readKidsGuide(
  cacheKey: string
): Promise<JellyfinItem[] | undefined> {
  const meta = await kidsGuideMeta.get(cacheKey).catch(() => undefined);
  if (!meta) return undefined;
  const cached: JellyfinItem[] = [];
  for (let i = 0; i < meta.chunks; i++) {
    const chunk = await kidsGuideChunks
      .get(`${cacheKey}|${meta.generation}|${i}`)
      .catch(() => undefined);
    if (!chunk) return undefined;
    cached.push(...chunk);
  }
  return cached;
}

async function writeKidsGuide(
  cacheKey: string,
  items: JellyfinItem[]
): Promise<void> {
  const generation = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const chunks = kidsGuideChunksOf(items);
  await Promise.all(
    chunks.map((chunk, i) =>
      kidsGuideChunks
        .set(`${cacheKey}|${generation}|${i}`, chunk, KIDS_GUIDE_TTL)
        .catch(() => undefined)
    )
  );
  await kidsGuideMeta
    .set(
      cacheKey,
      { chunks: chunks.length, total: items.length, generation },
      KIDS_GUIDE_TTL
    )
    .catch(() => undefined);
}

function kidsGuideChunksOf(items: JellyfinItem[]): JellyfinItem[][] {
  const chunks: JellyfinItem[][] = [];
  let current: JellyfinItem[] = [];
  let bytes = 2;
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (current.length && bytes + size > KIDS_GUIDE_CHUNK_BYTES) {
      chunks.push(current);
      current = [];
      bytes = 2;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

const keyOf = (c: { type: string; id: string }) => `${c.type}|${c.id}`;

/** A query field, or the same field of a POST body as Jellyfin's clients send it. */
function field(req: Request, name: string): string | undefined {
  const body = req.body as Record<string, unknown> | undefined;
  const raw = body?.[name] ?? body?.[name[0].toLowerCase() + name.slice(1)];
  if (Array.isArray(raw)) return raw.join(',');
  if (raw != null && raw !== '') return String(raw);
  return qs(req, name);
}

function list(req: Request, name: string): string[] {
  const value = field(req, name);
  return value ? value.split(/[,|]/).filter(Boolean) : qlist(req, name);
}

function flag(req: Request, name: string): boolean | undefined {
  const value = field(req, name)?.toLowerCase();
  return value === 'true' ? true : value === 'false' ? false : qb(req, name);
}

function time(req: Request, name: string): number | undefined {
  // A query `+` in an offset arrives as a space, which Date.parse rejects.
  const raw = (field(req, name) ?? '').replace(/ (\d{2}:\d{2})$/, '+$1');
  const at = Date.parse(raw);
  return Number.isFinite(at) ? at : undefined;
}

/** A group: a genre named outright, or by a genre item's id. */
async function groupOf(
  req: Request,
  ctx: JellyfinRequestContext
): Promise<string | undefined> {
  const named = list(req, 'Genres')[0];
  if (named) return named;
  const id = list(req, 'GenreIds')[0];
  const d = id ? await decodeForRequest(ctx, id) : null;
  return d?.kind === 'descriptor' && d.descriptor.k === 'genre'
    ? d.descriptor.g
    : undefined;
}

async function favouriteChannels(
  ctx: JellyfinRequestContext
): Promise<JellyfinItem[]> {
  const rows = await getWatchStateProvider().listFavorites(ctx.watch, [
    'movie',
  ]);
  const built = await Promise.all(
    rows.slice(0, MAX_FAVOURITES).map((row) =>
      itemFromDescriptor(ctx, descriptorForWatchRow(row), {
        playstate: row,
      }).catch(() => null)
    )
  );
  return built.filter(
    (item): item is JellyfinItem =>
      item?.Type === 'TvChannel' &&
      !(item.aiostreams as { noMeta?: boolean } | undefined)?.noMeta
  );
}

const favouritesFirst = (items: JellyfinItem[]) =>
  [...items].sort(
    (a, b) =>
      Number(!!(b.UserData as { IsFavorite?: boolean })?.IsFavorite) -
      Number(!!(a.UserData as { IsFavorite?: boolean })?.IsFavorite)
  );

router.get(
  '/LiveTv/Info',
  jf(async (_req, res, ctx) => {
    const live = liveCatalogs(await ctx.engine()).length > 0;
    res.json({
      Services: live
        ? [
            {
              Name: 'Thiatro',
              Status: 'Ok',
              IsVisible: true,
              HasUpdateAvailable: false,
              Tuners: [],
            },
          ]
        : [],
      IsEnabled: live,
      EnabledUsers: live ? [ctx.userId] : [],
    });
  })
);

router.get(
  '/LiveTv/GuideInfo',
  jf(async (_req, res, ctx) => {
    const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    const back = guideDaysBack(await ctx.engine());
    res.json({
      StartDate: new Date(today - back * DAY_MS).toISOString(),
      EndDate: new Date(today + GUIDE_DAYS * DAY_MS).toISOString(),
    });
  })
);

router.get(
  '/LiveTv/Channels',
  jf(async (req, res, ctx) => {
    const startIndex = Math.max(0, qi(req, 'StartIndex', 0));
    const limit = Math.min(Math.max(1, qi(req, 'Limit', 100)), MAX_LIMIT);
    if (qb(req, 'IsFavorite') === true) {
      const items = await favouriteChannels(ctx);
      const visible = isKidsProfile(ctx.profile)
        ? await filterKidsItems(ctx, items, kidsLanguage(req, ctx))
        : items;
      await send(
        req,
        res,
        visible.slice(startIndex, startIndex + limit),
        visible.length,
        startIndex
      );
      return;
    }
    if (isKidsProfile(ctx.profile)) {
      const engine = await ctx.engine();
      const scope = ctx.scope();
      if (startIndex === 0) warmSportsGuide(req, engine, scope, ctx);
      const genre = await groupOf(req, ctx);
      const visible = await kidsScanPage(
        req,
        ctx,
        startIndex,
        limit,
        async (scanned, ask) => {
          const page = await listChannels(engine, scope, {
            startIndex: scanned,
            limit: ask,
            genre,
          });
          return {
            items: await channelListItems(
              ctx,
              page.channels,
              qb(req, 'AddCurrentProgram') !== false
            ),
            total: page.total,
            raw: page.channels.length,
          };
        }
      );
      const items = await stripKidsCurrentPrograms(
        ctx,
        visible.items,
        kidsLanguage(req, ctx)
      );
      await send(
        req,
        res,
        qb(req, 'EnableFavoriteSorting') ? favouritesFirst(items) : items,
        visible.total,
        startIndex
      );
      return;
    }
    const engine = await ctx.engine();
    const scope = ctx.scope();
    // Prepare today's Sports list while the lineup is read, so opening Sports
    // later serves the saved day instead of walking the guide.
    if (startIndex === 0) warmSportsGuide(req, engine, scope, ctx);
    const { channels, total } = await listChannels(engine, scope, {
      startIndex,
      limit,
      genre: await groupOf(req, ctx),
    });
    const items = await stripKidsCurrentPrograms(
      ctx,
      await channelListItems(
        ctx,
        channels,
        qb(req, 'AddCurrentProgram') !== false
      ),
      kidsLanguage(req, ctx)
    );
    await send(
      req,
      res,
      qb(req, 'EnableFavoriteSorting') ? favouritesFirst(items) : items,
      total,
      startIndex
    );
  })
);

router.get(
  '/LiveTv/Channels/:channelId',
  jf(async (req, res, ctx) => {
    const d = await decodeForRequest(ctx, param(req, 'channelId'));
    const item =
      d?.kind === 'descriptor'
        ? await itemFromDescriptor(ctx, d.descriptor).catch(() => null)
        : null;
    if (item?.Type !== 'TvChannel') {
      res.status(404).json({ Message: 'Channel not found' });
      return;
    }
    if (await kidsBlocksItem(ctx, item, kidsLanguage(req, ctx))) {
      res.status(403).json({ Message: 'Kids blocked' });
      return;
    }
    const [visible] = await stripKidsCurrentPrograms(
      ctx,
      [item],
      kidsLanguage(req, ctx)
    );
    res.json(stripInternal(visible ?? item));
  })
);

const FLAGS = ['IsMovie', 'IsSeries', 'IsNews', 'IsKids', 'IsSports'];

async function programmeItems(
  req: Request,
  ctx: JellyfinRequestContext,
  recommended: boolean
): Promise<{ items: JellyfinItem[]; total: number; startIndex: number }> {
  const now = Date.now();
  const airing = recommended
    ? (flag(req, 'IsAiring') ?? true)
    : flag(req, 'IsAiring');
  const aired = flag(req, 'HasAired');
  const minStart = time(req, 'MinStartDate');
  const maxStart = time(req, 'MaxStartDate');
  const minEnd = time(req, 'MinEndDate');
  const maxEnd = time(req, 'MaxEndDate');
  const from = airing ? now : (minEnd ?? minStart ?? now);
  const to = airing ? now + 1 : (maxStart ?? maxEnd ?? from + DAY_MS);

  const engine = await ctx.engine();
  const named = list(req, 'ChannelIds');
  const startIndex = Math.max(0, Number(field(req, 'StartIndex')) || 0);
  const requestedLimit = Number(field(req, 'Limit')) || 0;
  const limit = Math.min(
    Math.max(1, requestedLimit || UNNAMED_CHANNELS),
    MAX_LIMIT * 4
  );
  const channels: { meta: MetaPreview; number?: string }[] = [];
  const kids = isKidsProfile(ctx.profile);
  const genre = named.length ? undefined : await groupOf(req, ctx);
  let channelCursor = 0;
  const readChannels = async (count: number) => {
    if (named.length) {
      if (channels.length) return;
      for (const id of named) {
        const d = await decodeForRequest(ctx, id);
        if (d?.kind === 'descriptor' && d.descriptor.k === 'movie')
          channels.push({
            meta: { id: d.descriptor.i, type: d.descriptor.t } as MetaPreview,
          });
      }
      return;
    }
    const listed = await listChannels(engine, ctx.scope(), {
      startIndex: channelCursor,
      limit: count,
      genre,
    });
    channels.push(...listed.channels);
    channelCursor += listed.channels.length;
  };
  await readChannels(UNNAMED_CHANNELS);
  const flags = FLAGS.filter((f) => flag(req, f) !== undefined);
  const genres = new Set(list(req, 'Genres').map((g) => g.toLowerCase()));
  const language = kidsLanguage(req, ctx);
  const sortBy = list(req, 'SortBy').map((s) => s.toLowerCase());
  const descending = list(req, 'SortOrder')[0]?.toLowerCase() === 'descending';
  const cacheable =
    kids &&
    !named.length &&
    !sessionHasUnlocks(ctx) &&
    Boolean(ctx.profile.kids);
  const cacheKey = [
    ctx.scope(),
    ctx.profile.id,
    ctx.profile.kidsCap ?? 'PG',
    ctx.profile.hideUnrated === false ? 'rated' : 'hide',
    (ctx.profile.kidsApprovals ?? []).join(','),
    language,
    recommended ? 'rec' : 'all',
    String(airing),
    String(aired),
    String(minStart ?? ''),
    String(maxStart ?? ''),
    String(minEnd ?? ''),
    String(maxEnd ?? ''),
    [...genres].sort().join(','),
    flags.map((name) => `${name}:${flag(req, name)}`).join(','),
    genre ?? '',
    sortBy.join(','),
    descending ? 'desc' : 'asc',
    `${Math.floor(from / 30_000)}:${Math.floor(to / 30_000)}`,
  ].join('|');
  const pageOf = (all: JellyfinItem[]) => {
    const pageLimit = requestedLimit
      ? limit
      : kids && !named.length
        ? Math.min(UNNAMED_CHANNELS, all.length || 1)
        : all.length || 1;
    return {
      items: all.slice(startIndex, startIndex + pageLimit),
      total: all.length,
      startIndex,
    };
  };
  let finishBuild: ((items: JellyfinItem[]) => void) | undefined;
  let failBuild: ((error: unknown) => void) | undefined;
  if (cacheable) {
    const cached = await readKidsGuide(cacheKey);
    if (cached) return pageOf(cached);
  }
  if (cacheable) {
    const pending = kidsGuideInflight.get(cacheKey);
    if (pending) return pageOf(await pending);
    const building = new Promise<JellyfinItem[]>((resolve, reject) => {
      finishBuild = resolve;
      failBuild = reject;
    });
    // A failed build rejects waiters; keep that rejection from going unhandled
    // when this request is the only one.
    building.catch(() => undefined);
    kidsGuideInflight.set(cacheKey, building);
  }
  let items: JellyfinItem[] = [];
  let builtThrough = 0;
  try {
    for (;;) {
      const guide = await programmesFor(
        engine,
        ctx.scope(),
        channels.slice(builtThrough).map((c) => c.meta),
        from,
        to
      );
      for (const { meta, number } of channels.slice(builtThrough)) {
        const found = guide.get(keyOf(meta));
        const channelMeta = { ...meta, ...found?.meta };
        const channel = buildChannelItem(ctx.build, channelMeta, { number });
        for (const p of found?.programmes ?? []) {
          if (minStart !== undefined && p.start < minStart) continue;
          if (maxStart !== undefined && p.start > maxStart) continue;
          if (minEnd !== undefined && p.end < minEnd) continue;
          if (maxEnd !== undefined && p.end > maxEnd) continue;
          if (
            airing !== undefined &&
            (p.start <= now && now < p.end) !== airing
          )
            continue;
          if (aired !== undefined && p.end <= now !== aired) continue;
          if (genres.size && !p.genres.some((g) => genres.has(g.toLowerCase())))
            continue;
          const item = buildProgramItem(ctx.build, channelMeta, p, channel);
          if (flags.some((f) => item[f] !== flag(req, f))) continue;
          items.push(item);
        }
      }
      builtThrough = channels.length;
      // Sort happens after the guide is read. Stopping once enough programmes
      // have passed the kids filter can drop a later channel that sorts onto
      // this page.
      if (!kids || named.length) break;
      const before = channels.length;
      await readChannels(UNNAMED_CHANNELS);
      if (channels.length === before) break;
    }
    items = await filterKidsItems(ctx, items, language);
    if (!sortBy.includes('sortname') && !sortBy.includes('name'))
      items.sort(
        (a, b) =>
          Date.parse(String(a.StartDate)) - Date.parse(String(b.StartDate))
      );
    else items.sort((a, b) => String(a.Name).localeCompare(String(b.Name)));
    if (descending) items = items.reverse();
    if (cacheable) await writeKidsGuide(cacheKey, items);
    finishBuild?.(items);
    return pageOf(items);
  } catch (error) {
    failBuild?.(error);
    throw error;
  } finally {
    if (cacheable) kidsGuideInflight.delete(cacheKey);
  }
}

async function sportsGuideItems(
  ctx: JellyfinRequestContext,
  snapshot: SportsGuideSnapshot
): Promise<{ channels: JellyfinItem[]; programmes: JellyfinItem[] }> {
  const matched = sportsMatchedChannels(snapshot);
  const channels = await attachUserData(
    ctx,
    matched.map(({ meta, number }) =>
      buildChannelItem(ctx.build, meta, { number })
    )
  );
  const byKey = new Map(
    matched.map((listed, i) => [
      `${listed.meta.type}|${listed.meta.id}`,
      channels[i],
    ])
  );
  const programmes: JellyfinItem[] = [];
  for (const entry of snapshot.programmes) {
    const channel = byKey.get(`${entry.channel.type}|${entry.channel.id}`);
    if (!channel) continue;
    programmes.push(
      buildProgramItem(ctx.build, entry.channelMeta, entry.programme, channel)
    );
  }
  return { channels, programmes };
}

router.get(
  '/LiveTv/SportsGuide',
  jf(async (req, res, ctx) => {
    const now = Date.now();
    const from = time(req, 'MinEndDate') ?? time(req, 'From') ?? now;
    const to = time(req, 'MaxStartDate') ?? time(req, 'To') ?? from + DAY_MS;
    const window = sportsGuideWindow(from, to);
    if (!window) {
      res.status(400).json({ Message: 'Sports guide window is too large' });
      return;
    }
    const engine = await ctx.engine();
    const scope = ctx.scope();
    rememberSportsGuideSession(
      ctx.uuid,
      ctx.userData,
      scope,
      ctx.encryptedPassword,
      {
        variants: ctx.userData.activeVariants,
        timezoneOffset: sportsRequestOffset(req),
        timeZone: sportsRequestZone(req),
        from: window.from,
        to: window.to,
      }
    );
    rememberSportsGuideWindow(scope, window.from, window.to);
    const cached = await peekSportsGuide(scope, window.from, window.to);
    if (cached && sportsGuideNeedsRefresh(cached))
      void loadSportsGuide(engine, scope, window.from, window.to, {
        refresh: true,
      });
    const snapshot =
      cached ?? (await loadSportsGuide(engine, scope, window.from, window.to));
    const { channels, programmes } = await sportsGuideItems(ctx, snapshot);
    await attachSportsPlayback(req, ctx, channels);
    const kept = await filterKidsItems(ctx, channels, kidsLanguage(req, ctx));
    const ids = new Set(kept.map((c) => c.Id));
    const visibleProgrammes = await filterKidsItems(
      ctx,
      programmes.filter((p) => ids.has(String(p.ChannelId ?? ''))),
      kidsLanguage(req, ctx)
    );
    res.json({
      Channels: kept.map(stripInternal),
      Programmes: visibleProgrammes.map(stripInternal),
      Partial: snapshot.partial,
      From: new Date(snapshot.from).toISOString(),
      To: new Date(snapshot.to).toISOString(),
      BuiltAt: new Date(snapshot.builtAt).toISOString(),
    });
  })
);

router.all(
  '/LiveTv/Programs',
  jf(async (req, res, ctx) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).end();
      return;
    }
    const { items, total, startIndex } = await programmeItems(req, ctx, false);
    await send(req, res, items, total, startIndex);
  })
);

router.get(
  '/LiveTv/Programs/Recommended',
  jf(async (req, res, ctx) => {
    const { items, total, startIndex } = await programmeItems(req, ctx, true);
    await send(req, res, items, total, startIndex);
  })
);

router.get(
  '/LiveTv/Programs/:programId',
  jf(async (req, res, ctx) => {
    const d = await decodeForRequest(ctx, param(req, 'programId'));
    const item =
      d?.kind === 'descriptor' && d.descriptor.k === 'program'
        ? await itemFromDescriptor(ctx, d.descriptor).catch(() => null)
        : null;
    if (!item) {
      res.status(404).json({ Message: 'Program not found' });
      return;
    }
    if (await kidsBlocksItem(ctx, item, kidsLanguage(req, ctx))) {
      res.status(403).json({ Message: 'Kids blocked' });
      return;
    }
    res.json(stripInternal(item));
  })
);

export default router;
