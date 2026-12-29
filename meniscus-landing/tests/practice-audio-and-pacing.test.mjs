import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const indexHtml = readFileSync(path.join(pkgRoot, 'index.html'), 'utf8');
const appJsSource = readFileSync(path.join(pkgRoot, 'app.js'), 'utf8');

const BREATH_RING_CIRCUMFERENCE = 2 * Math.PI * 64;

function createMockElement(tagName = 'div', id = '', { dataset = {}, classes = [] } = {}) {
  const attrs = new Map();
  const classSet = new Set(classes);
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    open: false,
    hidden: false,
    inert: false,
    disabled: false,
    value: '',
    textContent: '',
    innerHTML: '',
    style: {},
    dataset: { ...dataset },
    tabIndex: 0,
    scrollHeight: 0,
    scrollTop: 0,
    offsetParent: null,
    classList: {
      add: (...names) => names.forEach(n => classSet.add(n)),
      remove: (...names) => names.forEach(n => classSet.delete(n)),
      toggle: (name, force) => {
        if (force === undefined) {
          if (classSet.has(name)) {
            classSet.delete(name);
            return false;
          }
          classSet.add(name);
          return true;
        }
        if (force) classSet.add(name);
        else classSet.delete(name);
        return Boolean(force);
      },
      contains: name => classSet.has(name)
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: k => attrs.delete(k),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: event => {
      const handlers = listeners.get(event.type) || [];
      for (const fn of handlers) fn({ currentTarget: el, target: el, preventDefault() {}, ...event });
    },
    showModal: () => { el.open = true; },
    close: () => { el.open = false; },
    contains: () => false,
    getClientRects: () => [{ width: 100, height: 40 }],
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: selector => {
      if (selector === `#${el.id}` && el.id) return el;
      if (selector === '[data-breath-tone]' && el.dataset.breathTone !== undefined) return el;
      if (selector === '[data-breath-cadence]' && el.dataset.breathCadence !== undefined) return el;
      if (selector === '[data-tone-seed]' && el.dataset.toneSeed !== undefined) return el;
      return null;
    },
    appendChild: child => child,
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 120, height: 40, right: 220, bottom: 140 }),
    focus: () => {},
    getContext: () => null
  };
  return el;
}

function createAudioHarness() {
  const contexts = [];
  class MockAudioParam {
    constructor(initial = 0) {
      this.value = initial;
      this.calls = [];
    }
    setValueAtTime(val, t) {
      this.value = val;
      this.calls.push({ op: 'setValueAtTime', val, t });
    }
    linearRampToValueAtTime(val, t) {
      this.value = val;
      this.calls.push({ op: 'linearRampToValueAtTime', val, t });
    }
    exponentialRampToValueAtTime(val, t) {
      this.value = val;
      this.calls.push({ op: 'exponentialRampToValueAtTime', val, t });
    }
    cancelScheduledValues(t) {
      this.calls.push({ op: 'cancelScheduledValues', t });
    }
  }

  class MockAudioContext {
    constructor() {
      this.currentTime = 1.0;
      this.state = 'suspended';
      this.destination = { kind: 'destination' };
      this.resumeCalls = 0;
      this.gains = [];
      this.filters = [];
      this.oscillators = [];
      contexts.push(this);
    }
    resume() {
      this.resumeCalls++;
      this.state = 'running';
      return Promise.resolve();
    }
    createGain() {
      const node = {
        kind: 'gain',
        gain: new MockAudioParam(1),
        connections: [],
        disconnected: false,
        connect(dest) { this.connections.push(dest); },
        disconnect() { this.disconnected = true; }
      };
      this.gains.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = {
        kind: 'filter',
        type: 'lowpass',
        frequency: new MockAudioParam(350),
        Q: new MockAudioParam(1),
        connections: [],
        disconnected: false,
        connect(dest) { this.connections.push(dest); },
        disconnect() { this.disconnected = true; }
      };
      this.filters.push(node);
      return node;
    }
    createOscillator() {
      const node = {
        kind: 'oscillator',
        type: 'sine',
        frequency: new MockAudioParam(440),
        connections: [],
        startedAt: null,
        stoppedAt: null,
        stopCount: 0,
        connect(dest) { this.connections.push(dest); },
        start(t = 0) { this.startedAt = t; },
        stop(t = 0) {
          this.stopCount++;
          this.stoppedAt = t;
        }
      };
      this.oscillators.push(node);
      return node;
    }
  }

  return { MockAudioContext, contexts };
}

