import { Router, Request, Response, NextFunction } from 'express';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import {
  config as appConfig,
  createLogger,
  verifySession,
  sessionHasPermission,
  Permission,
} from '@aiostreams/core';
import { readCookie, SESSION_COOKIE } from '../middlewares/auth.js';
import { createResponse } from '../utils/responses.js';

const logger = createLogger('server');

export interface DownloadPlatform {
  id: string;
  group:
    'macos' | 'windows' | 'linux' | 'android' | 'android-tv' | 'samsung' | 'lg';
  label: string;
  file: string;
  pattern?: RegExp;
}

export const DOWNLOAD_PLATFORMS: DownloadPlatform[] = [
  {
    id: 'macos',
    group: 'macos',
    label: 'macOS · Apple Silicon',
    file: 'thiatro-macos-arm64.zip',
  },
  {
    id: 'windows',
    group: 'windows',
    label: 'Windows · x64',
    file: 'thiatro-windows-x64.zip',
  },
  {
    id: 'linux',
    group: 'linux',
    label: 'Linux · x64 .deb',
    file: 'thiatro-linux-x64.deb',
  },
  {
    id: 'android',
    group: 'android',
    label: 'Android · arm64 APK',
    file: 'thiatro-android-arm64-v8a.apk',
  },
  {
    id: 'android-tv',
    group: 'android-tv',
    label: 'Android TV & Fire TV · arm64 APK',
    file: 'thiatro-android-arm64-v8a.apk',
  },
  {
    id: 'android-tv-armeabi-v7a',
    group: 'android-tv',
    label: 'Android TV · 32-bit Onn / armeabi-v7a APK',
    file: 'thiatro-android-armeabi-v7a.apk',
  },
  {
    id: 'tizen-native',
    group: 'samsung',
    label: 'Samsung TV · Tizen Native',
    file: 'party.davetrd.thiatro-0.17.1.tpk',
    pattern: /\.tpk$/i,
  },
  {
    id: 'tizen-web',
    group: 'samsung',
    label: 'Samsung TV · Tizen Web',
    file: 'Thiatro.wgt',
  },
  {
    id: 'webos-native',
    group: 'lg',
    label: 'LG TV · webOS Native',
    file: 'party.davetrd.thiatro_0.17.1_arm.ipk',
    pattern: /_arm\.ipk$/i,
  },
  {
    id: 'webos-web',
    group: 'lg',
    label: 'LG TV · webOS Web',
    file: 'thiatro-webos-web.ipk',
  },
];

const PLATFORM_IDS = new Set(DOWNLOAD_PLATFORMS.map((p) => p.id));

function downloadsDir(): string {
  return process.env.THIATRO_DOWNLOADS_DIR || process.env.STREAMBERRY_DOWNLOADS_DIR || '/downloads';
}

function dataDir(): string {
  const uri = appConfig.bootstrap.databaseUri || 'sqlite://./data/db.sqlite';
  if (uri.startsWith('sqlite://')) {
    return path.dirname(path.resolve(uri.slice('sqlite://'.length)));
  }
  return path.resolve('./data');
}

interface LinkRecord {
  token: string;
  platform: string;
  createdAt: string;
  expiresAt: string | null;
  createdBy?: string;
}

interface Store {
  links: LinkRecord[];
  downloaderCodes: Record<string, string>;
}

function storePath(): string {
  return path.join(dataDir(), 'download-links.json');
}

async function readStore(): Promise<Store> {
  try {
    const raw = await fsp.readFile(storePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<Store>;
    return {
      links: Array.isArray(parsed.links) ? parsed.links : [],
      downloaderCodes:
        parsed.downloaderCodes && typeof parsed.downloaderCodes === 'object'
          ? parsed.downloaderCodes
          : {},
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'Could not read download links store'
      );
    }
    return { links: [], downloaderCodes: {} };
  }
}

let writeChain: Promise<unknown> = Promise.resolve();

