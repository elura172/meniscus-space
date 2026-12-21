import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');
const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

test('opaline glass tokens, WCAG AA disabled booking stepper, and radial breath aperture', () => {
  assert.match(css, /--glass-fill:/);
  assert.match(css, /--step-disabled-ink:/);
  assert.match(css, /@supports \(backdrop-filter: blur\(1px\)\)/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);

  // Disabled stepper buttons must NOT drop to opacity: 0.45 (2.21:1 WCAG AA fail)
  const stepDisabledRule = css.match(/\.step-btn:disabled\s*\{[^}]*\}/);
  assert.ok(stepDisabledRule, 'Expected .step-btn:disabled rule');
  assert.equal(/opacity:\s*0\.45/.test(stepDisabledRule[0]), false, '.step-btn:disabled must not use opacity: 0.45');

  // Native breath <dialog> uses transparent-center radial aperture instead of uniform opaque veil
  assert.match(html, /<dialog id="breath-overlay" class="breath-overlay"/);
  assert.match(css, /\.breath-overlay\s*\{[^}]*radial-gradient\(/s);
});

test('opaline breath pacer studio, Ku Nye radial timer ring, and Lunar La 30-day scrubber', () => {
  assert.match(html, /id="breath-cadence-bar"/);
  assert.match(html, /data-breath-cadence="settling"/);
  assert.match(html, /data-breath-cadence="box"/);
  assert.match(html, /data-breath-cadence="coherence"/);
  assert.match(html, /id="breath-tone-bar"/);
  assert.match(html, /data-breath-tone="water"/);

  assert.match(html, /id="nejang-timer-ring-progress"/);
  assert.match(html, /id="lha-day-slider"[^>]*min="1"[^>]*max="30"/);
  assert.match(html, /id="lha-today-btn"/);

  assert.match(appJs, /const BREATH_CADENCES\s*=/);
  assert.match(appJs, /data-breath-phase/);
  assert.match(appJs, /strokeDashoffset/);
  assert.match(appJs, /function renderLunarDay\(/);
});

test('GPU-composited animations, 60fps WebGL pacing, unified optical bench, and non-vestibular reduced motion', () => {
  // Zero layout height animations on rail-indicator and swiss-wave-bar
  assert.match(appJs, /scaleY\(1\.8\)/);
  assert.doesNotMatch(appJs, /\{\s*height:\s*'2\.25px'/);
  assert.match(css, /\.swiss-wave-bar\s*\{[^}]*transform:\s*scaleY\(var\(--bar-scale/s);
  assert.doesNotMatch(css, /\.swiss-wave-bar\s*\{[^}]*height\s+180ms/s);

  // Booking progress track + directional transitions + calendar shimmer
  assert.match(html, /id="booking-progress-fill"/);
  assert.match(css, /\.booking-progress-fill\s*\{[^}]*scaleX\(/s);
  assert.match(css, /@keyframes stepSlideForward/);
  assert.match(css, /@keyframes calShimmer/);

  // 60fps active loop, rAF resize, unified touch scrub + keyboard optical bench
  assert.match(appJs, /const minInterval = activeFluid \? 0 : 66\.6;/);
  assert.match(appJs, /function scheduleResize\(\)/);
  assert.match(css, /touch-action:\s*pan-y/);
  assert.match(css, /\.ledger-item\.is-scrubbing::after/);
  assert.doesNotMatch(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition-duration:\s*0\.01ms/);
});
