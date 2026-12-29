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

test('session optical regimes, pitch-coupled vocal tone cymatics, silent previews, arrival bloom, and datum whisper', () => {
  const shaderJs = readFileSync(path.join(pkgRoot, 'meniscus-shader.js'), 'utf8');

  // Shader exposes the three compact vec4 uniforms and guards cymatic standing waves when silent
  assert.match(shaderJs, /uniform vec4 uRegime;/);
  assert.match(shaderJs, /uniform vec4 uCymatic;/);
  assert.match(shaderJs, /uniform vec4 uToneTint;/);
  assert.match(shaderJs, /if\(cymAmp > 0\.002\)/);
  assert.match(shaderJs, /const vec3 amberVellum|vec3 amberVellum =/);
  assert.match(shaderJs, /const vec3 celadonVellum|vec3 celadonVellum =/);

  // Horizon datum carries the whisper-quiet state span without adding extra controls
  assert.match(html, /<span class="datum-state" id="datum-state"><\/span>/);
  assert.match(css, /\.horizon-datum\[data-optical-regime="vessel"\]/);
  assert.match(css, /\.horizon-datum\[data-optical-regime="resonance"\]/);
  assert.match(css, /\.horizon-datum\[data-optical-regime="warmth"\]/);

  // App maps all 3 sessions across Sessions, Approach, and Booking + 40% silent hover/focus previews
  assert.match(appJs, /const SESSION_TO_STUDY = \{[\s\S]*ongoing:\s*'proportion'[\s\S]*initial:\s*'refraction'[\s\S]*immersion:\s*'archive'/);
  assert.match(appJs, /const OPTICAL_REGIMES = \{[\s\S]*datum:\s*'vessel'[\s\S]*datum:\s*'resonance'[\s\S]*datum:\s*'warmth'/);
  assert.match(appJs, /const PREVIEW_BLEND = 0\.40;/);
  assert.match(appJs, /bookingSelectedSession = sId;/);
  assert.match(appJs, /function syncDatumWhisper\(\)/);
  assert.match(appJs, /function triggerToneCymatics\(/);
  assert.match(appJs, /function triggerSilentCymaticPulse\(/);
  assert.match(appJs, /function scheduleArrivalBloom\(\)/);

  // Hover/focus preview handlers stay strictly silent (never invoke playResonantTone)
  const previewBlock = appJs.match(/document\.addEventListener\('pointerover'[\s\S]*?document\.addEventListener\('focusout'[\s\S]*?\}\);/);
  assert.ok(previewBlock, 'Expected silent hover/focus optical preview handlers');
  assert.equal(/playResonantTone/.test(previewBlock[0]), false, 'Hover/focus previews must remain silent');

  // Pitch-coupled wave frequencies scale monotonically across the 5 tones (128 Hz -> 216 Hz)
  assert.match(appJs, /earth:[\s\S]*datum:\s*'LAM 128 Hz'[\s\S]*waveFreq:\s*22\.0/);
  assert.match(appJs, /water:[\s\S]*datum:\s*'BAM 144 Hz'[\s\S]*waveFreq:\s*25\.5/);
  assert.match(appJs, /fire:[\s\S]*datum:\s*'RAM 160 Hz'[\s\S]*waveFreq:\s*29\.0/);
  assert.match(appJs, /wind:[\s\S]*datum:\s*'YAM 192 Hz'[\s\S]*waveFreq:\s*33\.5/);
  assert.match(appJs, /space:[\s\S]*datum:\s*'E 216 Hz'[\s\S]*waveFreq:\s*38\.0/);
});

test('specimen plates expose slider ARIA, scrub hints, and reduced-motion keyboard and pointer-drag scrubbing', () => {
  // All 6 specimen plates expose slider ARIA attributes and initial value text
  const plates = html.match(/<button[^>]+class="specimen-plate"[^>]*>/g) || [];
  assert.equal(plates.length, 6, 'Expected 6 .specimen-plate controls');
  plates.forEach((tag, idx) => {
    assert.match(tag, /role="slider"/);
    assert.match(tag, /aria-valuemin="0"/);
    assert.match(tag, /aria-valuemax="100"/);
    assert.match(tag, /aria-valuenow="50"/);
    assert.match(tag, /aria-valuetext="50%"/);
    assert.match(tag, new RegExp(`aria-describedby="plate-hint-${idx + 1}"`));
  });

  // Hints #plate-hint-1 through #plate-hint-6 describe both arrow-key/drag scrubbing and pulsing
  for (let i = 1; i <= 6; i++) {
    assert.match(
      html,
      new RegExp(`id="plate-hint-${i}"[^>]*>[^<]*arrow keys[^<]*scrub[^<]*pulse[^<]*</span>`, 'i')
    );
  }

  // Reduced-motion CSS suppresses SVG transforms while tick updates --seam-x without left transition
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.specimen-plate svg \*/);
  assert.match(css, /\.plate-scrub-tick\s*\{[^}]*left:\s*var\(--seam-x,\s*50%\);[^}]*transition:\s*opacity\s+180ms\s+ease;/s);

  // JS syncs slider ARIA, suppresses --seam-u under reduced motion, and uses mouseScrub drag
  const ledgerBlock = appJs.match(/document\.querySelectorAll\('\.work-ledger'\)\.forEach\(ledger => \{[\s\S]*?\n\}\);/);
  assert.ok(ledgerBlock, 'Expected .work-ledger handler block');
  const block = ledgerBlock[0];

  assert.match(block, /plateEl\.setAttribute\?\.\('aria-valuenow', String\(pct\)\)/);
  assert.match(block, /plateEl\.setAttribute\?\.\('aria-valuetext', `\$\{pct\}%`\)/);
  assert.match(block, /const u = reduced\.matches \? 0 : clamped \* 2 - 1;/);
  assert.match(block, /let mouseScrub = null;/);
  assert.match(block, /if\(!b \|\| b\.width <= 0\) return;/);

  // focus and keydown handlers must not gate applySeamNormalized behind reduced.matches
  const keyBlock = block.match(/ledger\.querySelectorAll\('\.specimen-plate'\)\.forEach\(plate => \{[\s\S]*?\}\);/);
  assert.ok(keyBlock, 'Expected .specimen-plate keyboard handler block');
  assert.doesNotMatch(keyBlock[0], /reduced\.matches/);
});


