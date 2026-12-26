import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Router, Request, Response, NextFunction } from 'express';

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,191}$/;

function downloadsDir(): string {
  return (
    process.env.THIATRO_DOWNLOADS_DIR ||
    process.env.STREAMBERRY_DOWNLOADS_DIR ||
    '/downloads'
  );
}

function notFound(res: Response, detail: string): void {
  res.status(404).json({ success: false, detail });
}

function feedRouter(folder: string): Router {
  const router = Router();
  router.all(
    '/:filename',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.status(405).end();
          return;
        }
        const name = String(req.params.filename ?? '');
        if (!SAFE_NAME.test(name) || name.includes('..')) {
          notFound(res, 'No such update file');
          return;
        }
        const root = path.resolve(downloadsDir(), folder);
        const file = path.resolve(root, name);
        if (!file.startsWith(root + path.sep)) {
          notFound(res, 'No such update file');
          return;
        }
        let stat: fs.Stats;
        try {
          stat = await fsp.stat(file);
        } catch {
          notFound(res, 'No desktop update feed is available yet');
          return;
        }
        if (!stat.isFile()) {
          notFound(res, 'No such update file');
          return;
        }
        res.status(200);
        res.setHeader('Cache-Control', 'public, max-age=60');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Last-Modified', stat.mtime.toUTCString());
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(file);
        stream.on('error', () => {
          if (!res.headersSent) res.status(500);
          res.end();
        });
        stream.pipe(res);
      } catch (error) {
        next(error);
      }
    }
  );
  return router;
}

export const desktopUpdateRouter = feedRouter('desktop');
export const desktopNightlyUpdateRouter = feedRouter('desktop-nightly');
