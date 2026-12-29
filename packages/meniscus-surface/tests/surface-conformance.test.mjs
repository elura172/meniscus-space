import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  normalizePolarity,
  parseHandoffFromUrl,
  stripHandoffFromUrl,
  buildHandoffUrl,
  resolveTargetSite,
  resolveVeilPolarity,
  shouldInterceptLinkClick
} from '../transition-veil.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pkgRoot, '..', '..');

const surfaceCss = readFileSync(path.join(pkgRoot, 'surface.css'), 'utf8');
const bootJs = readFileSync(path.join(pkgRoot, 'transition-boot.js'), 'utf8');

const SITES = ['meniscus-home', 'meniscus-landing', 'meniscus-dev'];

function splitTransitionParts(val) {
  const parts = [];
  let cur = '';
  let depth = 0;
  for (const ch of val) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function measureCompositorRatio(cssText) {
  const COMPOSITED = new Set(['opacity', 'transform', 'filter', 'clip-path']);
  let total = 0;
  let composited = 0;
  for (const line of cssText.split('\n')) {
    const m = line.match(/^\s*transition:\s*([^;]+);/);
    if (!m) continue;
    const val = m[1].trim();
    if (val.replace(/\s*!important$/, '') === 'none') continue;
    total++;
    if (val.startsWith('var(--transition-')) {
      composited++;
      continue;
    }
    const parts = splitTransitionParts(val);
    if (parts.every(p => COMPOSITED.has(p.split(/\s+/)[0]))) {
      composited++;
    }
  }
  return { composited, total, ratio: total === 0 ? 1 : composited / total };
}

test('shared surface.css defines canonical tokens, polarity themes, and attribute-driven primitives', () => {
  for (const token of [
    '--space-md:',
    '--text-base:',
    '--glass-fill:',
    '--glass-fill-solid:',
    '--glass-rim-top:',
    '--glass-rim-side:',
    '--glass-shadow:',
    '--transition-opacity:',
    '--transition-transform:',
    '--transition-composited:',
    '--veil-bg-air:',
    '--veil-bg-dev:'
  ]) {
    assert.ok(surfaceCss.includes(token), `Expected token ${token} in surface.css`);
  }

  assert.match(surfaceCss, /html\[data-polarity="dev"\]/);
  assert.match(surfaceCss, /\[data-surface-glass/);
  assert.match(surfaceCss, /\[data-surface-motion\]/);
  assert.match(surfaceCss, /\[data-touch-target\]/);
  assert.match(surfaceCss, /@supports \(backdrop-filter: blur\(1px\)\)/);
  assert.match(surfaceCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(surfaceCss, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(surfaceCss, /@media \(prefers-contrast: more\)/);
  assert.match(surfaceCss, /@media \(pointer: coarse\)\s*\{[\s\S]*min-height:\s*44px;/);
  assert.doesNotMatch(surfaceCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition-duration:\s*0\.01ms/);

  const ratio = measureCompositorRatio(surfaceCss);
  assert.equal(ratio.composited, ratio.total, 'surface.css itself must use 100% compositor-only transitions');
});

test('all three sites consume shared surface.css, transition-boot.js, transition-veil.js, and 44px coarse targets', () => {
  for (const site of SITES) {
    const html = readFileSync(path.join(repoRoot, site, 'index.html'), 'utf8');
    const css = readFileSync(path.join(repoRoot, site, 'style.css'), 'utf8');
    const appJs = readFileSync(path.join(repoRoot, site, 'app.js'), 'utf8');
    const serverMjs = readFileSync(path.join(repoRoot, site, 'server.mjs'), 'utf8');
    const viteConfig = readFileSync(path.join(repoRoot, site, 'vite.config.ts'), 'utf8');

    assert.match(html, /data-surface-site="(home|air|dev)"/, `${site}/index.html must declare data-surface-site`);
    assert.match(html, /<script src="\/_surface\/transition-boot\.js"><\/script>/, `${site}/index.html must load transition-boot.js`);
    assert.match(html, /data-surface-glass=/, `${site}/index.html must use data-surface-glass`);
    assert.match(css, /@import\s+['"]\.\.\/packages\/meniscus-surface\/surface\.css['"];/, `${site}/style.css must import shared surface.css`);
    assert.match(appJs, /packages\/meniscus-surface\/transition-veil\.js/, `${site}/app.js must import transition-veil.js`);
    assert.match(appJs, /initTransitionVeil\(/, `${site}/app.js must initialize transition veil`);
    assert.match(appJs, /dissolveEntryVeil\(/, `${site}/app.js must dissolve entry veil`);
    assert.match(serverMjs, /ALLOWED_SURFACE_FILES/, `${site}/server.mjs must allowlist shared surface files`);
    assert.match(viteConfig, /meniscusSurfacePlugin/, `${site}/vite.config.ts must register meniscusSurfacePlugin`);
    assert.doesNotMatch(css, /@media \(pointer: coarse\)[\s\S]*min-height:\s*40px;/, `${site}/style.css must not use 40px coarse-pointer target height`);
  }
});

test('Wave 4 selectors in meniscus-dev respect @supports, reduced-motion, reduced-transparency, and high-contrast', () => {
  const devCss = readFileSync(path.join(repoRoot, 'meniscus-dev', 'style.css'), 'utf8');
  const devHtml = readFileSync(path.join(repoRoot, 'meniscus-dev', 'index.html'), 'utf8');

  // HTML applies shared semantic attributes on Wave 4 elements
  assert.match(devHtml, /class="work-filter-chip[^"]*"[^>]*data-surface-glass="control"/);
  assert.match(devHtml, /class="work-preview-card"[^>]*data-surface-motion/);
  assert.match(devHtml, /id="work-lightbox"[^>]*data-surface-glass="backdrop"/);
  assert.match(devHtml, /class="work-lightbox-shell"[^>]*data-surface-glass="panel"/);

  // CSS covers Wave 4 selectors in @supports and all three accessibility media queries
  assert.match(devCss, /@supports \(backdrop-filter: blur\(1px\)\)[\s\S]*\.work-lightbox-shell/);
  assert.match(devCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.work-filter-chip[\s\S]*\.work-preview-card[\s\S]*\.work-lightbox-shell/);
  assert.match(devCss, /@media \(prefers-reduced-transparency: reduce\)[\s\S]*\.work-filter-chip[\s\S]*\.work-lightbox::backdrop[\s\S]*\.work-lightbox-shell/);
  assert.match(devCss, /@media \(prefers-contrast: more\)[\s\S]*\.work-filter-chip[\s\S]*\.work-lightbox::backdrop[\s\S]*\.work-lightbox-shell/);
});

test('compositor-only CSS transitions are at least 90% across each site and overall', () => {
  let grandTotal = 0;
  let grandComposited = 0;

  for (const site of SITES) {
    const css = readFileSync(path.join(repoRoot, site, 'style.css'), 'utf8');
    const { composited, total, ratio } = measureCompositorRatio(css);
    grandTotal += total;
    grandComposited += composited;
    assert.ok(
      ratio >= 0.9,
      `${site}/style.css compositor-only ratio ${(ratio * 100).toFixed(1)}% (${composited}/${total}) is below 90%`
    );
  }

  const overallRatio = grandTotal === 0 ? 1 : grandComposited / grandTotal;
  assert.ok(
    overallRatio >= 0.9,
    `Overall compositor-only ratio ${(overallRatio * 100).toFixed(1)}% (${grandComposited}/${grandTotal}) is below 90%`
  );
});

test('transition-veil.js handoff URL helpers, polarity resolution, and link interception guardrails', () => {
  assert.equal(normalizePolarity('dev'), 'dev');
  assert.equal(normalizePolarity('air'), 'air');
  assert.equal(normalizePolarity('invalid', 'air'), 'air');

  assert.equal(parseHandoffFromUrl('https://meniscus.space/?from=dev'), 'dev');
  assert.equal(parseHandoffFromUrl('https://air.meniscus.space/?foo=1&from=air#booking'), 'air');
  assert.equal(parseHandoffFromUrl('https://dev.meniscus.space/?from=bogus'), null);

  assert.equal(stripHandoffFromUrl('https://meniscus.space/?from=dev'), '/');
  assert.equal(stripHandoffFromUrl('https://air.meniscus.space/?foo=1&from=dev#sessions'), '/?foo=1#sessions');

  assert.equal(buildHandoffUrl('https://dev.meniscus.space/', 'air'), 'https://dev.meniscus.space/?from=air');
  assert.equal(buildHandoffUrl('https://meniscus.space/#top', 'dev'), 'https://meniscus.space/?from=dev#top');

  assert.equal(resolveTargetSite('https://air.meniscus.space/'), 'air');
  assert.equal(resolveTargetSite('https://dev.meniscus.space/'), 'dev');
  assert.equal(resolveTargetSite('https://meniscus.space/'), 'home');
  assert.equal(resolveTargetSite('https://example.com/'), null);

  assert.equal(resolveVeilPolarity('air', 'dev'), 'air');
  assert.equal(resolveVeilPolarity('dev', 'air'), 'dev');
  assert.equal(resolveVeilPolarity('home', 'dev'), 'dev');
  assert.equal(resolveVeilPolarity('home', 'air'), 'air');

  const validLink = {
    href: 'https://dev.meniscus.space/',
    getAttribute: attr => (attr === 'href' ? 'https://dev.meniscus.space/' : null),
    hasAttribute: () => false,
    dataset: {}
  };
  assert.equal(
    shouldInterceptLinkClick({ button: 0, defaultPrevented: false }, validLink, {
      currentOrigin: 'https://meniscus.space',
      currentSite: 'home'
    }),
    true
  );

  // Must NOT intercept modifier clicks (new tab / window), middle-click, or target="_blank"
  assert.equal(
    shouldInterceptLinkClick({ button: 0, metaKey: true }, validLink, {
      currentOrigin: 'https://meniscus.space',
      currentSite: 'home'
    }),
    false
  );
  assert.equal(
    shouldInterceptLinkClick({ button: 1 }, validLink, {
      currentOrigin: 'https://meniscus.space',
      currentSite: 'home'
    }),
    false
  );
  const blankLink = {
    href: 'https://air.meniscus.space/',
    getAttribute: attr => (attr === 'href' ? 'https://air.meniscus.space/' : attr === 'target' ? '_blank' : null),
    hasAttribute: () => false,
    dataset: {}
  };
  assert.equal(
    shouldInterceptLinkClick({ button: 0 }, blankLink, {
      currentOrigin: 'https://dev.meniscus.space',
      currentSite: 'dev'
    }),
    false
  );
});

test('transition-boot.js handles ?from handoff, reduced-motion bypass, history.replaceState, and fail-safe clear', () => {
  assert.match(bootJs, /searchParams\.get\('from'\)/);
  assert.match(bootJs, /prefers-reduced-motion: reduce/);
  assert.match(bootJs, /history\.replaceState/);
  assert.match(bootJs, /failSafeClearVeil/);
});
