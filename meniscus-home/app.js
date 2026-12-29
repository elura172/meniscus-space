import { fragment } from './meniscus-shader.js';
import {
  initTransitionVeil,
  navigateWithVeil,
  dissolveEntryVeil
} from '../packages/meniscus-surface/transition-veil.js';

// Forward any legacy meniscus.space booking/manage hash routes cleanly to air.meniscus.space
const LEGACY_AIR_HASHES = new Set(['manage', 'booking', 'sessions', 'practice', 'sanctuary']);
const initialHashKey = location.hash.replace(/^#/, '').split('?')[0].toLowerCase();
if (LEGACY_AIR_HASHES.has(initialHashKey)) {
  location.replace(`https://air.meniscus.space/${location.hash}`);
}

const PHI = 1.618034;
const INV_PHI = 0.618034;
const INV_PHI2 = 0.381966;

const WING_OPTICS = {
  default: [1.0, 1.0],
  air: [0.68, 0.95],
  dev: [1.65, 1.15]
};

const canvas = document.querySelector('#surface');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');

let raf = 0;
let time = 12;
let lastDraw = 0;
let lost = false;
let draw = null;
let syncViewport = null;
let copyResetTimer = 0;
let resizeRaf = 0;
let resScale = 1.0;
let slowFrames = 0;
let fastFrames = 0;
let lockedPolarity = null;
let cachedLedgerRect = null;

const TRAIL_NODES = 6;
const trail = new Float32Array(TRAIL_NODES * 2).fill(1000);
let targetMouse = [1000, 1000];
let trailEnergy = 0;
let pointerActive = false;

let currentSwell = PHI;
let currentOptics = [1.0, 1.0];
let targetOptics = [1.0, 1.0];
let currentEclipse = 0;
let targetEclipse = 0;
let portalOrigin = [0.0, -0.14];
let polarityLeaveTimer = 0;
let markPulseTimer = 0;
let rippleOrigin = [0, 0];
let rippleRadius = 0;
let rippleAmp = 0;
let tensionHold = false;
let holdTimer = 0;
let downX = 0;
let downY = 0;
let datumPulseTimer = 0;

function uvSpan() {
  return innerHeight * (1 - INV_PHI) + Math.min(innerWidth, innerHeight) * INV_PHI;
}

function toUV(clientX, clientY) {
  const span = Math.max(1, uvSpan());
  return [(clientX - innerWidth / 2) / span, (innerHeight / 2 - clientY) / span];
}

function resetTrail(x = 1000, y = 1000) {
  for (let i = 0; i < TRAIL_NODES; i++) {
    trail[i * 2] = x;
    trail[i * 2 + 1] = y;
  }
}

function triggerCapillaryDrop(clientX, clientY, strength = 0.56) {
  if (reduced.matches || document.hidden) return;
  const [ux, uy] = toUV(clientX, clientY);
  rippleOrigin[0] = ux;
  rippleOrigin[1] = uy;
  rippleRadius = 0.012;
  const prevPos = Math.max(0, rippleAmp);
  rippleAmp = Math.min(0.95, Math.max(prevPos * 0.35 + strength, strength));
}

const gl = canvas?.getContext('webgl', {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  powerPreference: 'low-power'
});

function stop() {
  cancelAnimationFrame(raf);
  raf = lastDraw = 0;
}

function paintStaticIfReduced() {
  if (reduced.matches && draw && !lost) draw();
}

function syncPolarityDom(isObsidian) {
  if (isObsidian) {
    if (document.documentElement.dataset.polarity !== 'dev') {
      document.documentElement.dataset.polarity = 'dev';
    }
  } else if (document.documentElement.dataset.polarity) {
    delete document.documentElement.dataset.polarity;
  }
  document.querySelectorAll('[data-polarity-set]').forEach(btn => {
    const active = (btn.dataset.polaritySet === 'dev') === isObsidian;
    btn.classList.toggle('is-selected', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function loop(now) {
  if (reduced.matches || document.hidden || lost || !draw) return;
  raf = requestAnimationFrame(loop);

  const opticsSettling =
    Math.abs(targetOptics[0] - currentOptics[0]) > 0.005 ||
    Math.abs(targetOptics[1] - currentOptics[1]) > 0.005;
  const eclipseSettling = Math.abs(targetEclipse - currentEclipse) > 0.004;
  const activeFluid = trailEnergy > 0.012 || Math.abs(rippleAmp) > 0.004 || tensionHold || opticsSettling || eclipseSettling;
  const minInterval = activeFluid ? 0 : 66.6;
  const elapsed = lastDraw ? now - lastDraw : 0;
  if (lastDraw && minInterval > 0 && elapsed < minInterval - 4) return;

  const dt = lastDraw ? Math.min(elapsed / 1000, 0.1) : 1 / 60;
  if (lastDraw) time = (time + dt) % 10240.0;
  lastDraw = now;

  // Frame-time-guarded adaptive DPR resolution step-down when active frames exceed 18ms
  if (activeFluid && elapsed > 0) {
    if (elapsed > 18) {
      slowFrames++;
      fastFrames = 0;
      if (slowFrames >= 8 && resScale > 0.58) {
        resScale = Math.max(0.58, resScale - 0.14);
        slowFrames = 0;
        resize(false);
      }
    } else if (elapsed < 13 && resScale < 1.0) {
      fastFrames++;
      slowFrames = 0;
      if (fastFrames >= 45) {
        resScale = Math.min(1.0, resScale + 0.1);
        fastFrames = 0;
        resize(false);
      }
    } else {
      slowFrames = Math.max(0, slowFrames - 1);
    }
  }

  if (pointerActive && targetMouse[0] < 900) {
    const follow = 1 - Math.pow(1 - INV_PHI2, dt * 26);
    if (trail[0] > 900) {
      resetTrail(targetMouse[0], targetMouse[1]);
    } else {
      trail[0] += (targetMouse[0] - trail[0]) * follow;
      trail[1] += (targetMouse[1] - trail[1]) * follow;
    }
    for (let i = 1; i < TRAIL_NODES; i++) {
      const idx = i * 2;
      const prevIdx = (i - 1) * 2;
      trail[idx] += (trail[prevIdx] - trail[idx]) * follow;
      trail[idx + 1] += (trail[prevIdx + 1] - trail[idx + 1]) * follow;
    }
  }

  trailEnergy *= Math.exp(-dt / INV_PHI);
  if (trailEnergy < 0.003) trailEnergy = 0;

  if (tensionHold && targetMouse[0] < 900) {
    rippleOrigin[0] = trail[0];
    rippleOrigin[1] = trail[1];
    rippleRadius = 0.022;
    rippleAmp += (-0.52 - rippleAmp) * Math.min(1, dt * 7.0);
  } else if (Math.abs(rippleAmp) > 0.002) {
    rippleRadius += dt * 0.46;
    rippleAmp *= Math.exp(-dt / 0.78);
    if (Math.abs(rippleAmp) < 0.002) rippleAmp = 0;
  }

  if (opticsSettling) {
    const step = Math.min(1, dt * 2.6);
    currentOptics[0] += (targetOptics[0] - currentOptics[0]) * step;
    currentOptics[1] += (targetOptics[1] - currentOptics[1]) * step;
  } else {
    currentOptics[0] = targetOptics[0];
    currentOptics[1] = targetOptics[1];
  }

  if (eclipseSettling) {
    const eStep = Math.min(1, dt * (targetEclipse > currentEclipse ? 3.4 : 4.2));
    currentEclipse += (targetEclipse - currentEclipse) * eStep;
  } else {
    currentEclipse = targetEclipse;
  }

  // Wavefront-coupled DOM polarity hysteresis (prevents light-on-light contrast flash)
  const isObsidianDom = document.documentElement.dataset.polarity === 'dev';
  if (!isObsidianDom && targetEclipse >= 0.5 && currentEclipse >= 0.42) {
    syncPolarityDom(true);
  } else if (isObsidianDom && targetEclipse < 0.5 && currentEclipse <= 0.58) {
    syncPolarityDom(false);
  }

  draw();
}

function start() {
  stop();
  if (!reduced.matches && !document.hidden && !lost && draw) {
    raf = requestAnimationFrame(loop);
  }
}

function resize(paint = true) {
  if (!canvas) return;
  const w = Math.max(1, innerWidth);
  const h = Math.max(1, innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const baseScale = Math.min(dpr, 1180 / Math.max(w, h), Math.sqrt(620000 / (w * h)));
  const scale = Math.max(0.35, baseScale * resScale);
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  cachedLedgerRect = null;
  if (syncViewport && !lost) syncViewport();
  if (paint && draw && !lost) draw();
}

function scheduleResize() {
  if (resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    resize(true);
  });
}

function setup() {
  if (!gl) return;
  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw Error(error);
    }
    return shader;
  }
  const vertex = compile(gl.VERTEX_SHADER, 'attribute vec2 aPos;void main(){gl_Position=vec4(aPos,0.0,1.0);}');
  const pixel = compile(gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, pixel);
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(pixel);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const u = Object.fromEntries(
    ['uRes', 'uTime', 'uTrail[0]', 'uTrailEnergy', 'uSwell', 'uRipple', 'uOptics', 'uEclipse', 'uPortalOrigin'].map(n => [
      n,
      gl.getUniformLocation(program, n)
    ])
  );

  syncViewport = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
  };

  draw = () => {
    gl.uniform1f(u.uTime, time);
    gl.uniform2fv(u['uTrail[0]'], trail);
    gl.uniform1f(u.uTrailEnergy, trailEnergy);
    gl.uniform1f(u.uSwell, currentSwell);
    gl.uniform4f(u.uRipple, rippleOrigin[0], rippleOrigin[1], rippleRadius, rippleAmp);
    gl.uniform2f(u.uOptics, currentOptics[0], currentOptics[1]);
    gl.uniform1f(u.uEclipse, currentEclipse);
    gl.uniform2f(u.uPortalOrigin, portalOrigin[0], portalOrigin[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

function releaseTensionHold(rebound = false) {
  clearTimeout(holdTimer);
  holdTimer = 0;
  document.body.classList.remove('is-tension-holding');
  if (tensionHold) {
    tensionHold = false;
    document.body.classList.remove('is-tension-hold');
    if (rebound && !reduced.matches) {
      rippleRadius = 0.022;
      rippleAmp = 0.84;
    }
  }
}

function sync() {
  clearTimeout(polarityLeaveTimer);
  polarityLeaveTimer = 0;
  resetTrail(1000, 1000);
  targetMouse = [1000, 1000];
  trailEnergy = 0;
  rippleAmp = 0;
  releaseTensionHold(false);
  pointerActive = false;
  if (lockedPolarity === 'dev') {
    targetEclipse = 1;
    targetOptics = [...WING_OPTICS.dev];
    syncPolarityDom(true);
  } else if (lockedPolarity === 'air') {
    targetEclipse = 0;
    targetOptics = [...WING_OPTICS.air];
    syncPolarityDom(false);
  } else {
    targetEclipse = 0;
    targetOptics = [...WING_OPTICS.default];
    syncPolarityDom(false);
  }
  currentOptics = [...targetOptics];
  currentEclipse = targetEclipse;
  if (draw && !lost) draw();
  start();
}

canvas?.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  lost = true;
  stop();
});
canvas?.addEventListener('webglcontextrestored', () => {
  lost = false;
  try {
    setup();
    resize(false);
    sync();
  } catch {
    canvas.hidden = true;
  }
});
window.addEventListener('resize', scheduleResize, { passive: true });
window.addEventListener('scroll', () => {
  cachedLedgerRect = null;
}, { passive: true });
reduced.addEventListener('change', sync);

function feedTracer(clientX, clientY, boost = 0) {
  const [nx, ny] = toUV(clientX, clientY);
  if (!pointerActive || trail[0] > 900) resetTrail(nx, ny);
  const speed = Math.hypot(nx - targetMouse[0], ny - targetMouse[1]);
  targetMouse[0] = nx;
  targetMouse[1] = ny;
  pointerActive = true;
  trailEnergy = Math.min(1, Math.max(trailEnergy, INV_PHI2 + Math.min(speed * 14, INV_PHI) + boost));
}

window.addEventListener(
  'pointermove',
  e => {
    if (holdTimer && !tensionHold && Math.hypot(e.clientX - downX, e.clientY - downY) > 10) {
      clearTimeout(holdTimer);
      holdTimer = 0;
      document.body.classList.remove('is-tension-holding');
    }
    if (!reduced.matches && !document.hidden) feedTracer(e.clientX, e.clientY);
  },
  { passive: true }
);

window.addEventListener(
  'pointerdown',
  e => {
    if (reduced.matches || document.hidden) return;
    downX = e.clientX;
    downY = e.clientY;
    feedTracer(e.clientX, e.clientY, INV_PHI2);
    if (!e.target.closest('a, button, .portal-stage') && e.button === 0) {
      clearTimeout(holdTimer);
      document.body.classList.add('is-tension-holding');
      holdTimer = setTimeout(() => {
        tensionHold = true;
        document.body.classList.remove('is-tension-holding');
        document.body.classList.add('is-tension-hold');
      }, 150);
    }
  },
  { passive: true }
);

window.addEventListener(
  'pointerup',
  e => {
    releaseTensionHold(true);
    if (e.pointerType === 'touch') {
      pointerActive = false;
      targetMouse = [1000, 1000];
    }
  },
  { passive: true }
);
window.addEventListener('pointercancel', () => releaseTensionHold(false), { passive: true });
document.documentElement.addEventListener('pointerleave', () => {
  releaseTensionHold(false);
  pointerActive = false;
  targetMouse = [1000, 1000];
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop();
  else start();
});

// Cached prismatic seam tracking (pointer, touch scrub, and keyboard focus)
const ledger = document.querySelector('#doorway-ledger');
function getLedgerBounds() {
  if (!ledger) return null;
  if (!cachedLedgerRect) {
    const rect = ledger.getBoundingClientRect();
    cachedLedgerRect = { left: rect.left, width: Math.max(1, rect.width) };
  }
  return cachedLedgerRect;
}

let ledgerTouchStart = null;
let activeScrubRow = null;

ledger?.addEventListener(
  'pointerenter',
  () => {
    cachedLedgerRect = null;
    getLedgerBounds();
  },
  { passive: true }
);

ledger?.addEventListener(
  'pointerdown',
  e => {
    cachedLedgerRect = null;
    getLedgerBounds();
    if (e.pointerType !== 'mouse') {
      ledgerTouchStart = { x: e.clientX, y: e.clientY, locked: null };
      activeScrubRow = e.target.closest('.doorway-row');
    }
  },
  { passive: true }
);

ledger?.addEventListener(
  'pointermove',
  e => {
    const b = getLedgerBounds();
    if (!b) return;
    if (e.pointerType !== 'mouse') {
      if (!ledgerTouchStart) return;
      if (ledgerTouchStart.locked === 'v') return;
      const dx = Math.abs(e.clientX - ledgerTouchStart.x);
      const dy = Math.abs(e.clientY - ledgerTouchStart.y);
      if (!ledgerTouchStart.locked) {
        if (dx < 10 && dy < 10) return;
        ledgerTouchStart.locked = dx >= dy ? 'h' : 'v';
        if (ledgerTouchStart.locked === 'v') return;
        activeScrubRow?.classList.add('is-scrubbing');
      }
    }
    const norm = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width));
    ledger.style.setProperty('--seam-x', `${(norm * 100).toFixed(1)}%`);
  },
  { passive: true }
);

function endLedgerScrub() {
  ledgerTouchStart = null;
  activeScrubRow?.classList.remove('is-scrubbing');
  activeScrubRow = null;
}
ledger?.addEventListener('pointerup', endLedgerScrub, { passive: true });
ledger?.addEventListener('pointercancel', endLedgerScrub, { passive: true });

function applyExplicitPolarity(wing, sourceEl) {
  clearTimeout(polarityLeaveTimer);
  lockedPolarity = wing === 'dev' ? 'dev' : 'air';
  targetOptics = [...(WING_OPTICS[lockedPolarity] || WING_OPTICS.default)];
  if (sourceEl) {
    const r = sourceEl.getBoundingClientRect();
    const [ux, uy] = toUV(r.left + r.width * 0.5, r.top + r.height * 0.5);
    portalOrigin[0] = ux;
    portalOrigin[1] = uy;
  }
  targetEclipse = lockedPolarity === 'dev' ? 1 : 0;
  const statusEl = document.querySelector('#polarity-status');
  if (statusEl) {
    statusEl.textContent = lockedPolarity === 'dev' ? 'Obsidian surface active.' : 'Daylight surface active.';
  }
  if (reduced.matches) {
    currentOptics = [...targetOptics];
    currentEclipse = targetEclipse;
    syncPolarityDom(lockedPolarity === 'dev');
    paintStaticIfReduced();
  } else {
    document.querySelectorAll('[data-polarity-set]').forEach(btn => {
      const active = btn.dataset.polaritySet === lockedPolarity;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (sourceEl) {
      const r = sourceEl.getBoundingClientRect();
      triggerCapillaryDrop(r.left + r.width * 0.5, r.top + r.height * 0.5, 0.54);
    }
  }
}

function setWingPreview(wing, sourceEl) {
  clearTimeout(polarityLeaveTimer);
  if (lockedPolarity) return;
  if (WING_OPTICS[wing]) targetOptics = [...WING_OPTICS[wing]];
  if (wing === 'dev') {
    if (sourceEl) {
      const r = sourceEl.getBoundingClientRect();
      const [ux, uy] = toUV(r.left + r.width * 0.25, r.top + r.height * 0.5);
      portalOrigin[0] = ux;
      portalOrigin[1] = uy;
    }
    targetEclipse = 1;
  } else {
    targetEclipse = 0;
  }
  if (reduced.matches) {
    currentOptics = [...targetOptics];
    currentEclipse = targetEclipse;
    syncPolarityDom(wing === 'dev');
    paintStaticIfReduced();
  }
}

function clearWingPreview() {
  clearTimeout(polarityLeaveTimer);
  if (lockedPolarity) return;
  polarityLeaveTimer = setTimeout(() => {
    targetOptics = [...WING_OPTICS.default];
    targetEclipse = 0;
    if (reduced.matches) {
      currentOptics = [...targetOptics];
      currentEclipse = 0;
      syncPolarityDom(false);
      paintStaticIfReduced();
    }
  }, 75);
}

document.querySelectorAll('[data-wing], [data-wing-nav]').forEach(el => {
  const wing = el.dataset.wing || el.dataset.wingNav;
  el.addEventListener('pointerenter', e => {
    if (e.pointerType === 'touch') return;
    setWingPreview(wing, el);
    const r = el.getBoundingClientRect();
    triggerCapillaryDrop(r.left + r.width * 0.22, r.top + r.height * 0.5, 0.34);
  });
  el.addEventListener('pointerleave', e => {
    if (e.pointerType === 'touch') return;
    clearWingPreview();
  });
  el.addEventListener('focusin', () => setWingPreview(wing, el));
  el.addEventListener('focusout', () => clearWingPreview());
});

// Live Eastern Time readout in left rail
function updateEasternClock() {
  const el = document.querySelector('#rail-clock');
  if (!el) return;
  try {
    const nowStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Toronto',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date());
    el.textContent = `ET · ${nowStr} · Canada`;
  } catch {}
}
updateEasternClock();
setInterval(updateEasternClock, 30000);

document.addEventListener('click', async e => {
  const polarityBtn = e.target.closest('[data-polarity-set]');
  if (polarityBtn) {
    e.preventDefault();
    applyExplicitPolarity(polarityBtn.dataset.polaritySet, polarityBtn);
    return;
  }

  const homeMark = e.target.closest('#home-mark');
  if (homeMark) {
    e.preventDefault();
    if (reduced.matches) {
      time = (time + 1.4) % 10240.0;
      paintStaticIfReduced();
    } else {
      triggerCapillaryDrop(e.clientX || innerWidth * 0.12, e.clientY || 64, 0.68);
    }
    homeMark.classList.add('is-pulsed');
    clearTimeout(markPulseTimer);
    markPulseTimer = setTimeout(() => homeMark.classList.remove('is-pulsed'), 520);
    return;
  }

  const datumBtn = e.target.closest('#horizon-datum');
  if (datumBtn) {
    e.preventDefault();
    if (reduced.matches) {
      time = (time + 1.4) % 10240.0;
      paintStaticIfReduced();
    } else {
      triggerCapillaryDrop(innerWidth * INV_PHI, innerHeight * INV_PHI2, 0.78);
    }
    datumBtn.classList.add('is-pulsed');
    clearTimeout(datumPulseTimer);
    datumPulseTimer = setTimeout(() => datumBtn.classList.remove('is-pulsed'), 620);
    return;
  }

  const copyBtn = e.target.closest('#copy-email-btn');
  if (copyBtn) {
    e.preventDefault();
    const statusEl = document.querySelector('#copy-email-status');
    const announceCopyStatus = msg => {
      if (!statusEl) return;
      statusEl.textContent = '';
      requestAnimationFrame(() => {
        statusEl.textContent = msg;
      });
    };
    clearTimeout(copyResetTimer);
    try {
      await navigator.clipboard.writeText('hello@meniscus.space');
      copyBtn.textContent = 'Copied';
      announceCopyStatus('Email address copied to clipboard.');
      triggerCapillaryDrop(e.clientX || innerWidth * 0.4, e.clientY || innerHeight * 0.75, 0.45);
    } catch {
      copyBtn.textContent = 'Copy failed';
      announceCopyStatus('Copy failed. Use the mailto link for hello@meniscus.space.');
    }
    copyResetTimer = setTimeout(() => {
      copyBtn.textContent = 'Copy';
      if (statusEl) statusEl.textContent = '';
    }, 1800);
  }
});

// Modifier-gated global shortcuts (Alt+Shift + physical key code, WCAG 2.2 SC 2.1.4)
window.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
  const currentPolarity = document.documentElement.dataset.polarity === 'dev' ? 'dev' : 'air';
  if (e.code === 'KeyA') {
    e.preventDefault();
    document.querySelector('.shortcut-hint [data-key="a"]')?.classList.add('is-pressed');
    navigateWithVeil('https://air.meniscus.space', {
      targetSite: 'air',
      targetPolarity: 'air',
      fromPolarity: currentPolarity
    });
  } else if (e.code === 'KeyD') {
    e.preventDefault();
    document.querySelector('.shortcut-hint [data-key="d"]')?.classList.add('is-pressed');
    navigateWithVeil('https://dev.meniscus.space', {
      targetSite: 'dev',
      targetPolarity: 'dev',
      fromPolarity: currentPolarity
    });
  }
});

const { handoff } = initTransitionVeil({
  site: 'home',
  getPolarity: () => (document.documentElement.dataset.polarity === 'dev' ? 'dev' : 'air')
});

if (handoff.from === 'dev') {
  lockedPolarity = 'dev';
  currentOptics = [...WING_OPTICS.dev];
  targetOptics = [...WING_OPTICS.dev];
  currentEclipse = 1;
  targetEclipse = 1;
  syncPolarityDom(true);
} else if (handoff.from === 'air') {
  lockedPolarity = 'air';
  currentOptics = [...WING_OPTICS.air];
  targetOptics = [...WING_OPTICS.air];
  currentEclipse = 0;
  targetEclipse = 0;
  syncPolarityDom(false);
}

try {
  setup();
  resize(false);
  sync();
} catch {
  if (canvas) canvas.hidden = true;
} finally {
  dissolveEntryVeil();
}
