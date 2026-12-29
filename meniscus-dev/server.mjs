import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleApiRequest } from './src/router.js';

const safeRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const surfaceRoot = path.resolve(safeRoot, '..', 'packages', 'meniscus-surface');

function loadDotDevVars() {
  const varsPath = path.join(safeRoot, '.dev.vars');
  const loaded = {};
  if (!existsSync(varsPath)) return loaded;
  const content = readFileSync(varsPath, 'utf-8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      loaded[k] = v;
    }
  }
  return loaded;
}

const ALLOWED_PUBLIC_FILES = new Set([
  'index.html',
  'style.css',
  'app.js',
  'meniscus-shader.js',
  'studio.config.js',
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
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ttf': 'font/ttf'
};

const port = Number(process.env.PORT || 4174);
const MAX_BRIDGE_BYTES = 32 * 1024;

function getSafeLocalHost(rawHost) {
  const cleaned = String(rawHost || '').trim().toLowerCase();
  if (cleaned === `localhost:${port}` || cleaned === `127.0.0.1:${port}`) {
    return cleaned;
  }
  return `127.0.0.1:${port}`;
}

async function bridgeApiRequest(req, res) {
  const host = getSafeLocalHost(req.headers.host);
  const fullUrl = `http://${host}${req.url || '/'}`;

  let bodyBuffer;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const declaredLen = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_BRIDGE_BYTES) {
      res.writeHead(413, {
        'Content-Type': 'application/json; charset=utf-8',
        Connection: 'close'
      });
      res.end(JSON.stringify({ error: 'Request payload is too large.' }));
      req.resume();
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BRIDGE_BYTES) {
        res.writeHead(413, {
          'Content-Type': 'application/json; charset=utf-8',
          Connection: 'close'
        });
        res.end(JSON.stringify({ error: 'Request payload is too large.' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    }
    if (chunks.length > 0) {
      bodyBuffer = Buffer.concat(chunks);
    }
  }

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (lk === 'cf-connecting-ip' || lk === 'x-local-client-ip') continue;
    if (Array.isArray(v)) headers.set(k, v.join(', '));
    else if (typeof v === 'string') headers.set(k, v);
  }
  headers.set('x-local-client-ip', req.socket?.remoteAddress || '127.0.0.1');

  const webReq = new Request(fullUrl, {
    method: req.method,
    headers,
    body: bodyBuffer && bodyBuffer.length > 0 ? bodyBuffer : undefined
  });

  const env = {
    ...loadDotDevVars(),
    ...process.env
  };

  const webRes = await handleApiRequest(webReq, env, null);
  const resHeaders = {};
  webRes.headers.forEach((v, k) => {
    resHeaders[k] = v;
  });
  const arrayBuf = await webRes.arrayBuffer();
  res.writeHead(webRes.status, resHeaders);
  res.end(req.method === 'HEAD' ? undefined : Buffer.from(arrayBuf));
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      await bridgeApiRequest(req, res);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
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
    console.error('Server error:', err);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Internal error');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Meniscus Dev studio server: http://localhost:${port}`);
});
