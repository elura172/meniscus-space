import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appUrl = pathToFileURL(path.resolve(__dirname, '..', 'app.js')).href;

function createClassList(initial = []) {
  const classes = new Set(initial);
  return {
    add: (...names) => names.forEach(n => classes.add(n)),
    remove: (...names) => names.forEach(n => classes.delete(n)),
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
    contains: name => classes.has(name)
  };
}

function createMockElement({ id = '', classes = [], dataset = {}, attrs = {}, rect = { left: 100, top: 40, width: 80, height: 32 } } = {}) {
  const listeners = new Map();
  const attributes = new Map(Object.entries(attrs));
  const el = {
    id,
    dataset: { ...dataset },
    classList: createClassList(classes),
    style: { setProperty() {} },
    textContent: '',
    hidden: false,
    width: 0,
    height: 0,
    getAttribute: name => (attributes.has(name) ? attributes.get(name) : null),
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getBoundingClientRect: () => ({ ...rect }),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      const payload = {
        target: el,
        pointerType: 'mouse',
        preventDefault() {},
        ...event
      };
      for (const fn of listeners.get(type) || []) {
        fn(payload);
      }
    },
    closest(selector) {
      const parts = selector.split(',').map(s => s.trim());
      for (const part of parts) {
        if (part === '[data-polarity-set]' && el.dataset.polaritySet !== undefined) return el;
        if (part === '[data-wing]' && el.dataset.wing !== undefined) return el;
        if (part === '[data-wing-nav]' && el.dataset.wingNav !== undefined) return el;
        if (part === '#home-mark' && el.id === 'home-mark') return el;
        if (part === '#horizon-datum' && el.id === 'horizon-datum') return el;
        if (part === '#copy-email-btn' && el.id === 'copy-email-btn') return el;
      }
      return null;
    }
  };
  return el;
}

function createMockWebGLContext() {
  const uniforms = new Map();
  let drawCalls = 0;
  let nextLoc = 1;
  const locNames = new Map();

  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    TRIANGLE_STRIP: 8,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    deleteShader() {},
    createProgram: () => ({}),
    attachShader() {},
    bindAttribLocation() {},
    linkProgram() {},
    getProgramParameter: () => true,
    useProgram() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    getUniformLocation(_program, name) {
      const loc = nextLoc++;
      locNames.set(loc, name);
      return loc;
    },
    viewport() {},
    uniform1f(loc, v) {
      uniforms.set(locNames.get(loc), v);
    },
    uniform2f(loc, a, b) {
      uniforms.set(locNames.get(loc), [a, b]);
    },
    uniform2fv(loc, v) {
      uniforms.set(locNames.get(loc), Array.from(v));
    },
    uniform4f(loc, a, b, c, d) {
      uniforms.set(locNames.get(loc), [a, b, c, d]);
    },
    drawArrays() {
      drawCalls++;
    }
  };

  return {
    gl,
    uniforms,
    getDrawCalls: () => drawCalls,
    resetDrawCalls: () => {
      drawCalls = 0;
    }
  };
}

let importCounter = 0;