async function updateStore(fn: (store: Store) => void): Promise<Store> {
  const run = writeChain.then(async () => {
    const store = await readStore();
    fn(store);
    await fsp.mkdir(path.dirname(storePath()), { recursive: true });
    const tmp = `${storePath()}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
    await fsp.rename(tmp, storePath());
    return store;
  });
  writeChain = run.catch(() => undefined);
  return run;
}

function isActive(link: LinkRecord, now = Date.now()): boolean {
  return !link.expiresAt || Date.parse(link.expiresAt) > now;
}

// Lowercase letters and digits without look-alikes (l, o, 0, 1).
const TOKEN_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function newToken(existing: Set<string>): string {
  for (;;) {
    let token = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      token += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
    }
    if (!existing.has(token)) return token;
  }
}

async function resolveFile(platform: DownloadPlatform): Promise<{
  path: string;
  filename: string;
  size: number;
  mtime: Date;
} | null> {
  const dir = downloadsDir();
  const candidates: string[] = [];
  try {
    const entries = await fsp.readdir(dir);
    if (entries.includes(platform.file)) candidates.push(platform.file);
    else if (platform.pattern) {
      candidates.push(
        ...entries.filter((e) => platform.pattern!.test(e)).sort()
      );
    }
  } catch {
    return null;
  }
  for (const name of candidates) {
    const full = path.join(dir, name);
    try {
      const stat = await fsp.stat(full);
      if (stat.isFile()) {
        return {
          path: full,
          filename: name,
          size: stat.size,
          mtime: stat.mtime,
        };
      }
    } catch {
      /* skip */
    }
  }
  return null;
}

function publicBase(req: Request): string {
  const configured = appConfig.bootstrap.baseUrl?.replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

function linkUrl(req: Request, token: string): string {
  return `${publicBase(req)}/d/${token}`;
}

const CONTENT_TYPES: Record<string, string> = {
  '.zip': 'application/zip',
  '.apk': 'application/vnd.android.package-archive',
  '.deb': 'application/vnd.debian.binary-package',
};

function streamFile(
  res: Response,
  file: { path: string; filename: string; size: number; mtime: Date },
  headOnly: boolean
): void {
  const ext = path.extname(file.filename).toLowerCase();
  res.status(200);
  res.setHeader(
    'Content-Type',
    CONTENT_TYPES[ext] || 'application/octet-stream'
  );
  res.setHeader('Content-Length', String(file.size));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${file.filename.replace(/["\\\r\n]/g, '_')}"`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Last-Modified', file.mtime.toUTCString());
  if (headOnly) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file.path);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500);
    res.end();
  });
  stream.pipe(res);
}

function notFound(res: Response, detail: string): void {
  res.status(404).json(createResponse({ success: false, detail }));
}

function sessionOf(req: Request) {
  if (!req.user) {
    const session = verifySession(readCookie(req, SESSION_COOKIE));
    if (session) req.user = session;
  }
  return req.user;
}

/** Requires a logged-in Thiatro session; always answers 401 (never redirects). */
function requireLogin(req: Request, res: Response, next: NextFunction): void {
  if (sessionOf(req)) {
    next();
    return;
  }
  res
    .status(401)
    .json(
      createResponse({ success: false, detail: 'Sign in to download the apps' })
    );
}

function isAdmin(req: Request): boolean {
  return Boolean(req.user && sessionHasPermission(req.user, Permission.Admin));
}

async function platformView(req: Request, store: Store) {
  const now = Date.now();
  return Promise.all(
    DOWNLOAD_PLATFORMS.map(async (p) => {
      const file = await resolveFile(p);
      return {
        id: p.id,
        group: p.group,
        label: p.label,
        filename: file?.filename ?? p.file,
        available: Boolean(file),
        sizeBytes: file?.size ?? null,
        updatedAt: file?.mtime.toISOString() ?? null,
        downloadUrl: `/downloads/${p.id}`,
        downloaderCode: store.downloaderCodes[p.id] ?? null,
        links: store.links
          .filter((l) => l.platform === p.id && isActive(l, now))
          .map((l) => ({
            token: l.token,
            url: linkUrl(req, l.token),
            createdAt: l.createdAt,
            expiresAt: l.expiresAt,
          })),
      };
    })
  );
}

export const downloadsApi: Router = Router();

downloadsApi.use(requireLogin);

downloadsApi.get('/', async (req, res, next) => {
  try {
    const store = await readStore();
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      createResponse({
        success: true,
        data: {
          platforms: await platformView(req, store),
          isAdmin: isAdmin(req),
        },
      })
    );
  } catch (error) {
    next(error);
  }
});

