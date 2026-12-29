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
  assert.match(html, /data-polarity-set="air"[^>]*aria-pressed="true"/);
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

test('adaptive surface tiering: no full-stage backdrop-filter, 0.35 DPR floor, data-perf-tier, and unified eclipse shader', () => {
  const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');
  const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');
  const shaderJs = readFileSync(path.join(pkgRoot, 'meniscus-shader.js'), 'utf8');

  // Layered opaline stage fill with zero live backdrop-filter on .portal-stage::before
  assert.match(css, /--glass-stage-fill:/);
  assert.doesNotMatch(css, /\.portal-stage::before\s*\{[^}]*backdrop-filter:\s*blur\(/s);
  assert.match(css, /html\[data-perf-tier="reduced"\]\s+\.polarity-toggle/);

  // DPR governor steps down to 0.35 and manages data-perf-tier with bounded hysteresis
  assert.match(appJs, /resScale > 0\.35/);
  assert.match(appJs, /Math\.max\(0\.35,/);
  assert.match(appJs, /dataset\.perfTier\s*=\s*'reduced'/);
  assert.match(appJs, /PERF_TIER_HYSTERESIS_MS/);

  // Unified eclipse shader path without dual Daylight/Obsidian conditional blocks
  assert.doesNotMatch(shaderJs, /if\(eclipseMask < 0\.9999\)/);
  assert.doesNotMatch(shaderJs, /if\(eclipseMask > 0\.0001\)/);
  assert.match(shaderJs, /vec3 baseCol = mix\(/);
  assert.match(shaderJs, /oilSpectrum \* eclipseRim \* 0\.16/);
});

