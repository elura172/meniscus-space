import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleApiRequest } from './src/router.js';
import { createLocalD1 } from './src/local-d1.js';

const safeRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)));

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

const localDb = createLocalD1(
  path.join(safeRoot, '.local', 'meniscus.sqlite'),
  path.join(safeRoot, 'migrations', '0001_init.sql')
);

const ALLOWED_PUBLIC_FILES = new Set([
  'index.html',
  'style.css',
  'app.js',
  'meniscus-shader.js',
  'practice.config.js',
  'tibetan-diagnosis.js',
  'surface.svg',
  'masthead-mark.svg',
  'masthead-mark.png'
]);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png'
};

async function bridgeApiRequest(req, res) {
  const host = req.headers.host || 'localhost:4173';
  const fullUrl = `http://${host}${req.url || '/'}`;
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const bodyBuffer = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && bodyBuffer && bodyBuffer.length > 0;

  const webReq = new Request(fullUrl, {
    method: req.method,
    headers: Object.entries(req.headers).reduce((acc, [k, v]) => {
      if (Array.isArray(v)) acc.set(k, v.join(', '));
      else if (typeof v === 'string') acc.set(k, v);
      return acc;
    }, new Headers()),
    body: hasBody ? bodyBuffer : undefined
  });

  const env = {
    ...loadDotDevVars(),
    ...process.env,
    DB: localDb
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

const port = Number(process.env.PORT || 4173);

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
    const filename = path.resolve(safeRoot, '.' + relPath);
    const relative = path.relative(safeRoot, filename);

    if (
      relative.startsWith('..') ||
      path.isAbsolute(relative) ||
      !ALLOWED_PUBLIC_FILES.has(relative)
    ) {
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
  console.log(`Meniscus practice & booking server: http://localhost:${port}`);
});
