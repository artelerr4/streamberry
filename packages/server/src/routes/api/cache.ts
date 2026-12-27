import { Router, type Request, type Response } from 'express';
import {
  localCacheStats,
  pruneLocalCache,
  purgeLocalCache,
  warmLocalCache,
  createLogger,
  type WarmTarget,
} from '@aiostreams/core';
import { requireAdmin } from '../../middlewares/auth.js';
import { createResponse } from '../../utils/responses.js';

const router: Router = Router();
const logger = createLogger('server');

router.use(requireAdmin);

router.get('/stats', async (_req: Request, res: Response) => {
  const stats = await localCacheStats();
  res.json(createResponse({ success: true, data: stats }));
});

router.post('/warm', async (req: Request, res: Response) => {
  const raw = Array.isArray(req.body?.items) ? req.body.items : [];
  const items: WarmTarget[] = [];
  for (const entry of raw.slice(0, 100)) {
    if (!entry || typeof entry !== 'object') continue;
    const type = typeof entry.type === 'string' ? entry.type : '';
    const id = typeof entry.id === 'string' ? entry.id : '';
    if (!type || !id) continue;
    items.push({
      type,
      id,
      pin: Boolean(entry.pin),
      meta:
        entry.meta && typeof entry.meta === 'object' ? entry.meta : undefined,
    });
  }
  const result = await warmLocalCache(items);
  logger.info(result, 'local cache warm');
  res.json(createResponse({ success: true, data: result }));
});

router.post('/purge', async (req: Request, res: Response) => {
  const pruneOnly = Boolean(req.body?.prune);
  if (pruneOnly) {
    const result = await pruneLocalCache();
    res.json(createResponse({ success: true, data: result }));
    return;
  }
  await purgeLocalCache();
  res.json(createResponse({ success: true, data: { purged: true } }));
});

export default router;
