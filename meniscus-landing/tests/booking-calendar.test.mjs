import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');
const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

test('CSS preserves high-contrast selected calendar dates on hover and focus and dims disabled actions', () => {
  // Selected calendar days must preserve paper text on cerulean across hover and focus states
  assert.match(css, /\.cal-day\.is-available:not\(\.is-selected\):hover\s*\{/);
  assert.match(
    css,
    /\.cal-day\.is-selected,\s*\.cal-day\.is-available\.is-selected:hover,\s*\.cal-day\.is-selected:hover,\s*\.cal-day\.is-selected:focus,\s*\.cal-day\.is-selected:focus-visible\s*\{[^}]*background:\s*var\(--cerulean\);[^}]*color:\s*var\(--paper\);/s
  );

  // .note-action and .note-release disabled styling comes after .note-release and disables hover/active highlight
  const releaseIdx = css.indexOf('.note-release {');
  const disabledIdx = css.indexOf('.note-action:disabled,');
  assert.ok(
    releaseIdx !== -1 && disabledIdx > releaseIdx,
    '.note-action:disabled must follow .note-release'
  );
  assert.match(
    css,
    /\.note-action:disabled,\s*\.note-release:disabled\s*\{[^}]*opacity:\s*0\.\d+;[^}]*color:\s*var\(--muted\);[^}]*cursor:\s*default;[^}]*text-decoration:\s*none;/s
  );
  assert.match(css, /\.note-action:hover:not\(:disabled\)\s*\{/);
  assert.match(css, /\.note-action:active:not\(:disabled\),/);

  // .cal-nav-btn disabled styling
  assert.match(
    css,
    /\.cal-nav-btn:disabled\s*\{[^}]*opacity:\s*0\.\d+;[^}]*color:\s*var\(--muted\);[^}]*cursor:\s*default;/s
  );

  // Loading and inline recovery block styles exist
  assert.match(css, /\.cal-sheet\.is-loading \.cal-days\s*\{/);
  assert.match(css, /\.slot-recovery\s*\{/);
  assert.match(css, /\.slot-recovery-actions\s*\{/);
});

test('HTML includes inline slot recovery containers and default disabled previous-month buttons', () => {
  assert.match(html, /id="cal-prev-btn"[^>]*disabled/);
  assert.match(html, /id="manage-cal-prev"[^>]*disabled/);
  assert.match(html, /id="slot-recovery"[^>]*hidden/);
  assert.match(html, /id="manage-slot-recovery"[^>]*hidden/);
  assert.match(html, /id="step2-status"[^>]*aria-live="polite"/);
  assert.match(html, /id="manage-status"[^>]*aria-live="polite"/);
});

test('app.js unifies booking and reschedule calendars via shared controller and centralizes step eligibility', () => {
  // Single shared controller factory used for both Booking Step II and Self-Serve Rescheduling
  const factoryCalls =
    appJs.match(/=\s*createAvailabilityCalendarController\s*\(/g) || [];
  assert.equal(
    factoryCalls.length,
    2,
    'Expected createAvailabilityCalendarController to be instantiated twice (booking + reschedule)'
  );
  assert.equal(
    appJs.includes('function loadMonthAvailability'),
    false,
    'Legacy duplicated loadMonthAvailability should be removed'
  );
  assert.equal(
    appJs.includes('function loadReschedMonth'),
    false,
    'Legacy duplicated loadReschedMonth should be removed'
  );

  // Explicit state tracking and AbortController cancellation
  assert.match(appJs, /state\s*=\s*'loading'/);
  assert.match(appJs, /state\s*=\s*hasOpenings\s*\?\s*'ready'\s*:\s*'empty'/);
  assert.match(appJs, /state\s*=\s*'error'/);
  assert.match(appJs, /abortCtrl\?\.abort\(\)/);
  assert.match(appJs, /data-cal-retry|dataset\.calRetry/);
  assert.match(appJs, /data-cal-next-month|dataset\.calNextMonth/);

  // Centralized step-eligibility state machine and goToStep guards
  assert.match(appJs, /function syncBookingStepState\(\)/);
  assert.match(appJs, /if\s*\(stepNum === 3 && !eligible\[3\]\) return false;/);
  assert.match(
    appJs,
    /if\s*\(stepNum === 4 && !eligible\[4\] && !allowRedirectConfirm\) return false;/
  );
});