downloadsApi.post('/links', async (req, res, next) => {
  try {
    const { platform, expiresInHours } = req.body ?? {};
    if (typeof platform !== 'string' || !PLATFORM_IDS.has(platform)) {
      res
        .status(400)
        .json(createResponse({ success: false, detail: 'Unknown platform' }));
      return;
    }
    let hours: number | null = 168;
    if (expiresInHours === null) hours = null;
    else if (expiresInHours !== undefined) {
      const n = Number(expiresInHours);
      if (!Number.isFinite(n) || n <= 0 || n > 24 * 365) {
        res.status(400).json(
          createResponse({
            success: false,
            detail:
              'expiresInHours must be a positive number of hours, or null',
          })
        );
        return;
      }
      hours = n;
    }
    const now = Date.now();
    let record: LinkRecord | undefined;
    await updateStore((store) => {
      store.links = store.links.filter((l) => isActive(l, now));
      const token = newToken(new Set(store.links.map((l) => l.token)));
      record = {
        token,
        platform,
        createdAt: new Date(now).toISOString(),
        expiresAt:
          hours === null
            ? null
            : new Date(now + hours * 3600_000).toISOString(),
        createdBy: req.user?.username,
      };
      store.links.push(record);
    });
    res.status(201).json(
      createResponse({
        success: true,
        data: {
          token: record!.token,
          url: linkUrl(req, record!.token),
          platform,
          expiresAt: record!.expiresAt,
        },
      })
    );
  } catch (error) {
    next(error);
  }
});

downloadsApi.delete('/links/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token || '').toLowerCase();
    let removed = false;
    await updateStore((store) => {
      const before = store.links.length;
      store.links = store.links.filter((l) => l.token !== token);
      removed = store.links.length !== before;
    });
    if (!removed) {
      notFound(res, 'No such link');
      return;
    }
    res.json(createResponse({ success: true, data: { token, revoked: true } }));
  } catch (error) {
    next(error);
  }
});

downloadsApi.put('/downloader-code', async (req, res, next) => {
  try {
    if (!isAdmin(req)) {
      res.status(403).json(
        createResponse({
          success: false,
          detail: 'Only an admin can change the Downloader code',
        })
      );
      return;
    }
    const { platform, code } = req.body ?? {};
    if (typeof platform !== 'string' || !PLATFORM_IDS.has(platform)) {
      res
        .status(400)
        .json(createResponse({ success: false, detail: 'Unknown platform' }));
      return;
    }
    const value =
      code === null || code === undefined || code === ''
        ? null
        : String(code).trim();
    if (value !== null && !/^\d{3,10}$/.test(value)) {
      res.status(400).json(
        createResponse({
          success: false,
          detail: 'A Downloader code is a number of 3 to 10 digits',
        })
      );
      return;
    }
    await updateStore((store) => {
      if (value === null) delete store.downloaderCodes[platform];
      else store.downloaderCodes[platform] = value;
    });
    res.json(
      createResponse({ success: true, data: { platform, code: value } })
    );
  } catch (error) {
    next(error);
  }
});

/** GET/HEAD /downloads/:platform: session required. */
export const downloadsFileRouter: Router = Router();

downloadsFileRouter.all('/:platform', requireLogin, async (req, res, next) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    const platform = DOWNLOAD_PLATFORMS.find(
      (p) => p.id === req.params.platform
    );
    if (!platform) {
      notFound(res, 'Unknown platform');
      return;
    }
    const file = await resolveFile(platform);
    if (!file) {
      notFound(res, 'This download is not available yet');
      return;
    }
    streamFile(res, file, req.method === 'HEAD');
  } catch (error) {
    next(error);
  }
});

/** GET/HEAD /d/:token: public short auto-download link. */
export const shortDownloadRouter: Router = Router();

shortDownloadRouter.all('/:token', async (req, res, next) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    const token = String(req.params.token || '').toLowerCase();
    res.setHeader('Cache-Control', 'no-store');
    if (!/^[a-z0-9]{4,16}$/.test(token)) {
      notFound(res, 'This download link is not valid');
      return;
    }
    const store = await readStore();
    const link = store.links.find((l) => l.token === token);
    if (!link || !isActive(link)) {
      notFound(res, 'This download link has expired or was revoked');
      return;
    }
    const platform = DOWNLOAD_PLATFORMS.find((p) => p.id === link.platform);
    const file = platform ? await resolveFile(platform) : null;
    if (!file) {
      notFound(res, 'This download is not available yet');
      return;
    }
    streamFile(res, file, req.method === 'HEAD');
  } catch (error) {
    next(error);
  }
});
