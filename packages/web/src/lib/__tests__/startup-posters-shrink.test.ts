/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
/** @vitest-environment node */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const chrome = ['/usr/bin/google-chrome', '/usr/local/bin/google-chrome'].find(
  (bin) => existsSync(bin)
);

function fixtureBase64(name: string): string {
  return readFileSync(join(here, 'fixtures', name)).toString('base64');
}

async function bundleShrink(outDir: string): Promise<void> {
  const esbuild = join(
    here,
    '../../../../../node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/bin/esbuild'
  );
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      esbuild,
      [
        join(here, '../poster-shrink.ts'),
        '--bundle',
        '--format=esm',
        `--outfile=${join(outDir, 'poster-shrink.js')}`,
      ],
      { stdio: 'ignore' }
    );
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`esbuild ${code}`))
    );
  });
}

async function shrinkInChrome(
  pages: { name: string; base64: string }[]
): Promise<
  {
    name: string;
    mime: string;
    bytes: number;
    unique: number;
    painted: boolean;
  }[]
> {
  const dir = mkdtempSync(join(tmpdir(), 'poster-shrink-'));
  await bundleShrink(dir);
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html><pre id="out">running</pre>
<script type="module">
import { shrinkPosterBlob, posterPayloadBytes, posterMime } from './poster-shrink.js';
function bytesOf(base64) {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
const pages = ${JSON.stringify(pages)};
const results = [];
for (const page of pages) {
  const bytes = bytesOf(page.base64);
  const blob = new Blob([bytes], { type: 'image/webp' });
  const shrunk = await shrinkPosterBlob(blob);
  results.push({
    name: page.name,
    mime: shrunk ? posterMime(shrunk.data) : 'none',
    bytes: shrunk ? posterPayloadBytes(shrunk.data) : 0,
    unique: shrunk ? shrunk.paint.unique : 0,
    painted: shrunk ? shrunk.paint.painted : false,
    data: shrunk ? shrunk.data : '',
  });
}
window.__results = results;
document.getElementById('out').textContent = JSON.stringify(results.map(({ data, ...rest }) => rest));
document.title = 'done';
</script>`
  );

  const server = createServer((req, res) => {
    const url = req.url === '/' ? '/index.html' : req.url || '/index.html';
    try {
      const body = readFileSync(join(dir, url.slice(1)));
      res.writeHead(200, {
        'content-type': url.endsWith('.js') ? 'text/javascript' : 'text/html',
      });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const debugPort = 9333 + Math.floor(Math.random() * 200);
  const browser = spawn(
    chrome!,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${join(dir, 'chrome')}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  try {
    let version: { webSocketDebuggerUrl?: string } | null = null;
    for (let i = 0; i < 50; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
        if (res.ok) {
          version = (await res.json()) as { webSocketDebuggerUrl?: string };
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!version) throw new Error('chrome debug port did not open');
    const list = (await (
      await fetch(`http://127.0.0.1:${debugPort}/json/list`)
    ).json()) as { type: string; webSocketDebuggerUrl: string }[];
    const page = list.find((entry) => entry.type === 'page') || list[0];
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });
    let next = 0;
    const pending = new Map<
      number,
      { resolve: (value: unknown) => void; reject: (error: Error) => void }
    >();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        id?: number;
        error?: unknown;
        result?: unknown;
      };
      if (msg.id && pending.has(msg.id)) {
        const waiter = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
        else waiter.resolve(msg.result);
      }
    });
    const send = (method: string, params: Record<string, unknown> = {}) => {
      const id = ++next;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) =>
        pending.set(id, { resolve, reject })
      );
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    let value = '';
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const result = (await send('Runtime.evaluate', {
        expression:
          'document.title + "\\n" + (document.getElementById("out")?.textContent || "")',
        returnByValue: true,
      })) as { result?: { value?: string } };
      value = result.result?.value || '';
      if (value.startsWith('done')) break;
    }
    ws.close();
    if (!value.startsWith('done'))
      throw new Error(value || 'chrome shrink timed out');
    return JSON.parse(value.slice(5)) as {
      name: string;
      mime: string;
      bytes: number;
      unique: number;
      painted: boolean;
    }[];
  } finally {
    browser.kill('SIGKILL');
    server.close();
  }
}

describe('startup poster shrink from fetchFile WebP bytes', () => {
  it('turns Android base64 WebP posters into distinct JPEG tiles', async () => {
    if (!chrome) return;
    const results = await shrinkInChrome([
      { name: 'a', base64: fixtureBase64('poster-a.webp') },
      { name: 'b', base64: fixtureBase64('poster-b.webp') },
    ]);
    expect(results).toHaveLength(2);
    for (const result of results) {
      expect(result.mime).toBe('image/jpeg');
      expect(result.bytes).toBeGreaterThan(1800);
      expect(result.painted).toBe(true);
      expect(result.unique).toBeGreaterThanOrEqual(8);
    }
    expect(results[0]?.bytes).not.toBe(results[1]?.bytes);
  }, 30_000);
});
