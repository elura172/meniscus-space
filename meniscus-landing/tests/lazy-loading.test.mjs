import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const indexHtml = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
const appJsSource = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

function createMockElement(tagName = 'div', id = '') {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    hidden: false,
    inert: false,
    disabled: false,
    value: '',
    textContent: '',
    innerHTML: '',
    style: {},
    dataset: {},
    tabIndex: 0,
    scrollHeight: 0,
    scrollTop: 0,
    offsetParent: null,
    classList: {
      add: (...names) => {
        names.forEach((n) => {
          classes.add(n);
        });
      },
      remove: (...names) => {
        names.forEach((n) => {
          classes.delete(n);
        });
      },
      toggle: (name, force) => {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains: (name) => classes.has(name)
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: (k) => attrs.delete(k),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: (event) => {
      const handlers = listeners.get(event.type) || [];
      for (const fn of handlers)
        fn({ currentTarget: el, target: el, preventDefault() {}, ...event });
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    appendChild: (child) => child,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 100,
      height: 40,
      right: 100,
      bottom: 40
    }),
    focus: () => {},
    getContext: () => null
  };
  return el;
}

function bootLandingApp({
  url = 'https://air.meniscus.space/',
  localStorageData = {},
  fetchImpl = null
} = {}) {
  const parsedUrl = new URL(url);
  const requests = [];

  const elementsById = new Map();
  const ensureEl = (id, tag = 'div') => {
    if (!elementsById.has(id)) elementsById.set(id, createMockElement(tag, id));
    return elementsById.get(id);
  };

  // Pre-seed key DOM nodes queried by app.js during boot & view activation
  [
    'surface',
    'booking-flow',
    'booking-view',
    'sanctuary-view',
    'sessions-view',
    'practice-view',
    'nejang-matrix-wrapper',
    'nejang-rx-section',
    'nejang-rx-grid',
    'inquiry-matrix-wrapper',
    'inquiry-rx-section',
    'inquiry-rx-grid',
    'inquiry-matrix-feed',
    'inquiry-matrix-id-status',
    'inquiry-refresh-thread-btn',
    'manage-ledger-item',
    'manage-portal-wrapper',
    'payment-status',
    'step-4-label',
    'submit-intake-btn',
    'confirm-payment-btn'
  ].forEach((id) => {
    ensureEl(id);
  });

  const storageMap = new Map(Object.entries(localStorageData));
  const sessionMap = new Map();
  const makeStorage = (map) => ({
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  });

  const windowListeners = new Map();
  const docBody = createMockElement('body');
  const docHead = createMockElement('head');

  const locationObj = {
    origin: parsedUrl.origin,
    pathname: parsedUrl.pathname,
    search: parsedUrl.search,
    hash: parsedUrl.hash,
    href: parsedUrl.href
  };

  const historyObj = {
    state: null,
    pushState: (state, _title, nextUrl) => {
      historyObj.state = state;
      const resolved = new URL(nextUrl, locationObj.origin);
      locationObj.pathname = resolved.pathname;
      locationObj.search = resolved.search;
      locationObj.hash = resolved.hash;
      locationObj.href = resolved.href;
    },
    replaceState: (state, _title, nextUrl) => {
      historyObj.state = state;
      const resolved = new URL(nextUrl, locationObj.origin);
      locationObj.pathname = resolved.pathname;
      locationObj.search = resolved.search;
      locationObj.hash = resolved.hash;
      locationObj.href = resolved.href;
    },
    back: () => {}
  };

  const mockFetch = async (input, init = {}) => {
    const reqUrl = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    const headers = init.headers || {};
    requests.push({ url: reqUrl, method, headers });

    if (fetchImpl) return fetchImpl(reqUrl, init);

    if (reqUrl.startsWith('/api/config')) {
      return new Response(
        JSON.stringify({
          payment: { mode: 'request' },
          matrix: { mode: 'matrix_live' }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (reqUrl.startsWith('/api/matrix/sanctuary')) {
      return new Response(
        JSON.stringify({
          thread: { bridgeMode: 'matrix_live' },
          pinnedPrescriptions: [],
          messages: []
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (reqUrl.startsWith('/api/matrix/thread')) {
      return new Response(
        JSON.stringify({
          thread: { bridgeMode: 'matrix_live' },
          pinnedPrescriptions: [],
          messages: []
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (reqUrl.startsWith('/api/bookings/manage')) {
      return new Response(
        JSON.stringify({
          booking: { id: 'bk_1', status: 'confirmed', referenceCode: 'MN-1' },
          matrix: null
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (reqUrl.startsWith('/api/bookings/confirm')) {
      return new Response(
        JSON.stringify({
          booking: { id: 'bk_1', status: 'confirmed', referenceCode: 'MN-1' }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const documentObj = {
    title: '',
    body: docBody,
    head: docHead,
    documentElement: createMockElement('html'),
    hidden: false,
    activeElement: null,
    fonts: { ready: Promise.resolve() },
    querySelector: (sel) => {
      if (
        typeof sel === 'string' &&
        sel.startsWith('#') &&
        !sel.includes(' ')
      ) {
        return elementsById.get(sel.slice(1)) || null;
      }
      return null;
    },
    querySelectorAll: () => [],
    createElement: (tag) => createMockElement(tag),
    addEventListener: () => {}
  };

  const windowObj = {
    location: locationObj,
    history: historyObj,
    document: documentObj,
    localStorage: makeStorage(storageMap),
    sessionStorage: makeStorage(sessionMap),
    fetch: mockFetch,
    URL,
    URLSearchParams,
    Headers,
    Response,
    Intl,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    JSON,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    HTMLElement: class HTMLElement {},
    matchMedia: () => ({ matches: true, addEventListener: () => {} }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    performance: { now: () => 0 },
    console: { info: () => {}, warn: () => {}, error: () => {}, log: () => {} },
    addEventListener: (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    dispatchEvent: (event) => {
      const handlers = windowListeners.get(event.type) || [];
      for (const fn of handlers) fn(event);
    }
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.globalThis = windowObj;

  // Strip the two browser ESM imports at the top of app.js so we can execute it in vm
  const runnableSource = appJsSource
    .replace(/^import\s+['"]number-flow['"];?\s*$/m, '')
    .replace(
      /^import\s+\{\s*fragment\s*\}\s+from\s+['"]\.\/meniscus-shader\.js['"];?\s*$/m,
      'const fragment = "";'
    );

  const context = vm.createContext(windowObj);
  vm.runInContext(runnableSource, context, {
    filename: 'meniscus-landing/app.js'
  });

  return {
    window: windowObj,
    requests,
    elementsById,
    navigateHash(nextHash) {
      locationObj.hash = nextHash;
      windowObj.dispatchEvent({ type: 'hashchange' });
    }
  };
}

test('index.html does not preload unused practice.config.js and keeps hidden views hidden', () => {
  assert.equal(
    indexHtml.includes('practice.config.js'),
    false,
    'index.html must not reference or preload practice.config.js'
  );
  assert.match(indexHtml, /<section[^>]*id="booking-view"[^>]*hidden/);
  assert.match(indexHtml, /<section[^>]*id="sanctuary-view"[^>]*hidden/);
});

test('Root landing / fires zero hidden-view API requests (with and without saved inquiry token)', async () => {
  const withoutToken = bootLandingApp({ url: 'https://air.meniscus.space/' });
  await Promise.resolve();
  assert.deepEqual(withoutToken.requests, []);

  const withToken = bootLandingApp({
    url: 'https://air.meniscus.space/',
    localStorageData: { 'meniscus.inquiry_token': 'saved_inq_tok_1' }
  });
  await Promise.resolve();
  assert.deepEqual(withToken.requests, []);
});

test('Navigating to #booking and #sanctuary lazy-loads once and deduplicates repeated switches', async () => {
  const app = bootLandingApp({
    url: 'https://air.meniscus.space/',
    localStorageData: { 'meniscus.inquiry_token': 'saved_inq_tok_2' }
  });

  // First activation of #booking -> /api/config + saved inquiry thread once each
  app.navigateHash('#booking');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(app.requests.filter((r) => r.url === '/api/config').length, 1);
  assert.equal(
    app.requests.filter((r) => r.url === '/api/matrix/thread?channel=inquiry')
      .length,
    1
  );
  assert.equal(
    app.requests.filter((r) => r.url === '/api/matrix/sanctuary').length,
    0
  );

  // Repeated switches to #sessions -> #contact -> #booking do not re-fetch
  app.navigateHash('#sessions');
  app.navigateHash('#contact');
  app.navigateHash('#booking');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(app.requests.filter((r) => r.url === '/api/config').length, 1);
  assert.equal(
    app.requests.filter((r) => r.url === '/api/matrix/thread?channel=inquiry')
      .length,
    1
  );

  // Manual refresh button bypasses one-time boot guard
  app.elementsById
    .get('inquiry-refresh-thread-btn')
    .dispatchEvent({ type: 'click' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    app.requests.filter((r) => r.url === '/api/matrix/thread?channel=inquiry')
      .length,
    2
  );

  // First activation of #sanctuary (via #nejang alias) -> /api/matrix/sanctuary once
  app.navigateHash('#nejang');
  app.navigateHash('#sessions');
  app.navigateHash('#sanctuary');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    app.requests.filter((r) => r.url === '/api/matrix/sanctuary').length,
    1
  );
});

test('Deep link #inquiry?token=... skips saved localStorage inquiry fetch (no duplicate thread request)', async () => {
  const app = bootLandingApp({
    url: 'https://air.meniscus.space/#inquiry?token=explicit_tok_99',
    localStorageData: { 'meniscus.inquiry_token': 'stale_saved_tok_1' }
  });
  await new Promise((r) => setTimeout(r, 10));

  const configCalls = app.requests.filter((r) => r.url === '/api/config');
  const threadCalls = app.requests.filter(
    (r) => r.url === '/api/matrix/thread?channel=inquiry'
  );
  const sanctuaryCalls = app.requests.filter(
    (r) => r.url === '/api/matrix/sanctuary'
  );

  assert.equal(configCalls.length, 1);
  assert.equal(
    threadCalls.length,
    1,
    'Expected exactly one inquiry thread fetch for #inquiry?token=...'
  );
  assert.equal(threadCalls[0].headers.Authorization, 'Bearer explicit_tok_99');
  assert.equal(sanctuaryCalls.length, 0);
});

test('Deep link #manage?token=... and Stripe redirect hydrate booking without duplicate config fetches', async () => {
  const manageApp = bootLandingApp({
    url: 'https://air.meniscus.space/#manage?token=manage_tok_42'
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    manageApp.requests.filter((r) => r.url === '/api/config').length,
    1
  );
  assert.equal(
    manageApp.requests.filter((r) => r.url === '/api/bookings/manage').length,
    1
  );
  assert.equal(
    manageApp.requests.filter((r) => r.url === '/api/matrix/sanctuary').length,
    0
  );

  const stripeApp = bootLandingApp({
    url: 'https://air.meniscus.space/?booking_id=bk_77&manage_token=mt_77&payment_intent=pi_77',
    localStorageData: { 'meniscus.inquiry_token': 'saved_inq_stripe' }
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    stripeApp.requests.filter((r) => r.url === '/api/config').length,
    1
  );
  assert.equal(
    stripeApp.requests.filter((r) => r.url === '/api/bookings/confirm').length,
    1
  );
  assert.equal(
    stripeApp.requests.filter(
      (r) => r.url === '/api/matrix/thread?channel=inquiry'
    ).length,
    1
  );
  assert.equal(
    stripeApp.requests.filter((r) => r.url === '/api/matrix/sanctuary').length,
    0
  );
});

test('In-flight promise deduplication prevents duplicate concurrent inquiry refreshes', async () => {
  let resolveFetch;
  const app = bootLandingApp({
    url: 'https://air.meniscus.space/#booking',
    localStorageData: { 'meniscus.inquiry_token': 'dedup_tok_1' },
    fetchImpl: (reqUrl) => {
      if (reqUrl.startsWith('/api/matrix/thread')) {
        return new Promise((resolve) => {
          resolveFetch = () =>
            resolve(
              new Response(
                JSON.stringify({
                  thread: { bridgeMode: 'matrix_live' },
                  pinnedPrescriptions: [],
                  messages: []
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
              )
            );
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            payment: { mode: 'request' },
            matrix: { mode: 'matrix_live' }
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }
        )
      );
    }
  });

  // Trigger two rapid manual refreshes while the initial inquiry request is still in-flight
  const refreshBtn = app.elementsById.get('inquiry-refresh-thread-btn');
  refreshBtn.dispatchEvent({ type: 'click' });
  refreshBtn.dispatchEvent({ type: 'click' });
  assert.equal(
    app.requests.filter((r) => r.url === '/api/matrix/thread?channel=inquiry')
      .length,
    1
  );

  // Once settled, a subsequent manual refresh triggers a fresh request
  resolveFetch();
  await new Promise((r) => setTimeout(r, 10));
  refreshBtn.dispatchEvent({ type: 'click' });
  assert.equal(
    app.requests.filter((r) => r.url === '/api/matrix/thread?channel=inquiry')
      .length,
    2
  );
});
