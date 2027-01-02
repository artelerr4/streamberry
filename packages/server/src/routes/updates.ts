import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';
import { Router, Request, Response, NextFunction } from 'express';
import { extractAuth } from '@aiostreams/core';
import { userForToken } from './jellyfin/context.js';
import { createResponse } from '../utils/responses.js';

const inflateRaw = promisify(zlib.inflateRaw);

// The Download Menu also uses the stable filename. Never fall back between feeds.
const STABLE_APK = 'thiatro-android-arm64-v8a.apk';
const NIGHTLY_APK = 'thiatro-android-nightly-arm64-v8a.apk';
const APK_ABI = 'arm64-v8a';
/** Plain file names only: letters, digits, dot, dash, underscore; no leading dot. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function downloadsDir(): string {
  return process.env.THIATRO_DOWNLOADS_DIR || process.env.STREAMBERRY_DOWNLOADS_DIR || '/downloads';
}

/** Reads one entry of a zip file (an APK) by name, or null when it is missing. */
async function readZipEntry(file: string, entry: string): Promise<Buffer | null> {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('Not a zip file');
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new Error('Zip64 archives are not supported');
    }
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    let p = 0;
    while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
      const method = cd.readUInt16LE(p + 10);
      const compressed = cd.readUInt32LE(p + 20);
      const uncompressed = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      if (name === entry) {
        const local = Buffer.alloc(30);
        await fh.read(local, 0, 30, localOffset);
        if (local.readUInt32LE(0) !== 0x04034b50) throw new Error('Bad zip entry');
        const dataStart =
          localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
        const data = Buffer.alloc(compressed);
        await fh.read(data, 0, compressed, dataStart);
        if (method === 0) return data;
        if (method === 8) {
          const out = await inflateRaw(data);
          if (out.length !== uncompressed) throw new Error('Bad zip entry size');
          return out;
        }
        throw new Error('Unsupported zip compression ' + method);
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  } finally {
    await fh.close();
  }
}

function readStrings(d: Buffer, off: number): { strings: string[]; end: number } {
  const size = d.readUInt32LE(off + 4);
  const count = d.readUInt32LE(off + 8);
  const flags = d.readUInt32LE(off + 16);
  const stringsStart = d.readUInt32LE(off + 20);
  const utf8 = (flags & 0x100) !== 0;
  const strings: string[] = [];
  for (let i = 0; i < count; i++) {
    let q = off + stringsStart + d.readUInt32LE(off + 28 + 4 * i);
    if (utf8) {
      let n = d[q++];
      if (n & 0x80) n = ((n & 0x7f) << 8) | d[q++];
      let m = d[q++];
      if (m & 0x80) m = ((m & 0x7f) << 8) | d[q++];
      strings.push(d.toString('utf8', q, q + m));
    } else {
      let n = d.readUInt16LE(q);
      q += 2;
      if (n & 0x8000) {
        n = ((n & 0x7fff) << 16) | d.readUInt16LE(q);
        q += 2;
      }
      strings.push(d.toString('utf16le', q, q + 2 * n));
    }
  }
  return { strings, end: off + size };
}

/** versionCode and versionName from a binary AndroidManifest.xml. */
export function parseManifestVersions(d: Buffer): {
  versionCode: number;
  versionName: string | null;
  packageName: string | null;
} {
  if (d.length < 8 || d.readUInt16LE(0) !== 0x0003) {
    throw new Error('Not a binary Android manifest');
  }
  let off = 8;
  let strings: string[] = [];
  let versionCode: number | null = null;
  let versionCodeMinor: number | null = null;
  let versionName: string | null = null;
  let packageName: string | null = null;
  while (off + 8 <= d.length) {
    const type = d.readUInt16LE(off);
    const size = d.readUInt32LE(off + 4);
    if (size < 8) throw new Error('Bad manifest chunk');
    if (type === 0x0001) {
      strings = readStrings(d, off).strings;
    } else if (type === 0x0102) {
      const name = strings[d.readUInt32LE(off + 20)];
      if (name === 'manifest') {
        const attrStart = d.readUInt16LE(off + 24);
        const attrSize = d.readUInt16LE(off + 26) || 20;
        const attrCount = d.readUInt16LE(off + 28);
        let a = off + 16 + attrStart;
        for (let i = 0; i < attrCount; i++, a += attrSize) {
          const attrName = strings[d.readUInt32LE(a + 4)];
          const raw = d.readInt32LE(a + 8);
          const dataType = d[a + 15];
          const data = d.readUInt32LE(a + 16);
          const text = () =>
            raw >= 0 ? strings[raw] : dataType === 0x03 ? strings[data] : String(data);
          if (attrName === 'versionCode') {
            versionCode = dataType === 0x03 ? Number(text()) : data >>> 0;
          } else if (attrName === 'versionCodeMajor') {
            versionCodeMinor = versionCodeMinor ?? 0;
            versionCodeMinor += (data >>> 0) * 0x100000000;
          } else if (attrName === 'versionName') {
            versionName = text();
          } else if (attrName === 'package') {
            packageName = text();
          }
        }
        break;
      }
    }
    off += size;
  }
  if (versionCode === null || !Number.isFinite(versionCode)) {
    throw new Error('The manifest has no versionCode');
  }
  return {
    versionCode: versionCode + (versionCodeMinor ?? 0),
    versionName,
    packageName,
  };
}