function bootPracticeApp({ reducedMotion = false, initialWallMs = 1_700_000_000_000 } = {}) {
  let perfNowMs = 1000;
  let wallNowMs = initialWallMs;
  let nextTimerId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  const rafs = new Map();
  let nextRafId = 1;

  const audio = createAudioHarness();
  const elementsById = new Map();
  const ensureEl = (id, tag = 'div', opts = {}) => {
    if (!elementsById.has(id)) elementsById.set(id, createMockElement(tag, id, opts));
    return elementsById.get(id);
  };

  [
    'surface',
    'booking-flow',
    'booking-view',
    'sanctuary-view',
    'sessions-view',
    'practice-view',
    'breath-overlay',
    'breath-toggle-btn',
    'breath-close-btn',
    'breath-sound-btn',
    'breath-vessel',
    'breath-ring-live',
    'breath-phase-label',
    'breath-count-label',
    'breath-cycle-label',
    'nejang-abodes-ledger',
    'nejang-timer-start',
    'nejang-timer-reset',
    'nejang-timer-chime',
    'nejang-timer-status',
    'nejang-timer-live',
    'nejang-timer-ring-progress',
    'nejang-timer-min-flow',
    'nejang-timer-sec-flow'
  ].forEach(id => ensureEl(id));

  const breathCadenceChips = ['settling', 'box', 'coherence'].map(c =>
    createMockElement('button', '', {
      dataset: { breathCadence: c },
      classes: c === 'settling' ? ['breath-chip', 'is-selected'] : ['breath-chip']
    })
  );

  const breathToneChips = ['auto', 'space', 'wind', 'fire', 'water', 'earth'].map(t =>
    createMockElement('button', '', {
      dataset: { breathTone: t },
      classes: t === 'water' ? ['el-seed', 'is-playable', 'is-selected'] : ['el-seed', 'is-playable']
    })
  );

  const docListeners = new Map();
  const windowListeners = new Map();
  const reducedListeners = [];
  const reducedMql = {
    matches: reducedMotion,
    addEventListener: (type, fn) => {
      if (type === 'change') reducedListeners.push(fn);
    }
  };

  const docBody = createMockElement('body');
  const documentObj = {
    title: '',
    body: docBody,
    head: createMockElement('head'),
    documentElement: createMockElement('html'),
    hidden: false,
    activeElement: null,
    fonts: { ready: Promise.resolve() },
    contains: () => true,
    querySelector: sel => {
      if (typeof sel === 'string' && sel.startsWith('#') && !sel.includes(' ')) {
        return elementsById.get(sel.slice(1)) || null;
      }
      return null;
    },
    querySelectorAll: sel => {
      if (sel === '[data-breath-tone]') return breathToneChips;
      if (sel === '[data-breath-cadence]') return breathCadenceChips;
      return [];
    },
    createElement: tag => createMockElement(tag),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent: event => {
      const handlers = docListeners.get(event.type) || [];
      for (const fn of handlers) fn({ preventDefault() {}, ...event });
    }
  };

  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(wallNowMs);
      else super(...args);
    }
    static now() {
      return wallNowMs;
    }
  }

  const windowObj = {
    location: { origin: 'https://air.meniscus.space', pathname: '/', search: '', hash: '', href: 'https://air.meniscus.space/' },
    history: { state: null, pushState: () => {}, replaceState: () => {}, back: () => {} },
    document: documentObj,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: async () => new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    AudioContext: audio.MockAudioContext,
    URL,
    URLSearchParams,
    Headers,
    Response,
    Intl,
    Math,
    Date: MockDate,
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
    matchMedia: query => (query.includes('prefers-reduced-motion') ? reducedMql : { matches: false, addEventListener: () => {} }),
    requestAnimationFrame: fn => {
      const id = nextRafId++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: id => { rafs.delete(id); },
    setTimeout: (fn, ms = 0) => {
      const id = nextTimerId++;
      timeouts.set(id, { fn, duePerfMs: perfNowMs + ms, ms });
      return id;
    },
    clearTimeout: id => { timeouts.delete(id); },
    setInterval: (fn, ms = 0) => {
      const id = nextTimerId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval: id => { intervals.delete(id); },
    performance: { now: () => perfNowMs },
    console: { info: () => {}, warn: () => {}, error: () => {}, log: () => {} },
    addEventListener: (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    dispatchEvent: event => {
      const handlers = windowListeners.get(event.type) || [];
      for (const fn of handlers) fn(event);
    }
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.globalThis = windowObj;

  const runnableSource = appJsSource
    .replace(/^import\s+['"]number-flow['"];?\s*$/m, '')
    .replace(/^import\s+\{\s*fragment\s*\}\s+from\s+['"]\.\/meniscus-shader\.js['"];?\s*$/m, 'const fragment = "";');

  const context = vm.createContext(windowObj);
  vm.runInContext(runnableSource, context, { filename: 'meniscus-landing/app.js' });

  function clickEl(el) {
    documentObj.dispatchEvent({ type: 'click', target: el, preventDefault() {} });
    el.dispatchEvent({ type: 'click', target: el, preventDefault() {} });
  }

  function advanceTime(ms) {
    perfNowMs += ms;
    wallNowMs += ms;
    if (audio.contexts[0]) {
      audio.contexts[0].currentTime += ms / 1000;
    }
    for (const [id, entry] of [...timeouts.entries()]) {
      if (entry.duePerfMs <= perfNowMs) {
        timeouts.delete(id);
        entry.fn();
      }
    }
  }

  function runIntervals() {
    for (const entry of [...intervals.values()]) {
      entry.fn();
    }
  }

  function setHidden(hidden) {
    documentObj.hidden = hidden;
    documentObj.dispatchEvent({ type: 'visibilitychange' });
  }

  function setReducedMotion(matches) {
    reducedMql.matches = matches;
    for (const fn of reducedListeners) fn({ matches });
  }

  return {
    audio,
    elementsById,
    breathCadenceChips,
    breathToneChips,
    intervals,
    timeouts,
    clickEl,
    advanceTime,
    runIntervals,
    setHidden,
    setReducedMotion,
    getPerfNow: () => perfNowMs,
    getWallNow: () => wallNowMs
  };
}

test('index.html exposes Auto tone chip in #breath-tone-bar and Chime toggle in .timer-footer-bar', () => {
  assert.match(indexHtml, /id="breath-tone-bar"[\s\S]*data-breath-tone="auto"[^>]*>Auto<\/button>/);
  assert.match(indexHtml, /id="nejang-timer-chime"[^>]*aria-pressed="true"[^>]*>Chime: on<\/button>/);
});

test('Shared audio bus routes voices through master GainNode and stopAllResonantTones silences within 80ms on mute and close', () => {
  const app = bootPracticeApp({ reducedMotion: true });
  const toggleBtn = app.elementsById.get('breath-toggle-btn');
  const soundBtn = app.elementsById.get('breath-sound-btn');
  const closeBtn = app.elementsById.get('breath-close-btn');

  // Open breath pacer and enable tone
  app.clickEl(toggleBtn);
  app.clickEl(soundBtn);

  assert.equal(soundBtn.textContent, 'Tone: on');
  assert.equal(soundBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(app.audio.contexts.length, 1);

  const ctx = app.audio.contexts[0];
  // First gain node is the shared master bus connected to ctx.destination
  const masterGain = ctx.gains[0];
  assert.ok(masterGain, 'Expected shared master GainNode');
  assert.equal(masterGain.connections[0], ctx.destination, 'Master GainNode must connect to destination');

  // Voice gain node must connect to masterGain, NOT directly to ctx.destination
  const voiceGain = ctx.gains[1];
  assert.equal(voiceGain.connections[0], masterGain, 'Voice GainNode must route into shared master GainNode');
  assert.equal(ctx.oscillators.length, 4, 'Expected 4 harmonic oscillators for the active tone');
  assert.ok(ctx.oscillators.every(o => o.stopCount === 0), 'Oscillators should still be active before mute');

  // Mute via Tone: off -> ramps voice gain to 0 within 80ms and stops all oscillators
  const muteTime = ctx.currentTime;
  app.clickEl(soundBtn);
  assert.equal(soundBtn.textContent, 'Tone: off');
  assert.equal(soundBtn.getAttribute('aria-pressed'), 'false');

  const rampCall = voiceGain.gain.calls.find(c => c.op === 'linearRampToValueAtTime' && c.val === 0);
  assert.ok(rampCall, 'Expected linearRampToValueAtTime(0, ...) when muting');
  assert.ok(rampCall.t - muteTime <= 0.08 + 1e-6, `Expected ramp <= 80ms, got ${(rampCall.t - muteTime) * 1000}ms`);
  assert.ok(ctx.oscillators.every(o => o.stopCount === 1 && o.stoppedAt <= muteTime + 0.09), 'All oscillators must stop within 100ms on mute');

  // Re-enable tone, then close overlay -> must also silence all newly created oscillators within 100ms
  app.clickEl(soundBtn);
  const newOscs = ctx.oscillators.slice(4);
  assert.equal(newOscs.length, 4);
  const closeTime = ctx.currentTime;
  app.clickEl(closeBtn);
  assert.ok(newOscs.every(o => o.stopCount === 1 && o.stoppedAt <= closeTime + 0.09), 'Closing #breath-overlay must stop all active oscillators within 100ms');
});

test('Clicking [data-breath-tone] while muted updates selection without scheduling oscillators, and Auto plays distinct phase tones when unmuted', () => {
  const app = bootPracticeApp({ reducedMotion: true });
  const toggleBtn = app.elementsById.get('breath-toggle-btn');
  const soundBtn = app.elementsById.get('breath-sound-btn');
  const autoChip = app.breathToneChips.find(c => c.dataset.breathTone === 'auto');
  const fireChip = app.breathToneChips.find(c => c.dataset.breathTone === 'fire');

  app.clickEl(toggleBtn);
  // Sound is OFF by default
  app.clickEl(fireChip);
  assert.equal(fireChip.classList.contains('is-selected'), true);
  assert.equal(fireChip.getAttribute('aria-pressed'), 'true');
  assert.equal(app.audio.contexts.length, 0, 'Clicking tone chip while muted must not create AudioContext or schedule oscillators');

  // Select Auto while still muted -> still silent
  app.clickEl(autoChip);
  assert.equal(autoChip.classList.contains('is-selected'), true);
  assert.equal(fireChip.classList.contains('is-selected'), false);
  assert.equal(app.audio.contexts.length, 0, 'Selecting Auto while muted must remain silent');

  // Enable sound -> plays inhale tone (earth = 128 Hz)
  app.clickEl(soundBtn);
  const ctx = app.audio.contexts[0];
  const initialFreqs = () => ctx.oscillators.filter((_, idx) => idx % 4 === 0).map(o => o.frequency.value);
  assert.deepEqual(initialFreqs(), [128]);

  // Advance into 4-2-6 Hold softly (t = 4.5s) -> plays wind = 192 Hz
  app.advanceTime(4500);
  app.runIntervals();
  assert.deepEqual(initialFreqs(), [128, 192]);

  // Advance into 4-2-6 Exhale (t = 6.5s) -> plays water = 144 Hz
  app.advanceTime(2000);
  app.runIntervals();
  assert.deepEqual(initialFreqs(), [128, 192, 144]);
});

test('Reduced-motion strokeDashoffset fills on inhale, holds 0 on hold, empties on exhale, and holds full circumference on rest', () => {
  const app = bootPracticeApp({ reducedMotion: true });
  const toggleBtn = app.elementsById.get('breath-toggle-btn');
  const boxChip = app.breathCadenceChips.find(c => c.dataset.breathCadence === 'box');
  const ringEl = app.elementsById.get('breath-ring-live');

  app.clickEl(toggleBtn);
  app.clickEl(boxChip);

  // Inhale halfway (2s of 4s) -> ~50% circumference
  app.advanceTime(2000);
  app.runIntervals();
  assert.equal(ringEl.getAttribute('data-breath-phase'), 'inhale');
  assert.ok(Math.abs(parseFloat(ringEl.style.strokeDashoffset) - BREATH_RING_CIRCUMFERENCE * 0.5) < 1);

  // Hold softly (5s -> 1s into 4s hold) -> strokeDashoffset === 0
  app.advanceTime(3000);
  app.runIntervals();
  assert.equal(ringEl.getAttribute('data-breath-phase'), 'hold');
  assert.equal(parseFloat(ringEl.style.strokeDashoffset), 0);

  // Hold softly near end (7.5s) -> still 0
  app.advanceTime(2500);
  app.runIntervals();
  assert.equal(ringEl.getAttribute('data-breath-phase'), 'hold');
  assert.equal(parseFloat(ringEl.style.strokeDashoffset), 0);

  // Exhale halfway (10s -> 2s into 4s exhale) -> ~50% circumference
  app.advanceTime(2500);
  app.runIntervals();
  assert.equal(ringEl.getAttribute('data-breath-phase'), 'exhale');
  assert.ok(Math.abs(parseFloat(ringEl.style.strokeDashoffset) - BREATH_RING_CIRCUMFERENCE * 0.5) < 1);

  // Rest empty (13s -> 1s into 4s rest) -> strokeDashoffset === BREATH_RING_CIRCUMFERENCE
  app.advanceTime(3000);
  app.runIntervals();
  assert.equal(ringEl.getAttribute('data-breath-phase'), 'rest');
  assert.equal(ringEl.style.strokeDashoffset, BREATH_RING_CIRCUMFERENCE.toFixed(2));
});

test('Visibility change pauses breathStartMs and silences audio without phase jump, and sync() reconciles breathIntervalId on motion change', () => {
  const app = bootPracticeApp({ reducedMotion: true });
  const toggleBtn = app.elementsById.get('breath-toggle-btn');
  const soundBtn = app.elementsById.get('breath-sound-btn');
  const phaseEl = app.elementsById.get('breath-phase-label');

  app.clickEl(toggleBtn);
  app.clickEl(soundBtn);
  assert.equal(app.intervals.size, 1, 'Reduced-motion breath interval should be active');

  // Advance 2s into 4s Inhale
  app.advanceTime(2000);
  app.runIntervals();
  assert.equal(phaseEl.textContent, 'Inhale');
  const oscCountBeforeHide = app.audio.contexts[0].oscillators.length;

  // Hide tab -> interval cleared and active tones stopped
  app.setHidden(true);
  assert.equal(app.intervals.size, 0, 'Reduced-motion breath interval must stop when document.hidden is true');
  assert.ok(app.audio.contexts[0].oscillators.every(o => o.stopCount === 1), 'Active tones must stop when tab hides');

  // Spend 10 seconds hidden -> no new tones scheduled
  app.advanceTime(10_000);
  app.runIntervals();
  assert.equal(app.audio.contexts[0].oscillators.length, oscCountBeforeHide, 'No background tones while hidden');

  // Restore tab -> still in Inhale (no jump to Hold/Exhale) and interval restarts
  app.setHidden(false);
  assert.equal(phaseEl.textContent, 'Inhale', 'Returning from background tab must resume from exact paused phase');
  assert.equal(app.intervals.size, 1, 'Reduced-motion breath interval must resume when visible');

  // Dynamically disable reduced motion while open -> breathIntervalId must be cleared
  app.setReducedMotion(false);
  assert.equal(app.intervals.size, 0, 'sync() must clear breathIntervalId when reduced motion turns off');

  // Dynamically re-enable reduced motion while open -> breathIntervalId must be restored
  app.setReducedMotion(true);
  assert.equal(app.intervals.size, 1, 'sync() must start breathIntervalId when reduced motion turns on while open');
});

test('30-minute warm-up timer unlocks AudioContext on start, tracks wall-clock elapsed time across throttling, respects Chime toggle, and relabels to Restart 30m warm-up', () => {
  const app = bootPracticeApp({ reducedMotion: false });
  const startBtn = app.elementsById.get('nejang-timer-start');
  const resetBtn = app.elementsById.get('nejang-timer-reset');
  const chimeBtn = app.elementsById.get('nejang-timer-chime');
  const statusEl = app.elementsById.get('nejang-timer-status');

  // Clicking Start unlocks AudioContext immediately during the click gesture
  app.clickEl(startBtn);
  assert.equal(app.audio.contexts.length, 1, 'Starting warm-up timer must unlock AudioContext');
  assert.equal(app.audio.contexts[0].resumeCalls, 1, 'Suspended AudioContext must be resumed on start click');
  assert.equal(startBtn.textContent, 'Pause timer');

  // Simulate 12 minutes of background tab throttling (no interval ticks fired) then visibility restore
  app.setHidden(true);
  app.advanceTime(12 * 60 * 1000);
  app.setHidden(false);
  assert.equal(statusEl.textContent, '18:00 remaining', 'Warm-up timer must resync to exact wall-clock remaining time');

  // Toggle Chime: off -> completion should stay silent
  app.clickEl(chimeBtn);
  assert.equal(chimeBtn.textContent, 'Chime: off');
  assert.equal(chimeBtn.getAttribute('aria-pressed'), 'false');

  // Advance remaining 18 minutes to completion
  app.advanceTime(18 * 60 * 1000);
  app.runIntervals();
  assert.equal(statusEl.textContent, '30m warm-up (Ku Nye) complete');
  assert.equal(startBtn.textContent, 'Restart 30m warm-up');
  assert.equal(app.audio.contexts[0].oscillators.length, 0, 'Muted completion chime must not schedule oscillators');

  // Turn Chime back on, restart, and complete -> plays earth (128 Hz) then space (216 Hz) after 420ms
  app.clickEl(chimeBtn);
  assert.equal(chimeBtn.textContent, 'Chime: on');
  assert.equal(chimeBtn.getAttribute('aria-pressed'), 'true');

  app.clickEl(startBtn);
  assert.equal(startBtn.textContent, 'Pause timer');
  app.advanceTime(30 * 60 * 1000);
  app.runIntervals();
  assert.equal(statusEl.textContent, '30m warm-up (Ku Nye) complete');
  assert.equal(startBtn.textContent, 'Restart 30m warm-up');
  assert.equal(app.audio.contexts[0].oscillators.length, 4, 'First completion chime (earth) should play immediately');

  // Reset before 420ms cancels the pending second chime timeout and stops the ringing first chime
  app.clickEl(resetBtn);
  assert.equal(statusEl.textContent, '30:00 remaining');
  assert.equal(startBtn.textContent, 'Start 30m warm-up timer');
  assert.ok(app.audio.contexts[0].oscillators.every(o => o.stopCount === 1), 'Reset must stop active completion chime oscillators');
  app.advanceTime(500);
  assert.equal(app.audio.contexts[0].oscillators.length, 4, 'Reset must cancel pending second chime timeout');
});
