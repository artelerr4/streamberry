import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadChangelogEntries,
  loadChangelogFromDir,
} from '../src/changelog.js';
import { changelogJson } from '../src/routes/changelog.js';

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

describe('changelog.json', () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (!server) return;
    await new Promise<void>((resolve, reject) =>
      server!.close((error) => (error ? reject(error) : resolve()))
    );
    server = undefined;
  });

  it("parses the docs changelog into the What's New payload", () => {
    const entries = loadChangelogEntries();
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0]).toEqual(
      expect.objectContaining({
        title: expect.any(String),
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        url: expect.stringMatching(/^\/changelog\//),
      })
    );
    const dated = entries.map((entry) => entry.date);
    expect(dated).toEqual([...dated].sort().reverse());
    expect(entries.some((entry) => entry.version === '2.39.0')).toBe(true);
    const bundled = JSON.parse(
      fs.readFileSync(
        path.resolve(
          path.dirname(new URL(import.meta.url).pathname),
          '../../../resources/changelog.json'
        ),
        'utf8'
      )
    );
    expect(bundled).toEqual(entries);
  });

  it('serves GET /api/changelog.json from the Thiatro server', async () => {
    const app = express();
    app.get('/api/changelog.json', changelogJson);
    const listening = await listen(app);
    server = listening.server;
    const response = await fetch(`${listening.url}/api/changelog.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/json/);
    const body = await response.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    expect(body[0].title).toBeTruthy();
    expect(body).toEqual(loadChangelogEntries());
  });

  it('skips drafts outside development', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-'));
    fs.writeFileSync(
      path.join(dir, 'draft.mdx'),
      '---\ntitle: Hidden\ndate: 2026-12-01\ndraft: true\n---\n'
    );
    fs.writeFileSync(
      path.join(dir, 'live.mdx'),
      '---\ntitle: Live\ndescription: Shown\ndate: 2026-12-02\nversion: 2.40.0\n---\n'
    );
    try {
      expect(loadChangelogFromDir(dir, false)).toEqual([
        {
          version: '2.40.0',
          title: 'Live',
          description: 'Shown',
          date: '2026-12-02',
          url: '/changelog/live',
        },
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
