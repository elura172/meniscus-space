import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleOgImageRequest } from '../src/og.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

test('OG SVG endpoint returns strict sandbox CSP and X-Frame-Options', async () => {
  const res = handleOgImageRequest();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Content-Type') || '', /image\/svg\+xml/i);
  assert.equal(
    res.headers.get('Content-Security-Policy'),
    "default-src 'none'; frame-ancestors 'none'; sandbox"
  );
  assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
  const body = await res.text();
  assert.match(body, /<svg[^>]+viewBox="0 0 1200 630"/);
});

test('public/_headers defines HSTS, CSP, and immutable asset caching', () => {
  const headersText = readFileSync(path.join(pkgRoot, 'public', '_headers'), 'utf8');
  assert.match(headersText, /Strict-Transport-Security:\s*max-age=31536000/i);
  assert.match(headersText, /Content-Security-Policy:/i);
  assert.match(headersText, /\/assets\/\*/);
  assert.match(headersText, /immutable/i);
  assert.match(headersText, /\/masthead-mark\.svg/);
});

test('index.html exposes polite role=status live region for #copy-email-btn', () => {
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  assert.match(
    html,
    /<span[^>]+class="[^"]*sr-only[^"]*"[^>]+id="copy-email-status"[^>]+role="status"[^>]+aria-live="polite"[^>]*>/
  );
});

