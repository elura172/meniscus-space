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

test('Wave 4 opaline glass surfaces, cotton password input, focus restoration, and practitioner tablist keyboard navigation', () => {
  // Base cotton field selector includes input[type="password"]
  assert.match(css, /input\[type="number"\],\s*input\[type="password"\],\s*textarea\s*\{/);

  // Wave 4 containers share opaline glass tokens, stageReveal animation, and @supports backdrop-filter
  assert.match(css, /\.waitlist-1to1-panel,\s*\.screening-fieldset,\s*\.session-prep-card,\s*\.prac-card\s*\{[\s\S]*border:\s*1px solid var\(--glass-rim-side\);[\s\S]*border-top-color:\s*var\(--glass-rim-top\);[\s\S]*background:\s*var\(--glass-fill-solid\);[\s\S]*box-shadow:\s*var\(--glass-shadow\);[\s\S]*animation:\s*stageReveal/);
  assert.match(css, /@supports \(backdrop-filter: blur\(1px\)\)\s*\{\s*\.waitlist-1to1-panel,\s*\.screening-fieldset,\s*\.session-prep-card,\s*\.prac-card\s*\{[\s\S]*background:\s*var\(--glass-fill\);[\s\S]*backdrop-filter:\s*blur\(12px\) saturate\(116%\);/);

  // Accessibility media fallbacks: reduced-motion, reduced-transparency, prefers-contrast, forced-colors
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)[\s\S]*\.waitlist-1to1-panel,[\s\S]*\.screening-fieldset,[\s\S]*\.session-prep-card,[\s\S]*\.prac-card/);
  assert.match(css, /@media \(prefers-contrast: more\)[\s\S]*\.waitlist-1to1-panel,[\s\S]*\.screening-fieldset,[\s\S]*\.session-prep-card,[\s\S]*\.prac-card/);
  assert.match(css, /@media \(forced-colors: active\)\s*\{\s*\.waitlist-1to1-panel,\s*\.screening-fieldset,\s*\.session-prep-card,\s*\.prac-card\s*\{[\s\S]*background:\s*Canvas;[\s\S]*color:\s*CanvasText;[\s\S]*border:\s*1px solid ButtonBorder;/);

  // Waitlist close restores focus to #open-waitlist-1to1-btn
  assert.match(appJs, /waitlistCloseBtn\?\.addEventListener\('click',\s*\(\)\s*=>\s*\{[\s\S]*waitlistPanel\.hidden = true;[\s\S]*openWaitlistBtn\?\.focus\(\);/);

  // Practitioner status tabs expose roving tabindex and ArrowLeft/ArrowRight/Home/End navigation
  assert.match(html, /role="tab" aria-selected="true" tabindex="0" data-prac-tab="pending_approval"/);
  assert.match(html, /role="tab" aria-selected="false" tabindex="-1" data-prac-tab="confirmed"/);
  assert.match(appJs, /const pracTabsEl = document\.querySelector\('#prac-status-tabs'\)/);
  assert.match(appJs, /t\.tabIndex = active \? 0 : -1;/);
  assert.match(appJs, /event\.key === 'ArrowRight'[\s\S]*event\.key === 'ArrowLeft'[\s\S]*event\.key === 'Home'[\s\S]*event\.key === 'End'/);
});

