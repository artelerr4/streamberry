import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import streamberryApi from '../src/routes/api/streamberry-artsite.js';

const KEY = 'test-artsite-key';

function listen(app: express.Express): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no port');
      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

describe('streamberry artsite proxy', () => {
  let server: Server;
  let url: string;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    delete process.env.STREAMBERRY_ARTSITE_URL;
    delete process.env.STREAMBERRY_ARTSITE_KEY;
    delete process.env.STREAMBERRY_ARTSITE_KEY_FILE;
    const app = express();
    app.use('/api/v1/streamberry', streamberryApi);
    ({ server, url } = await listen(app));
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.unstubAllGlobals();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  });

  it('returns an empty catalog when the gallery is not configured', async () => {
    const response = await originalFetch(`${url}/api/v1/streamberry/themes/catalog`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      configured: false,
      themes: [],
      avatars: [],
    });
  });

  it('rewrites catalog URLs and sends the gallery key upstream', async () => {
    process.env.STREAMBERRY_ARTSITE_URL = 'http://artsite:8080';
    process.env.STREAMBERRY_ARTSITE_KEY = KEY;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('http://artsite:8080/api/streamberry/catalog');
      expect(new Headers(init?.headers).get('X-Streamberry-Key')).toBe(KEY);
      return new Response(
        JSON.stringify({
          updatedAt: '2026-12-20T06:37:28Z',
          themes: [
            {
              id: '1',
              slug: 'apple-tv',
              name: 'Apple TV',
              version: '3.3',
              description: 'Dark glass',
              author: 'David',
              featured: true,
              updatedAt: '2026-12-20T06:37:28Z',
              previewUrl: 'https://art.davetrd.party/media/preview/apple.webp',
              previewThumbUrl:
                'https://art.davetrd.party/media/preview/apple-t.webp',
              cssUrl:
                'https://art.davetrd.party/api/streamberry/theme/apple-tv.css',
            },
          ],
          avatars: [
            {
              id: '4',
              slug: 'totoses',
              name: 'Totoses',
              imageUrl: 'https://art.davetrd.party/api/streamberry/avatar/4',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await originalFetch(`${url}/api/v1/streamberry/themes/catalog`);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.configured).toBe(true);
    expect(body.themes[0].cssUrl).toBe(
      '/api/v1/streamberry/themes/apple-tv.css'
    );
    expect(body.avatars[0].imageUrl).toBe('/api/v1/streamberry/avatars/4');
    expect(JSON.stringify(body)).not.toContain(KEY);
  });

  it('rewrites AIOStreams in proxied theme and avatar copy', async () => {
    process.env.STREAMBERRY_ARTSITE_URL = 'http://artsite:8080';
    process.env.STREAMBERRY_ARTSITE_KEY = KEY;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            themes: [
              {
                id: '1',
                slug: 'apple-tv',
                name: 'Apple TV for AIOStreams',
                version: '3.3',
                description: 'Dark glass theme for AIO Streams',
                author: 'David',
                featured: true,
                updatedAt: '2026-12-20T06:37:28Z',
              },
            ],
            avatars: [{ id: '4', slug: 'totoses', name: 'AIOStreams berry' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const response = await originalFetch(`${url}/api/v1/streamberry/themes/catalog`);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.themes[0].name).toBe('Apple TV for Streamberry');
    expect(body.themes[0].description).toBe('Dark glass theme for Streamberry');
    expect(body.avatars[0].name).toBe('Streamberry berry');
    expect(JSON.stringify(body).toLowerCase()).not.toContain('aiostreams');
    expect(JSON.stringify(body).toLowerCase()).not.toContain('aio streams');
  });

  it('reads the gallery key from a file when the env key is empty', async () => {
    const file = path.join(os.tmpdir(), `streamberry-artsite-${process.pid}.txt`);
    fs.writeFileSync(file, `  ${KEY}\n`);
    process.env.STREAMBERRY_ARTSITE_URL = 'http://artsite:8080';
    process.env.STREAMBERRY_ARTSITE_KEY_FILE = file;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        expect(new Headers(init?.headers).get('X-Streamberry-Key')).toBe(KEY);
        return new Response(JSON.stringify({ themes: [], avatars: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );
    const response = await originalFetch(`${url}/api/v1/streamberry/themes/catalog`);
    expect(response.status).toBe(200);
    expect((await response.json()).configured).toBe(true);
    fs.unlinkSync(file);
  });

  it('rejects an invalid theme slug and avatar id', async () => {
    process.env.STREAMBERRY_ARTSITE_URL = 'http://artsite:8080';
    process.env.STREAMBERRY_ARTSITE_KEY = KEY;
    const slug = await originalFetch(
      `${url}/api/v1/streamberry/themes/Apple_TV.css`
    );
    const id = await originalFetch(`${url}/api/v1/streamberry/avatars/bad.id`);
    expect(slug.status).toBe(400);
    expect(id.status).toBe(400);
  });

  it('returns 404 when the gallery is unconfigured for css and avatars', async () => {
    const css = await originalFetch(
      `${url}/api/v1/streamberry/themes/apple-tv.css`
    );
    const avatar = await originalFetch(`${url}/api/v1/streamberry/avatars/4`);
    expect(css.status).toBe(404);
    expect(avatar.status).toBe(404);
  });

  it('proxies an upstream 404 for a theme and an avatar', async () => {
    process.env.STREAMBERRY_ARTSITE_URL = 'http://artsite:8080';
    process.env.STREAMBERRY_ARTSITE_KEY = KEY;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('missing', { status: 404 }))
    );
    const css = await originalFetch(
      `${url}/api/v1/streamberry/themes/missing.css`
    );
    const avatar = await originalFetch(`${url}/api/v1/streamberry/avatars/99`);
    expect(css.status).toBe(404);
    expect(avatar.status).toBe(404);
  });

  it('returns proxied css and avatar bytes with cache headers', async () => {
    process.env.STREAMBERRY_ARTSITE_URL = 'http://artsite:8080';
    process.env.STREAMBERRY_ARTSITE_KEY = KEY;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('.css')) {
          return new Response('body{background:#09090b}', {
            status: 200,
            headers: { 'Content-Type': 'text/css' },
          });
        }
        return new Response(Buffer.from([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      })
    );
    const css = await originalFetch(
      `${url}/api/v1/streamberry/themes/apple-tv.css`
    );
    const avatar = await originalFetch(`${url}/api/v1/streamberry/avatars/4`);
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');
    expect(css.headers.get('cache-control')).toBe('public, max-age=300');
    expect(await css.text()).toContain('#09090b');
    expect(avatar.status).toBe(200);
    expect(avatar.headers.get('content-type')).toBe('image/png');
    expect(avatar.headers.get('cache-control')).toBe('public, max-age=300');
  });
});
