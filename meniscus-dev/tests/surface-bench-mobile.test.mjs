import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

test('Surface Bench mobile bottom sheet markup, coarse-pointer 44x44px CSS, and sessionStorage persistence contracts', () => {
  const html = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
  const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');
  const appJs = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

  // Dismiss button inside .shader-bench-head
  assert.match(
    html,
    /<div class="shader-bench-head">[\s\S]*?id="bench-close-btn"[^>]*aria-label="Close Surface Bench"/
  );

  // Coarse-pointer >= 44px targets for .specimen-cta .text-link, #bench-reset-btn, #bench-close-btn
  assert.match(css, /@media \(pointer: coarse\)[\s\S]*?\.specimen-cta \.text-link/);
  assert.match(css, /@media \(pointer: coarse\)[\s\S]*?#bench-reset-btn,\s*#bench-close-btn[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;/);

  // Mobile <= 600px fixed bottom sheet with z-index: 40, bounded max-height, and safe-area padding
  assert.match(
    css,
    /@media \(max-width: 600px\)[\s\S]*?\.surface-bench-dock\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?bottom:\s*0;[\s\S]*?z-index:\s*40;[\s\S]*?max-height:[\s\S]*?env\(safe-area-inset-bottom\)/
  );

  // sessionStorage persistence under meniscus.dev.bench with clamping and boot restore before syncHash()
  assert.match(appJs, /const BENCH_STORAGE_KEY = 'meniscus\.dev\.bench';/);
  assert.match(appJs, /function saveBenchState\(\)/);
  assert.match(appJs, /function restoreBenchState\(\)/);
  assert.match(appJs, /sessionStorage\.setItem\(BENCH_STORAGE_KEY/);
  assert.match(appJs, /sessionStorage\.getItem\(BENCH_STORAGE_KEY\)/);
  assert.match(appJs, /Math\.max\(0\.35,\s*Math\.min\(1\.8/);
  assert.match(appJs, /Math\.max\(0\.6,\s*Math\.min\(1\.8/);
  assert.match(appJs, /restoreBenchState\(\);\s*syncHash\(\);/);
  assert.match(appJs, /#bench-close-btn/);
});
