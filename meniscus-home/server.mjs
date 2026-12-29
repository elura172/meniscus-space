import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleOgImageRequest } from './src/og.js';

const safeRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const surfaceRoot = path.resolve(safeRoot, '..', 'packages', 'meniscus-surface');

const ALLOWED_PUBLIC_FILES = new Set([
  'index.html',
  'style.css',
  'app.js',
  'meniscus-shader.js',
  'surface.svg',
  'masthead-mark.svg'
]);

const ALLOWED_SURFACE_FILES = new Set([
  'surface.css',
  'transition-veil.js',
  'transition-boot.js'
]);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8'
};

const port = Number(process.env.PORT || 4175);

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');

    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, service: 'meniscus-home', domain: 'meniscus.space' }));
      return;
    }

    if (url.pathname === '/api/og' || url.pathname === '/api/og.svg') {
      const ogRes = handleOgImageRequest();
      const body = Buffer.from(await ogRes.arrayBuffer());
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
      res.end(body);
      return;
    }

    const relPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    let filename = path.resolve(safeRoot, '.' + relPath);
    let relative = path.relative(safeRoot, filename);
    let allowed =
      !relative.startsWith('..') && !path.isAbsolute(relative) && ALLOWED_PUBLIC_FILES.has(relative);

    if (!allowed && (relPath.startsWith('/_surface/') || relPath.startsWith('/packages/meniscus-surface/'))) {
      const surfaceRel = relPath.startsWith('/_surface/')
        ? relPath.slice('/_surface/'.length)
        : relPath.slice('/packages/meniscus-surface/'.length);
      filename = path.resolve(surfaceRoot, surfaceRel);
      relative = path.relative(surfaceRoot, filename);
      allowed =
        !relative.startsWith('..') && !path.isAbsolute(relative) && ALLOWED_SURFACE_FILES.has(relative);
    }

    if (!allowed) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }

    const data = await readFile(filename);
    res.writeHead(200, {
      'Content-Type': types[path.extname(filename)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Internal error');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Meniscus Home portal: http://localhost:${port}`);
});
