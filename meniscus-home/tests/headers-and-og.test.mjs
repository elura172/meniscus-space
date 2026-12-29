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

test('expressive UI contracts: 60fps WebGL, wavefront polarity toggle, glass tokens, and non-vestibular reduced motion', () => {
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');
  const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

  // Wavefront polarity toggle + water hold cue in markup
  assert.match(html, /id="polarity-toggle"[^>]*role="group"/);
  assert.match(html, /data-polarity-set="auto"[^>]*aria-pressed="true"/);
  assert.match(html, /data-polarity-set="air"[^>]*aria-pressed="false"/);
  assert.match(html, /data-polarity-set="dev"[^>]*aria-pressed="false"/);
  assert.match(html, /class="water-hold-cue"/);

  // Opaline/obsidian glass tokens with @supports + reduced-transparency + targeted reduced-motion
  assert.match(css, /--glass-fill:/);
  assert.match(css, /@supports \(backdrop-filter: blur\(1px\)\)/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.doesNotMatch(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition-duration:\s*0\.01ms/);

  // 60fps active loop, rAF resize, wavefront hysteresis thresholds, cached ledger bounds, and static reduced-motion paint
  assert.match(appJs, /const minInterval = activeFluid \? 0 : 66\.6;/);
  assert.match(appJs, /function scheduleResize\(\)/);
  assert.match(appJs, /currentEclipse >= 0\.42/);
  assert.match(appJs, /currentEclipse <= 0\.58/);
  assert.match(appJs, /function paintStaticIfReduced\(\)/);
  assert.match(appJs, /function getLedgerBounds\(\)/);
});