async function setupAppHarness({ reducedMotion = false } = {}) {
  const webgl = createMockWebGLContext();

  const autoBtn = createMockElement({
    classes: ['polarity-pill', 'is-selected'],
    dataset: { polaritySet: 'auto' },
    attrs: { 'aria-pressed': 'true' }
  });
  const airBtn = createMockElement({
    classes: ['polarity-pill'],
    dataset: { polaritySet: 'air' },
    attrs: { 'aria-pressed': 'false' }
  });
  const devBtn = createMockElement({
    classes: ['polarity-pill'],
    dataset: { polaritySet: 'dev' },
    attrs: { 'aria-pressed': 'false' }
  });
  const statusEl = createMockElement({ id: 'polarity-status' });
  const clockEl = createMockElement({ id: 'rail-clock' });
  const ledgerEl = createMockElement({ id: 'doorway-ledger' });

  const wingAir = createMockElement({ dataset: { wing: 'air' } });
  const wingDev = createMockElement({ dataset: { wing: 'dev' } });
  const navAir = createMockElement({ dataset: { wingNav: 'air' } });
  const navDev = createMockElement({ dataset: { wingNav: 'dev' } });

  const canvas = createMockElement({ id: 'surface' });
  canvas.getContext = () => webgl.gl;

  const docListeners = new Map();
  const winListeners = new Map();

  const documentElement = createMockElement();
  const body = createMockElement();

  const documentMock = {
    hidden: false,
    documentElement,
    body,
    activeElement: body,
    querySelector(selector) {
      if (selector === '#surface') return canvas;
      if (selector === '#doorway-ledger') return ledgerEl;
      if (selector === '#polarity-status') return statusEl;
      if (selector === '#rail-clock') return clockEl;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === '[data-polarity-set]') return [autoBtn, airBtn, devBtn];
      if (selector === '[data-wing], [data-wing-nav]') return [wingAir, wingDev, navAir, navDev];
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of docListeners.get(type) || []) {
        fn({ preventDefault() {}, ...event });
      }
    }
  };

  let reducedMatches = reducedMotion;
  const reducedListeners = [];
  const matchMediaMock = query => {
    if (query.includes('prefers-reduced-motion')) {
      return {
        get matches() {
          return reducedMatches;
        },
        addEventListener(_type, fn) {
          reducedListeners.push(fn);
        }
      };
    }
    return { matches: true, addEventListener() {} };
  };

  const rafQueue = new Map();
  let nextRafId = 1;
  let now = 1000;

  const requestAnimationFrameMock = fn => {
    const id = nextRafId++;
    rafQueue.set(id, fn);
    return id;
  };
  const cancelAnimationFrameMock = id => {
    rafQueue.delete(id);
  };

  const timers = new Map();
  let nextTimerId = 1;
  const setTimeoutMock = (fn, delay = 0) => {
    const id = nextTimerId++;
    timers.set(id, { fn, delay });
    return id;
  };
  const clearTimeoutMock = id => {
    timers.delete(id);
  };
  const setIntervalMock = () => 1;

  const windowMock = {
    devicePixelRatio: 1,
    location: { href: 'https://meniscus.space/' },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    }
  };

  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
    matchMedia: globalThis.matchMedia,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight
  };

  Object.assign(globalThis, {
    document: documentMock,
    window: windowMock,
    location: { hash: '', replace() {} },
    matchMedia: matchMediaMock,
    requestAnimationFrame: requestAnimationFrameMock,
    cancelAnimationFrame: cancelAnimationFrameMock,
    setTimeout: setTimeoutMock,
    clearTimeout: clearTimeoutMock,
    setInterval: setIntervalMock,
    innerWidth: 1280,
    innerHeight: 800
  });

  importCounter++;
  await import(`${appUrl}?case=${importCounter}`);

  function stepFrames(count = 30, dtMs = 16) {
    for (let i = 0; i < count; i++) {
      now += dtMs;
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, fn] of pending) {
        fn(now);
      }
    }
  }

  function flushTimeouts() {
    const pending = Array.from(timers.entries());
    timers.clear();
    for (const [, entry] of pending) {
      entry.fn();
    }
  }

  function clickButton(btn) {
    documentMock.activeElement = btn;
    documentMock.dispatch('click', { target: btn });
  }

  function cleanup() {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }

  return {
    autoBtn,
    airBtn,
    devBtn,
    wingAir,
    wingDev,
    navAir,
    navDev,
    statusEl,
    canvas,
    documentElement,
    documentMock,
    webgl,
    stepFrames,
    flushTimeouts,
    clickButton,
    cleanup
  };
}

function assertSelectedPill(harness, expected) {
  const map = { auto: harness.autoBtn, air: harness.airBtn, dev: harness.devBtn };
  for (const [key, btn] of Object.entries(map)) {
    const shouldBeActive = key === expected;
    assert.equal(btn.classList.contains('is-selected'), shouldBeActive, `pill ${key} .is-selected`);
    assert.equal(btn.getAttribute('aria-pressed'), shouldBeActive ? 'true' : 'false', `pill ${key} aria-pressed`);
  }
}

test('initial Auto state supports hover and focus previews without overwriting pill selection', async () => {
  const h = await setupAppHarness();
  try {
    assertSelectedPill(h, 'auto');
    assert.equal(h.documentElement.dataset.polarity, undefined);

    // Hover [data-wing="dev"]
    h.wingDev.dispatch('pointerenter', { pointerType: 'mouse' });
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'auto');

    // Leave [data-wing="dev"]
    h.wingDev.dispatch('pointerleave', { pointerType: 'mouse' });
    h.flushTimeouts();
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, undefined);
    assertSelectedPill(h, 'auto');

    // Focus [data-wing-nav="dev"]
    h.documentMock.activeElement = h.navDev;
    h.navDev.dispatch('focusin');
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'auto');

    // Blur [data-wing-nav="dev"]
    h.documentMock.activeElement = h.documentMock.body;
    h.navDev.dispatch('focusout');
    h.flushTimeouts();
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, undefined);
    assertSelectedPill(h, 'auto');
  } finally {
    h.cleanup();
  }
});

