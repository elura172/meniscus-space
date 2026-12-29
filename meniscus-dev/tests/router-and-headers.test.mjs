import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleApiRequest } from '../src/router.js';
import { handleOgImageRequest } from '../src/og.js';
import { STUDIO_CONFIG, parseWorkHash } from '../studio.config.js';
import { createDevServer } from '../server.mjs';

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

test('expressive UI contracts: persistent Surface Bench dock, 60fps WebGL, GPU rail indicator, and unified optical bench', () => {
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');
  const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

  // Persistent collapsible Surface Bench dock in left rail + controls
  assert.match(html, /id="surface-bench-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="surface-bench-dock"/);
  assert.match(html, /id="surface-bench-dock"[^>]*hidden/);
  assert.match(html, /id="dispersion-slider"/);
  assert.match(html, /id="swell-slider"/);
  assert.match(html, /id="bench-pulse-btn"/);
  assert.match(html, /id="bench-reset-btn"/);
  assert.match(html, /class="plate-wavelength"/);
  assert.match(html, /Drag, arrow-step, or tap any geometric plate/);

  // Smoked-obsidian glass tokens, reduced-transparency fallback, targeted reduced-motion, coarse-pointer 44px
  assert.match(css, /--glass-fill:/);
  assert.match(css, /@supports \(backdrop-filter: blur\(1px\)\)/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.doesNotMatch(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition-duration:\s*0\.01ms/);
  assert.match(css, /touch-action:\s*pan-y/);

  // 60fps active loop, throttled rAF wavelength flush, GPU scaleY indicator, keyboard optical bench
  assert.match(appJs, /const minInterval = activeFluid \? 0 : 66\.6;/);
  assert.match(appJs, /function scheduleResize\(\)/);
  assert.match(appJs, /now - lastWavelengthFlushAt >= 100/);
  assert.match(appJs, /scaleY\(1\.76\)/);
  assert.doesNotMatch(appJs, /\{\s*height:\s*'2\.2px'/);
  assert.match(appJs, /benchManualOverride/);
  assert.match(appJs, /event\.key === 'ArrowRight'/);
});

test('7977cb45: parseWorkHash, project preview assets, capability filters, copy-link, and native lightbox', () => {
  // Pure hash parsing for project slugs, scope filters, aliases, and invalid inputs
  assert.deepEqual(parseWorkHash('#work/meniscus-air'), { view: 'work', slug: 'meniscus-air', scope: '' });
  assert.deepEqual(parseWorkHash('#work?scope=shader'), { view: 'work', slug: '', scope: 'shader' });
  assert.deepEqual(parseWorkHash('#projects/heliophase?scope=fullstack'), {
    view: 'work',
    slug: 'heliophase',
    scope: 'fullstack'
  });
  assert.deepEqual(parseWorkHash('#work/nonexistent-slug?scope=bogus'), { view: 'work', slug: '', scope: '' });
  assert.deepEqual(parseWorkHash('#contact'), { view: 'inquire', slug: '', scope: '' });
  assert.deepEqual(parseWorkHash(''), { view: 'index', slug: '', scope: '' });

  // All 6 structured projects have real 16:10 SVG preview files in public/work/
  assert.equal(STUDIO_CONFIG.projects.length, 6);
  for (const project of STUDIO_CONFIG.projects) {
    assert.ok(project.slug && project.previewSrc.startsWith('/work/'));
    const assetPath = path.join(pkgRoot, 'public', project.previewSrc.replace(/^\//, ''));
    assert.equal(existsSync(assetPath), true, `Missing preview visual: ${assetPath}`);
    const svg = readFileSync(assetPath, 'utf8');
    assert.match(svg, /viewBox="0 0 800 500"/, `Expected 16:10 viewBox on ${project.slug}`);
  }

  // Private builds are explicitly labeled redacted/annotated
  const heliophase = STUDIO_CONFIG.projects.find(p => p.slug === 'heliophase');
  const troy = STUDIO_CONFIG.projects.find(p => p.slug === 'troy-benoit-art');
  assert.match(heliophase.previewCaption, /Redacted/i);
  assert.match(troy.previewCaption, /Redacted/i);

  // HTML + JS contracts for filter bar, copy link, and native <dialog> lightbox
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');
  assert.match(html, /id="work-filter-bar"/);
  assert.match(html, /id="work-filter-count"/);
  assert.match(html, /id="work-link-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /<dialog[^>]*id="work-lightbox"/);
  assert.match(html, /data-copy-slug="meniscus-air"/);
  assert.match(html, /data-preview-slug="heliophase"/);
  assert.match(appJs, /parseWorkHash/);
  assert.match(appJs, /openWorkLightbox/);
  assert.match(appJs, /navigator\.clipboard/);
});

function rawHttpGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('local dev server serves all 6 allowlisted /work/*.svg previews and blocks traversal with 404', async t => {
  const server = createDevServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const { port } = server.address();

  for (const project of STUDIO_CONFIG.projects) {
    const res = await rawHttpGet(port, project.previewSrc);
    assert.equal(res.status, 200, `Expected 200 for ${project.previewSrc}`);
    assert.equal(res.headers['content-type'], 'image/svg+xml; charset=utf-8');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.match(res.body, /<svg[\s\S]*viewBox="0 0 800 500"/);
  }

  const blockedPaths = [
    '/work/../_headers',
    '/work/%2e%2e/_headers',
    '/work/..%2fpackage.json',
    '/work/%2e%2e%2fserver.mjs',
    '/work/meniscus-air.svg%2f..',
    '/work/unknown-project.svg',
    '/../package.json'
  ];

  for (const badPath of blockedPaths) {
    const res = await rawHttpGet(port, badPath);
    assert.equal(res.status, 404, `Expected 404 for ${badPath}`);
  }
});

test('work filter keyboard nav skips hidden rows, auto-expands first visible match, syncs deep links, and uses compositor-only chip transitions', () => {
  const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');
  const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');

  // Visible-only keyboard traversal on .ledger-trigger
  assert.match(appJs, /\.ledger-item:not\(\[hidden\]\)\s+\.ledger-trigger/);
  assert.match(appJs, /\.filter\(el\s*=>\s*!el\.closest\('\[hidden\]'\)\)/);

  // Auto-expansion, focus recovery, and compositor-only reveal class in applyWorkScopeFilter
  assert.match(appJs, /if\s*\(collapsedActive\s*&&\s*firstVisibleItem\)/);
  assert.match(appJs, /firstVisibleItem\.classList\.add\('is-expanded'\)/);
  assert.match(appJs, /if\s*\(focusWasInHiddenRow\s*&&\s*firstVisibleItem\)/);
  assert.match(appJs, /item\.classList\.add\('is-revealing'\)/);

  // Mismatched deep-link resets scope with syncUrl: true and replaces hash
  assert.match(appJs, /if\s*\(target\.hidden\s*&&\s*activeWorkScope\)\s*\{[\s\S]*?applyWorkScopeFilter\('',\s*\{\s*syncUrl:\s*true\s*\}\)/);
  assert.match(appJs, /if\s*\(clearedMismatchedScope\s*&&\s*currentView === 'work'\)\s*\{[\s\S]*?history\.replaceState/);

  // Compositor-only transitions on .spec-tag-btn and .work-filter-chip
  const specTagRule = css.match(/\.spec-tag-btn\s*\{[^}]*\}/)?.[0] || '';
  const filterChipRule = css.match(/\.work-filter-chip\s*\{[^}]*\}/)?.[0] || '';
  assert.ok(specTagRule, 'Expected .spec-tag-btn rule');
  assert.ok(filterChipRule, 'Expected .work-filter-chip rule');
  assert.doesNotMatch(specTagRule, /transition:\s*[^;]*(border-color|color|background-color)/);
  assert.doesNotMatch(filterChipRule, /transition:\s*[^;]*(border-color|color|background-color)/);
  assert.match(specTagRule, /transition:\s*transform 130ms ease-out;/);
  assert.match(filterChipRule, /transition:\s*transform 130ms ease-out;/);
  assert.match(css, /\.spec-tag-btn::after\s*\{[\s\S]*?transition:\s*opacity 160ms ease;/);
  assert.match(css, /\.work-filter-chip::after\s*\{[\s\S]*?transition:\s*opacity 160ms ease;/);
  assert.match(css, /@keyframes ledgerReveal/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.ledger-item\.is-revealing\s*\{[\s\S]*?animation:\s*none !important;/);
});

