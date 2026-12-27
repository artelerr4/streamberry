import { Router, type Router as RouterType } from 'express';
import { getTraktComments, createLogger } from '@aiostreams/core';

const logger = createLogger('jellyfin');
const router: RouterType = Router();

const first = (v: unknown): string | undefined => {
  const value = Array.isArray(v) ? v[0] : v;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

const int = (v: unknown): number | undefined => {
  const value = first(v);
  if (value === undefined || !/^\d{1,6}$/.test(value)) return undefined;
  return Number(value);
};

/**
 * GET /thiatro/comments?type=movie|show&imdbId=&tmdbId=&season=&episode=&page=&limit=
 * Trakt comments for Thiatro's item pages. Signed-in only (jellyfinContext), and
 * the Trakt client ID stays on the server.
 */
router.get('/thiatro/comments', async (req, res) => {
  const type = first(req.query.type)?.toLowerCase();
  if (type !== 'movie' && type !== 'show' && type !== 'series') {
    res.status(400).json({ Message: 'type must be movie or show' });
    return;
  }
  const imdbId = first(req.query.imdbId);
  const tmdbId = first(req.query.tmdbId);
  if (
    (imdbId && !/^(tt)?\d{5,12}$/.test(imdbId)) ||
    (tmdbId && !/^\d{1,12}$/.test(tmdbId))
  ) {
    res.status(400).json({ Message: 'Invalid id' });
    return;
  }
  try {
    const page = await getTraktComments({
      mediaType: type === 'movie' ? 'movie' : 'show',
      imdbId,
      tmdbId,
      season: int(req.query.season),
      episode: int(req.query.episode),
      page: int(req.query.page),
      limit: int(req.query.limit),
    });
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.json(page);
  } catch (error) {
    logger.warn('Trakt comments failed: ' + String(error));
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json({
      items: [],
      page: int(req.query.page) ?? 1,
      pageCount: 0,
      totalCount: 0,
    });
  }
});

export default router;