test('locking Obsidian suppresses previews and re-clicking Obsidian unlocks back to Auto', async () => {
  const h = await setupAppHarness();
  try {
    // Lock Obsidian
    h.clickButton(h.devBtn);
    h.stepFrames(25);
    assertSelectedPill(h, 'dev');
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assert.match(h.statusEl.textContent, /obsidian/i);

    // Hover and leave [data-wing="air"] must not exit Obsidian
    h.wingAir.dispatch('pointerenter', { pointerType: 'mouse' });
    h.stepFrames(20);
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    h.wingAir.dispatch('pointerleave', { pointerType: 'mouse' });
    h.flushTimeouts();
    h.stepFrames(20);
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'dev');

    // Re-clicking active Obsidian unlocks to Auto and resets eclipse/optics
    h.clickButton(h.devBtn);
    h.stepFrames(150);
    assertSelectedPill(h, 'auto');
    assert.equal(h.documentElement.dataset.polarity, undefined);
    assert.match(h.statusEl.textContent, /auto/i);
    assert.deepEqual(h.webgl.uniforms.get('uOptics'), [1.0, 1.0]);
    assert.equal(h.webgl.uniforms.get('uEclipse'), 0);

    // Previews work again after unlock
    h.wingDev.dispatch('pointerenter', { pointerType: 'mouse' });
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'auto');
  } finally {
    h.cleanup();
  }
});

test('locking Daylight suppresses previews and clicking Auto or re-clicking Daylight restores previews', async () => {
  const h = await setupAppHarness();
  try {
    // Lock Daylight
    h.clickButton(h.airBtn);
    h.stepFrames(20);
    assertSelectedPill(h, 'air');
    assert.equal(h.documentElement.dataset.polarity, undefined);
    assert.match(h.statusEl.textContent, /daylight/i);

    // Hover and focus [data-wing="dev"] are suppressed
    h.wingDev.dispatch('pointerenter', { pointerType: 'mouse' });
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, undefined);
    h.navDev.dispatch('focusin');
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, undefined);

    // Clicking Auto unlocks and restores previews
    h.clickButton(h.autoBtn);
    h.stepFrames(150);
    assertSelectedPill(h, 'auto');
    assert.match(h.statusEl.textContent, /auto/i);
    assert.deepEqual(h.webgl.uniforms.get('uOptics'), [1.0, 1.0]);

    h.wingDev.dispatch('pointerenter', { pointerType: 'mouse' });
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'auto');

    // Lock Daylight again, then re-click Daylight to unlock
    h.clickButton(h.airBtn);
    h.stepFrames(25);
    assertSelectedPill(h, 'air');
    assert.equal(h.documentElement.dataset.polarity, undefined);

    h.clickButton(h.airBtn);
    h.stepFrames(20);
    assertSelectedPill(h, 'auto');

    h.navDev.dispatch('focusin');
    h.stepFrames(25);
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'auto');
  } finally {
    h.cleanup();
  }
});

test('prefers-reduced-motion: reduce updates polarity and static draw immediately without rAF', async () => {
  const h = await setupAppHarness({ reducedMotion: true });
  try {
    assertSelectedPill(h, 'auto');
    assert.equal(h.documentElement.dataset.polarity, undefined);

    h.webgl.resetDrawCalls();
    h.clickButton(h.devBtn);
    assertSelectedPill(h, 'dev');
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assert.equal(h.webgl.uniforms.get('uEclipse'), 1);
    assert.equal(h.webgl.getDrawCalls(), 1);

    h.webgl.resetDrawCalls();
    h.clickButton(h.autoBtn);
    assertSelectedPill(h, 'auto');
    assert.equal(h.documentElement.dataset.polarity, undefined);
    assert.equal(h.webgl.uniforms.get('uEclipse'), 0);
    assert.equal(h.webgl.getDrawCalls(), 1);

    // Focus preview in Auto under reduced motion also updates immediately
    h.webgl.resetDrawCalls();
    h.wingDev.dispatch('focusin');
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'auto');
    assert.equal(h.webgl.getDrawCalls(), 1);
  } finally {
    h.cleanup();
  }
});

test('webglcontextrestored keeps dataset.polarity and #polarity-toggle aligned', async () => {
  const h = await setupAppHarness();
  try {
    // When unlocked and [data-wing="dev"] holds focus
    h.documentMock.activeElement = h.wingDev;
    h.canvas.dispatch('webglcontextlost');
    h.canvas.dispatch('webglcontextrestored');
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'auto');

    // When locked to Obsidian
    h.clickButton(h.devBtn);
    h.canvas.dispatch('webglcontextlost');
    h.canvas.dispatch('webglcontextrestored');
    assert.equal(h.documentElement.dataset.polarity, 'dev');
    assertSelectedPill(h, 'dev');
  } finally {
    h.cleanup();
  }
});
