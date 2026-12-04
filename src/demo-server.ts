import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEMO_DIR = fileURLToPath(new URL('../demo/', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export const DEMOS = ['intro', 'search'] as const;
export type DemoName = (typeof DEMOS)[number];

/**
 * Serves the demo sites. Holds each demo's "break it" switch on the server so that
 * flipping it in your browser also affects `keep-this check` runs.
 */
export function startDemoServer(port: number, opts: { broken?: DemoName[] } = {}): Promise<Server> {
  const broken: Record<DemoName, boolean> = { intro: false, search: false };
  for (const d of opts.broken ?? []) broken[d] = true;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/__demo/state') {
      if (req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        try {
          const msg = JSON.parse(body) as { demo?: string; broken?: unknown };
          const demo = (msg.demo ?? 'intro') as DemoName;
          if (DEMOS.includes(demo)) {
            broken[demo] = !!msg.broken;
            console.log(`[demo] ${demo} is now ${broken[demo] ? 'BROKEN' : 'working'}`);
          }
        } catch {}
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ broken }));
      return;
    }
    let rel = decodeURIComponent(url.pathname.slice(1));
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(DEMO_DIR, rel));
    if (!file.startsWith(normalize(DEMO_DIR)) || file.includes(`${sep}..${sep}`)) {
      res.writeHead(403).end();
      return;
    }
    try {
      let data: Buffer | string = await readFile(file);
      const type = TYPES[extname(file)] ?? 'application/octet-stream';
      if (type.startsWith('text/html')) {
        data = data
          .toString('utf8')
          .replace('<!--KEEP_THIS_DEMO_STATE-->', `<script>window.KEEP_THIS_DEMO = ${JSON.stringify(broken)};</script>`);
      }
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(data);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
