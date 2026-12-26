import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  desktopNightlyUpdateRouter,
  desktopUpdateRouter,
} from '../src/routes/desktop-updates.js';

function listen(
  app: express.Express
): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no port');
      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

describe('desktop update feeds', () => {
  let server: Server;
  let url: string;
  let downloads: string;
  const originalDir = process.env.THIATRO_DOWNLOADS_DIR;

  beforeEach(async () => {
    downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-feed-'));
    fs.mkdirSync(path.join(downloads, 'desktop'));
    fs.mkdirSync(path.join(downloads, 'desktop-nightly'));
    fs.writeFileSync(
      path.join(downloads, 'desktop', 'releases.linux-x64.json'),
      '{"Assets":[]}'
    );
    fs.writeFileSync(
      path.join(
        downloads,
        'desktop-nightly',
        'releases.linux-x64-nightly.json'
      ),
      '{"Assets":[]}'
    );
    process.env.THIATRO_DOWNLOADS_DIR = downloads;
    const app = express();
    app.use('/desktop', desktopUpdateRouter);
    app.use('/desktop-nightly', desktopNightlyUpdateRouter);
    ({ server, url } = await listen(app));
  });

  afterEach(async () => {
    if (originalDir === undefined) delete process.env.THIATRO_DOWNLOADS_DIR;
    else process.env.THIATRO_DOWNLOADS_DIR = originalDir;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    fs.rmSync(downloads, { recursive: true, force: true });
  });

  it('serves the stable Velopack feed from the signed-in server path', async () => {
    const response = await fetch(`${url}/desktop/releases.linux-x64.json`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"Assets":[]}');
  });

  it('serves the nightly Velopack feed', async () => {
    const response = await fetch(
      `${url}/desktop-nightly/releases.linux-x64-nightly.json`
    );
    expect(response.status).toBe(200);
  });

  it('rejects path traversal', async () => {
    const response = await fetch(`${url}/desktop/../secret`);
    expect(response.status).toBe(404);
  });
});
