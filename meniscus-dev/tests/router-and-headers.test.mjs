import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleApiRequest } from '../src/router.js';
import { handleOgImageRequest } from '../src/og.js';
import { STUDIO_CONFIG, parseWorkHash } from '../studio.config.js';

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

test('specimen plates expose slider ARIA, scrub hints, and reduced-motion keyboard and pointer-drag scrubbing', () => {
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');
  const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

  // All 6 specimen plates expose slider ARIA attributes and initial value text
  const plates = html.match(/<button[^>]+class="specimen-plate"[^>]*>/g) || [];
  assert.equal(plates.length, 6, 'Expected 6 .specimen-plate controls');
  for (const tag of plates) {
    assert.match(tag, /role="slider"/);
    assert.match(tag, /aria-valuemin="0"/);
    assert.match(tag, /aria-valuemax="100"/);
    assert.match(tag, /aria-valuenow="50"/);
    assert.match(tag, /aria-valuetext="50% · λ 540nm"/);
    assert.match(tag, /aria-describedby="plate-pulse-hint"/);
  }

  // Hint describes both arrow-key/drag scrubbing and pulsing
  assert.match(
    html,
    /id="plate-pulse-hint"[^>]*>[^<]*arrow keys[^<]*scrub[^<]*pulse[^<]*<\/span>/i
  );

  // Reduced-motion CSS suppresses SVG transforms while tick updates --seam-x without left transition
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.specimen-plate svg \*/);
  assert.match(css, /\.plate-scrub-tick\s*\{[^}]*left:\s*var\(--seam-x,\s*50%\);[^}]*transition:\s*opacity\s+180ms\s+ease;/s);

  // JS updates wavelength and ARIA immediately, suppresses --seam-u under reduced motion, and uses mouseScrub drag
  const ledgerBlock = appJs.match(/document\.querySelectorAll\('\.work-ledger'\)\.forEach\(ledger => \{[\s\S]*?\n\}\);/);
  assert.ok(ledgerBlock, 'Expected .work-ledger handler block');
  const block = ledgerBlock[0];

  assert.match(block, /if \(wlEl\) wlEl\.textContent = `λ \$\{nm\}nm`;/);
  assert.doesNotMatch(block, /if \(wlEl && !reduced\.matches\)/);
  assert.match(block, /plateEl\.setAttribute\('aria-valuenow', String\(pct\)\)/);
  assert.match(block, /plateEl\.setAttribute\('aria-valuetext', `\$\{pct\}% · λ \$\{nm\}nm`\)/);
  assert.match(block, /const u = reduced\.matches \? 0 : clamped \* 2 - 1;/);
  assert.match(block, /let mouseScrub = null;/);
  assert.match(block, /if \(!b \|\| b\.width <= 0\) return;/);

  // focus and keydown handlers must not gate applySeamNormalized behind reduced.matches
  const keyBlock = block.match(/ledger\.querySelectorAll\('\.specimen-plate'\)\.forEach\(plate => \{[\s\S]*?\}\);/);
  assert.ok(keyBlock, 'Expected .specimen-plate keyboard handler block');
  assert.doesNotMatch(keyBlock[0], /reduced\.matches/);
});


