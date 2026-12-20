import { Router, Request, Response, NextFunction } from 'express';
import {
  artsiteAvatarId,
  artsiteConfigured,
  artsiteSlug,
  fetchArtsiteAvatar,
  fetchArtsiteCatalog,
  fetchArtsiteCss,
} from '../../streamberry/artsite.js';
import type { RequestHandler } from 'express';

const router: Router = Router();

// The native apps load the bundled web app from their own origin
// (e.g. https://appassets.androidplatform.net) and fetch these cross-origin.
const artsiteCors: RequestHandler = (_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  next();
};
router.use(artsiteCors);

router.get(
  '/themes/catalog',
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(await fetchArtsiteCatalog());
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  '/themes/:slug.css',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const slug = String(req.params.slug ?? '');
      if (!artsiteSlug(slug)) {
        res.status(400).json({ error: 'Invalid theme slug' });
        return;
      }
      if (!artsiteConfigured()) {
        res.status(404).json({ error: 'Art gallery is not configured' });
        return;
      }
      const css = await fetchArtsiteCss(slug);
      if (css.status === 404) {
        res.status(404).json({ error: 'Theme not found' });
        return;
      }
      if (css.status < 200 || css.status >= 300) {
        res.status(502).json({ error: 'Theme stylesheet unavailable' });
        return;
      }
      res.setHeader('Content-Type', css.contentType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).send(css.body);
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  '/avatars/:id',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id ?? '');
      if (!artsiteAvatarId(id)) {
        res.status(400).json({ error: 'Invalid avatar id' });
        return;
      }
      if (!artsiteConfigured()) {
        res.status(404).json({ error: 'Art gallery is not configured' });
        return;
      }
      const image = await fetchArtsiteAvatar(id);
      if (image.status === 404) {
        res.status(404).json({ error: 'Avatar not found' });
        return;
      }
      if (image.status < 200 || image.status >= 300) {
        res.status(502).json({ error: 'Avatar unavailable' });
        return;
      }
      res.setHeader('Content-Type', image.contentType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).send(image.body);
    } catch (error) {
      next(error);
    }
  }
);

export default router;
