import { Router, Request, Response, NextFunction } from 'express';
import {
  streamberrySuite,
  type StreamberryServiceId,
} from '@aiostreams/core';
import { createResponse } from '../../utils/responses.js';
import artsiteApi from './streamberry-artsite.js';

const router: Router = Router();

const PROBE_PATHS: Record<StreamberryServiceId, string[]> = {
  aiometadata: ['/health', '/manifest.json', '/'],
  pictorium: ['/health', '/'],
  subsyncer: ['/health', '/manifest.json', '/'],
  nzbhydra: ['/', '/api'],
  prowlarr: ['/ping', '/health', '/'],
};

function cleanProbeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function probe(url: string, paths: string[]) {
  const started = Date.now();
  let lastError = 'No response';
  for (const path of paths) {
    const target = `${url.replace(/\/+$/, '')}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(target, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: 'application/json, text/html;q=0.8, */*;q=0.5' },
      });
      clearTimeout(timer);
      if (response.status < 500) {
        return {
          ok: true,
          status: response.status,
          latencyMs: Date.now() - started,
          path,
        };
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      clearTimeout(timer);
      lastError = error instanceof Error ? error.message : 'Request failed';
    }
  }
  return {
    ok: false,
    status: null,
    latencyMs: Date.now() - started,
    error: lastError,
  };
}

router.get('/', (_req: Request, res: Response) => {
  res.status(200).json(
    createResponse({
      success: true,
      data: streamberrySuite(),
    })
  );
});

router.post(
  '/verify',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const suite = streamberrySuite();
      const requested = Array.isArray(req.body?.ids)
        ? (req.body.ids as string[])
        : suite.services.map((service) => service.id);
      const supplied =
        req.body?.urls && typeof req.body.urls === 'object'
          ? (req.body.urls as Record<string, unknown>)
          : {};
      const results = [];
      for (const service of suite.services) {
        if (!requested.includes(service.id)) continue;
        const url = cleanProbeUrl(supplied[service.id]) || service.url;
        if (!url) {
          results.push({
            id: service.id,
            ok: false,
            error: 'No URL configured',
          });
          continue;
        }
        const result = await probe(url, PROBE_PATHS[service.id]);
        results.push({ id: service.id, url, ...result });
      }
      res.status(200).json(createResponse({ success: true, data: { results } }));
    } catch (error) {
      next(error);
    }
  }
);

router.use(artsiteApi);

export default router;
