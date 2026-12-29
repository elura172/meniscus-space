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

test('index.html and style.css expose Step III conflict banner, Step IV expired-hold recovery panel, and #brief-form inline errors', () => {
  // Step III 409 conflict recovery banner
  assert.match(html, /id="intake-conflict-banner"[^>]*role="alert"[^>]*hidden/);
  assert.match(html, /id="intake-conflict-message"/);
  assert.match(html, /id="intake-conflict-reselect-btn"/);

  // Step IV expired-hold recovery panel matching Stitch design
  assert.match(html, /id="hold-countdown-expired"[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
  assert.match(html, /Hold expired · 00:00/);
  assert.match(html, /id="hold-expired-reselect-btn"[^>]*hidden/);

  // #brief-form inline error containers
  assert.match(html, /id="brief-email"[\s\S]*?<span class="field-error" id="brief-email-error" hidden><\/span>/);
  assert.match(html, /id="brief-note"[\s\S]*?<span class="field-error" id="brief-note-error" hidden><\/span>/);

  // Recovery panel styles
  assert.match(css, /\.hold-countdown-bar\.is-expired\s*\{/);
  assert.match(css, /\.hold-expired-kicker\s*\{/);
  assert.match(css, /\.hold-expired-desc\s*\{/);
  assert.match(css, /\.intake-conflict-banner\s*\{/);
});

test('app.js implements unified booking hold state machine, pagehide release, expiry cleanup, and 409 conflict recovery', () => {
  // Explicit hold controller states
  assert.match(appJs, /function createBookingHoldController\(\)/);
  assert.match(appJs, /state\s*=\s*'idle'/);
  assert.match(appJs, /state\s*=\s*'held'/);
  assert.match(appJs, /state\s*=\s*'expired'/);
  assert.match(appJs, /state\s*=\s*'confirmed'/);

  // Window pagehide listener releases only when held
  assert.match(appJs, /window\.addEventListener\('pagehide',\s*\(\)\s*=>\s*\{[\s\S]*?holdController\.getState\(\)\s*===\s*'held'[\s\S]*?releaseActiveHold\(\)/);

  // Expiry unmounts Stripe element, hides payment controls, clears activeHold, and disables confirm button
  assert.match(appJs, /function expireHold\(\)\s*\{[\s\S]*?state\s*=\s*'expired';[\s\S]*?activeHold\s*=\s*null;[\s\S]*?clearAvailabilityCache\(\);[\s\S]*?unmountStripeElement\(\);[\s\S]*?hidePaymentControls\(\);/);
  assert.match(appJs, /function hidePaymentControls\(\)\s*\{[\s\S]*?paymentMethodBar\.hidden\s*=\s*true;[\s\S]*?stripeShell\.hidden\s*=\s*true;[\s\S]*?sandboxShell\.hidden\s*=\s*true;/);

  // Skipping /api/bookings/release when state !== 'held' (e.g. expired)
  assert.match(appJs, /function releaseHold\(\)\s*\{[\s\S]*?if\(state !== 'held' \|\| !activeHold\?\.bookingId \|\| !activeHold\?\.manageToken\)/);
  assert.match(appJs, /else if\(holdController\.getState\(\)\s*===\s*'expired'\)\s*\{\s*holdController\.resetToIdle\(\);/);

  // 409 conflict clears availabilityCache, resets slot selection, and opens Step II with forceRefresh: true
  assert.match(appJs, /if\(res\.status === 409\)\s*\{[\s\S]*?clearAvailabilityCache\(\);[\s\S]*?bookingCalendar\.resetSelection\(\);[\s\S]*?showIntakeConflictBanner\(/);
  assert.match(appJs, /bookingCalendar\.loadMonth\(\{\s*forceRefresh\s*\}\)/);
  assert.match(appJs, /goToStep\(2,\s*\{\s*moveFocus:\s*true,\s*forceRefresh:\s*true\s*\}\)/);
});

test('app.js uses shared createFormValidator for both #brief-form and #intake-form', () => {
  assert.match(appJs, /function createFormValidator\(/);
  assert.match(appJs, /const briefValidator\s*=\s*createFormValidator\(/);
  assert.match(appJs, /const intakeValidator\s*=\s*createFormValidator\(/);
  assert.match(appJs, /briefEmailErrorEl\s*=\s*document\.querySelector\('#brief-email-error'\)/);
  assert.match(appJs, /email && !isValidEmailAddress\(email\)/);
});
