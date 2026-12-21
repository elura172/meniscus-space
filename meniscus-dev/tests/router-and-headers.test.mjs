import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleApiRequest } from '../src/router.js';
import { handleOgImageRequest } from '../src/og.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

test('GET /api/health returns ok and GET /api/og enforces sandbox CSP', async () => {
  const healthRes = await handleApiRequest(new Request('https://dev.meniscus.space/api/health'), {});
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);

  const ogRes = await handleApiRequest(new Request('https://dev.meniscus.space/api/og'), {});
  assert.equal(ogRes.status, 200);
  assert.equal(
    ogRes.headers.get('Content-Security-Policy'),
    "default-src 'none'; frame-ancestors 'none'; sandbox"
  );
  assert.equal(ogRes.headers.get('X-Frame-Options'), 'DENY');
});

test('POST /api/inquire returns 503 when email delivery is unconfigured', async () => {
  const req = new Request('https://dev.meniscus.space/api/inquire', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '198.51.100.10'
    },
    body: JSON.stringify({
      name: 'Ada',
      email: 'ada@example.com',
      message: 'We would love to build a calm edge-rendered studio site together.'
    })
  });
  const res = await handleApiRequest(req, {});
  assert.equal(res.status, 503);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(data.delivered, false);
});

test('POST /api/inquire rejects non-http(s) referenceUrl values', async () => {
  const req = new Request('https://dev.meniscus.space/api/inquire', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '198.51.100.11'
    },
    body: JSON.stringify({
      name: 'Ada',
      email: 'ada@example.com',
      referenceUrl: 'javascript:alert(1)',
      message: 'Testing invalid protocol validation on reference URL field.'
    })
  });
  const res = await handleApiRequest(req, {});
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.match(data.error, /https:\/\/ or http:\/\//i);
});

test('POST /api/inquire delivers via EMAIL binding, strips CRLF headers, and ignores X-Forwarded-For on rate limits', async () => {
  const sentPayloads = [];
  const env = {
    EMAIL: {
      async send(payload) {
        sentPayloads.push(payload);
      }
    }
  };

  for (let i = 0; i < 5; i++) {
    const req = new Request('https://dev.meniscus.space/api/inquire', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.25',
        'X-Forwarded-For': `203.0.113.${i + 1}`
      },
      body: JSON.stringify({
        name: `Ada\r\nBcc: evil@example.com`,
        email: 'ada@example.com',
        referenceUrl: 'https://example.org/work',
        message: 'Inquiry message number ' + (i + 1) + ' with enough context.'
      })
    });
    const res = await handleApiRequest(req, env);
    assert.equal(res.status, 200);
  }

  assert.equal(sentPayloads.length, 5);
  assert.equal(/[\r\n]/.test(sentPayloads[0].subject), false);

  const sixthReq = new Request('https://dev.meniscus.space/api/inquire', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '198.51.100.25',
      'X-Forwarded-For': '203.0.113.99'
    },
    body: JSON.stringify({
      name: 'Ada',
      email: 'ada@example.com',
      message: 'Sixth inquiry from same CF-Connecting-IP should be rate limited.'
    })
  });
  const limitedRes = await handleApiRequest(sixthReq, env);
  assert.equal(limitedRes.status, 429);
  assert.ok(Number(limitedRes.headers.get('Retry-After')) >= 1);
});

test('public/_headers defines HSTS, CSP, and immutable asset caching', () => {
  const headersText = readFileSync(path.join(pkgRoot, 'public', '_headers'), 'utf8');
  assert.match(headersText, /Strict-Transport-Security:\s*max-age=31536000/i);
  assert.match(headersText, /Content-Security-Policy:/i);
  assert.match(headersText, /\/assets\/\*/);
  assert.match(headersText, /immutable/i);
});

test('index.html exposes visible required/min-length instructions and polite copy-email live region', () => {
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  assert.match(html, /Email\s*<span class="optional-tag">\(required\)<\/span>/);
  assert.match(html, /What are we building\?\s*<span class="optional-tag">\(required · min 8 chars\)<\/span>/);
  assert.match(
    html,
    /<span[^>]+class="[^"]*sr-only[^"]*"[^>]+id="copy-email-status"[^>]+role="status"[^>]+aria-live="polite"[^>]*>/
  );
});