interface ApkInfo {
  key: string;
  versionCode: number;
  versionName: string;
  sha256: string;
  size: number;
}

interface FeedCache {
  cached?: ApkInfo;
  pending?: { key: string; result: Promise<ApkInfo> };
}

function fileKey(file: string, stat: fs.Stats): string {
  return [file, stat.dev, stat.ino, stat.ctimeMs, stat.mtimeMs, stat.size].join(':');
}

async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve());
  });
  return hash.digest('hex');
}

async function apkInfo(file: string, cache: FeedCache): Promise<ApkInfo | null> {
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(file);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const key = fileKey(file, stat);
  if (cache.cached?.key === key) return cache.cached;
  if (cache.pending?.key === key) return cache.pending.result;
  const result = (async () => {
    // Re-read if the file is replaced mid-check so Stable clients still get a
    // consistent 200 instead of a 500, without mixing two builds' metadata.
    for (let attempt = 0; attempt < 4; attempt++) {
      let current: fs.Stats;
      try {
        current = await fsp.stat(file);
      } catch {
        throw new Error('Android build disappeared during update check');
      }
      if (!current.isFile()) {
        throw new Error('Android build disappeared during update check');
      }
      const currentKey = fileKey(file, current);
      const manifest = await readZipEntry(file, 'AndroidManifest.xml');
      if (!manifest) throw new Error('The APK has no AndroidManifest.xml');
      const versions = parseManifestVersions(manifest);
      const sha256 = await sha256File(file);
      if (fileKey(file, await fsp.stat(file)) !== currentKey) continue;
      return {
        key: currentKey,
        versionCode: versions.versionCode,
        versionName: versions.versionName ?? String(versions.versionCode),
        sha256,
        size: current.size,
      };
    }
    throw new Error('Android build changed during update check');
  })();
  cache.pending = { key, result };
  try {
    const info = await result;
    if (cache.pending?.result === result) cache.cached = info;
    return info;
  } finally {
    if (cache.pending?.result === result) cache.pending = undefined;
  }
}

function tokenOf(req: Request): string | undefined {
  return extractAuth({
    header: (name) => req.get(name),
    query: req.query as Record<string, unknown>,
  }).token;
}

/** A signed-in Thiatro player (Jellyfin session token); 401 otherwise. */
async function requirePlayer(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const token = tokenOf(req);
    const user = token ? await userForToken(token) : null;
    if (user) {
      next();
      return;
    }
  } catch {
    /* treated as signed out */
  }
  res.status(401).json(
    createResponse({
      success: false,
      detail: 'Sign in to the Thiatro app to check for updates',
    })
  );
}

function feedRouter(apkFile: string): Router {
  const cache: FeedCache = {};
  const router = Router();
  router.all('/update.json', requirePlayer, async (req, res, next) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(405).end();
        return;
      }
      const info = await apkInfo(path.join(downloadsDir(), apkFile), cache);
      if (!info) {
        res.status(404).json(
          createResponse({ success: false, detail: 'No Android build is available yet' })
        );
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const body = JSON.stringify({
        version: info.versionName,
        versionCode: info.versionCode,
        apks: { [APK_ABI]: { name: apkFile, sha256: info.sha256 } },
      });
      res.setHeader('Content-Length', Buffer.byteLength(body));
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      next(error);
    }
  });

  router.all('/:filename', requirePlayer, async (req, res, next) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(405).end();
        return;
      }
      const name = String(req.params.filename ?? '');
      if (!SAFE_NAME.test(name) || name.includes('..') || name !== apkFile) {
        res.status(404).json(
          createResponse({ success: false, detail: 'No such update file' })
        );
        return;
      }
      const file = path.join(downloadsDir(), apkFile);
      let stat: fs.Stats;
      try {
        stat = await fsp.stat(file);
      } catch {
        res.status(404).json(
          createResponse({ success: false, detail: 'No Android build is available yet' })
        );
        return;
      }
      res.status(200);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Accept-Ranges', 'none');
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
  });
  return router;
}

export const androidUpdateRouter = feedRouter(STABLE_APK);
export const androidNightlyUpdateRouter = feedRouter(NIGHTLY_APK);
