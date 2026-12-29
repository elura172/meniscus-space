import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const css = readFileSync(path.join(pkgRoot, 'style.css'), 'utf8');

const MIN_TOUCH_TARGET = 44;
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png'
};

function resolveChromiumExecutable() {
  const explicit = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);

  for (const candidate of explicit) {
    if (existsSync(candidate)) return candidate;
  }

  const cacheRoots = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    '/opt/ms-playwright'
  ];
  for (const cacheRoot of cacheRoots) {
    if (!existsSync(cacheRoot)) continue;
    const dirs = readdirSync(cacheRoot).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const dir of dirs) {
      for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome']) {
        const bin = path.join(cacheRoot, dir, rel);
        if (existsSync(bin)) return bin;
      }
    }
  }
  return undefined;
}

async function startStaticTestServer() {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    if (pathname === '/api/config') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ schedule: { horizonDays: 60 }, sessions: [] }));
      return;
    }
    if (pathname === '/api/practitioner/bookings') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, bookings: [], waitlist: [] }));
      return;
    }
    if (pathname.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, slots: [], dates: [] }));
      return;
    }

    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const fullPath = path.resolve(pkgRoot, relPath);
    if (!fullPath.startsWith(pkgRoot + path.sep) && fullPath !== pkgRoot) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      let data = await readFile(fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      if (relPath === 'app.js') {
        data = Buffer.from(
          data.toString('utf8').replace(/^import\s+['"]number-flow['"];?\s*$/m, ''),
          'utf8'
        );
      }
      res.writeHead(200, { 'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`
  };
}

async function measureBoxes(page, selector) {
  return page.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const rect = el.getBoundingClientRect();
      return {
        id: el.id || null,
        text: (el.textContent || '').trim(),
        width: Number(rect.width.toFixed(2)),
        height: Number(rect.height.toFixed(2))
      };
    })
  );
}

async function assertNoHorizontalOverflow(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  assert.ok(
    scrollWidth <= innerWidth,
    `${label}: horizontal overflow detected (scrollWidth=${scrollWidth}px > innerWidth=${innerWidth}px)`
  );
}

test('CSS defines --touch-target-min: 44px, password base styling, and coarse-pointer 44px contract', () => {
  const rootMatch = css.match(/:root\s*\{[\s\S]*?\n\}/);
  assert.ok(rootMatch, 'Expected :root token block');
  assert.match(rootMatch[0], /--touch-target-min:\s*44px;/);

  const baseInputMatch = css.match(/input\[type="text"\][\s\S]*?textarea\s*\{[\s\S]*?\n\}/);
  assert.ok(baseInputMatch, 'Expected base form input rule');
  assert.match(baseInputMatch[0], /input\[type="password"\]/);

  const coarseMatch = css.match(/@media\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?\n\}/);
  assert.ok(coarseMatch, 'Expected @media (pointer: coarse) block');
  const coarseBlock = coarseMatch[0];
  assert.match(coarseBlock, /\.el-seed\.is-playable/);
  assert.match(coarseBlock, /\.nejang-pill/);
  assert.match(coarseBlock, /\.lha-step-btn/);
  assert.match(coarseBlock, /\.lha-day-slider/);
  assert.match(coarseBlock, /input\[type="password"\]/);
  assert.match(coarseBlock, /min-height:\s*var\(--touch-target-min\)/);
  assert.match(coarseBlock, /min-width:\s*var\(--touch-target-min\)/);
  assert.match(coarseBlock, /\.lha-day-slider::-webkit-slider-thumb[\s\S]*?width:\s*24px;[\s\S]*?height:\s*24px;[\s\S]*?margin-top:\s*-11px;/);
  assert.match(coarseBlock, /\.lha-day-slider::-moz-range-thumb[\s\S]*?width:\s*24px;[\s\S]*?height:\s*24px;/);
});

test('Playwright 390x844 coarse-pointer audit enforces >= 44x44px targets and zero horizontal overflow across all 4 views', async () => {
  const { server, baseUrl } = await startStaticTestServer();
  const executablePath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });

  try {
    const context = await browser.newContext({
      viewport: MOBILE_VIEWPORT,
      hasTouch: true,
      isMobile: true
    });
    const page = await context.newPage();

    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
        return route.continue();
      }
      return route.abort();
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#breath-toggle-btn');

    // Verify coarse-pointer media query is active under mobile touch emulation
    const isCoarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
    assert.equal(isCoarse, true, 'Expected (pointer: coarse) media query to match mobile touch context');

    // 1. Breath Pacer Studio (#breath-overlay): 5 playable tone seeds
    await page.click('#breath-toggle-btn');
    await page.waitForSelector('#breath-overlay[open]');
    await page.locator('#breath-overlay').evaluate((el) =>
      Promise.all(el.getAnimations().map((anim) => anim.finished.catch(() => {})))
    );
    const breathSeeds = await measureBoxes(page, '#breath-overlay .el-seed.is-playable');
    assert.equal(breathSeeds.length, 5, 'Expected 5 playable tone seeds in #breath-overlay');
    for (const seed of breathSeeds) {
      assert.ok(
        seed.width >= MIN_TOUCH_TARGET && seed.height >= MIN_TOUCH_TARGET,
        `#breath-overlay tone seed "${seed.text}" is ${seed.width}x${seed.height}px (expected >= 44x44px)`
      );
    }
    await assertNoHorizontalOverflow(page, '#breath-overlay');
    await page.click('#breath-close-btn');

    // 2. 1:1 Waitlist (#waitlist-1to1-panel): 9 .nejang-pill controls
    await page.goto(`${baseUrl}/#booking`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#to-step-2-btn', { state: 'visible' });
    await page.click('#to-step-2-btn');
    await page.waitForSelector('#open-waitlist-1to1-btn', { state: 'visible' });
    await page.click('#open-waitlist-1to1-btn');
    await page.waitForSelector('#waitlist-1to1-panel:not([hidden])', { state: 'visible' });
    const waitlistPills = await measureBoxes(page, '#waitlist-1to1-panel .nejang-pill');
    assert.equal(waitlistPills.length, 9, 'Expected 9 .nejang-pill controls in #waitlist-1to1-panel');
    for (const pill of waitlistPills) {
      assert.ok(
        pill.width >= MIN_TOUCH_TARGET && pill.height >= MIN_TOUCH_TARGET,
        `#waitlist-1to1-panel pill "${pill.text}" is ${pill.width}x${pill.height}px (expected >= 44x44px)`
      );
    }
    await assertNoHorizontalOverflow(page, '#waitlist-1to1-panel');

    // 3. Practice Room / Sanctuary (#sanctuary-view): 7 .nejang-pill controls, 5 tone seeds, Lunar La step buttons & slider
    await page.goto(`${baseUrl}/#sanctuary`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#sanctuary-view:not([hidden])', { state: 'visible' });

    // Open drawers 1, 3, and 4 so all sanctuary pills, tone seeds, and Lunar La controls are visible
    for (const trigId of ['#sanctuary-trig-1', '#sanctuary-trig-3', '#sanctuary-trig-4']) {
      const expanded = await page.getAttribute(trigId, 'aria-expanded');
      if (expanded !== 'true') {
        await page.click(trigId);
      }
    }
    await page.waitForSelector('#lha-day-slider', { state: 'visible' });

    const sanctuaryPills = await measureBoxes(page, '#sanctuary-view .nejang-pill');
    assert.equal(sanctuaryPills.length, 7, 'Expected 7 .nejang-pill controls in #sanctuary-view');
    for (const pill of sanctuaryPills) {
      assert.ok(
        pill.width >= MIN_TOUCH_TARGET && pill.height >= MIN_TOUCH_TARGET,
        `#sanctuary-view pill "${pill.text}" is ${pill.width}x${pill.height}px (expected >= 44x44px)`
      );
    }

    const sanctuarySeeds = await measureBoxes(page, '#sanctuary-view .el-seed.is-playable');
    assert.equal(sanctuarySeeds.length, 5, 'Expected 5 playable tone seeds in #sanctuary-view');
    for (const seed of sanctuarySeeds) {
      assert.ok(
        seed.width >= MIN_TOUCH_TARGET && seed.height >= MIN_TOUCH_TARGET,
        `#sanctuary-view tone seed "${seed.text}" is ${seed.width}x${seed.height}px (expected >= 44x44px)`
      );
    }

    const [prevBtn] = await measureBoxes(page, '#lha-prev-btn');
    const [nextBtn] = await measureBoxes(page, '#lha-next-btn');
    const [slider] = await measureBoxes(page, '#lha-day-slider');
    assert.ok(
      prevBtn.width >= MIN_TOUCH_TARGET && prevBtn.height >= MIN_TOUCH_TARGET,
      `#lha-prev-btn is ${prevBtn.width}x${prevBtn.height}px (expected >= 44x44px)`
    );
    assert.ok(
      nextBtn.width >= MIN_TOUCH_TARGET && nextBtn.height >= MIN_TOUCH_TARGET,
      `#lha-next-btn is ${nextBtn.width}x${nextBtn.height}px (expected >= 44x44px)`
    );
    assert.ok(
      slider.height >= MIN_TOUCH_TARGET && slider.width >= 120,
      `#lha-day-slider is ${slider.width}x${slider.height}px (expected >= 120x44px)`
    );
    await assertNoHorizontalOverflow(page, '#sanctuary-view');

    // 4. Practitioner View (#practitioner-view): #prac-secret-input and 4 .nejang-pill tabs
    await page.goto(`${baseUrl}/#practitioner`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#prac-secret-input', { state: 'visible' });

    const [secretBox] = await measureBoxes(page, '#prac-secret-input');
    assert.ok(
      secretBox.width >= MIN_TOUCH_TARGET && secretBox.height >= MIN_TOUCH_TARGET,
      `#prac-secret-input is ${secretBox.width}x${secretBox.height}px (expected >= 44x44px)`
    );
    const secretStyle = await page.locator('#prac-secret-input').evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        borderTopWidth: cs.borderTopWidth,
        borderBottomWidth: cs.borderBottomWidth,
        paddingLeft: cs.paddingLeft,
        paddingTop: cs.paddingTop
      };
    });
    assert.equal(secretStyle.borderTopWidth, '0px', '#prac-secret-input should share frameless top border');
    assert.equal(secretStyle.borderBottomWidth, '1px', '#prac-secret-input should share 1px bottom border');
    assert.notEqual(secretStyle.paddingLeft, '0px', '#prac-secret-input should receive base horizontal padding');
    await assertNoHorizontalOverflow(page, '#practitioner-view (auth)');

    // Unlock practitioner queue using stubbed API and check all 4 status tabs
    await page.fill('#prac-secret-input', 'test-passcode');
    await page.click('#prac-unlock-btn');
    await page.waitForSelector('#prac-queue-wrap:not([hidden])', { state: 'visible' });

    const pracTabs = await measureBoxes(page, '#practitioner-view .nejang-pill');
    assert.equal(pracTabs.length, 4, 'Expected 4 .nejang-pill tabs in #practitioner-view');
    for (const tab of pracTabs) {
      assert.ok(
        tab.width >= MIN_TOUCH_TARGET && tab.height >= MIN_TOUCH_TARGET,
        `#practitioner-view tab "${tab.text}" is ${tab.width}x${tab.height}px (expected >= 44x44px)`
      );
    }
    await assertNoHorizontalOverflow(page, '#practitioner-view (queue)');

    await context.close();

    // 5. Desktop fine-pointer guard (1280x800): compact density preserved outside @media (pointer: coarse)
    const desktopCtx = await browser.newContext({
      viewport: DESKTOP_VIEWPORT,
      hasTouch: false,
      isMobile: false
    });
    const desktopPage = await desktopCtx.newPage();
    await desktopPage.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
        return route.continue();
      }
      return route.abort();
    });

    await desktopPage.goto(`${baseUrl}/#sanctuary`, { waitUntil: 'domcontentloaded' });
    await desktopPage.waitForSelector('#sanctuary-view:not([hidden])', { state: 'visible' });
    const desktopIsCoarse = await desktopPage.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
    assert.equal(desktopIsCoarse, false, 'Expected desktop viewport to match fine pointer');

    for (const trigId of ['#sanctuary-trig-3', '#sanctuary-trig-4']) {
      if ((await desktopPage.getAttribute(trigId, 'aria-expanded')) !== 'true') {
        await desktopPage.click(trigId);
      }
    }
    await desktopPage.waitForSelector('#lha-day-slider', { state: 'visible' });

    const [deskPrev] = await measureBoxes(desktopPage, '#lha-prev-btn');
    const [deskSlider] = await measureBoxes(desktopPage, '#lha-day-slider');
    const [deskSeed] = await measureBoxes(desktopPage, '#sanctuary-view .el-seed.is-playable');
    const [deskPill] = await measureBoxes(desktopPage, '#sanctuary-panel-3 .nejang-pill');

    assert.ok(deskPrev.width < 44 && deskPrev.height < 44, `Desktop #lha-prev-btn should stay compact, got ${deskPrev.width}x${deskPrev.height}`);
    assert.ok(deskSlider.height < 44, `Desktop #lha-day-slider should stay compact, got height ${deskSlider.height}`);
    assert.ok(deskSeed.height < 44, `Desktop .el-seed.is-playable should stay compact, got height ${deskSeed.height}`);
    assert.ok(deskPill.height < 44, `Desktop .nejang-pill should stay compact, got height ${deskPill.height}`);

    await desktopCtx.close();
  } finally {
    await browser.close();
    server.close();
  }
});
