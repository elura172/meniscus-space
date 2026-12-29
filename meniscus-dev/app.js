import { fragment } from './meniscus-shader.js';
import { STUDIO_CONFIG, parseWorkHash } from './studio.config.js';

const PHI = 1.618034;
const INV_PHI = 0.618034;
const INV_PHI2 = 0.381966;
const CALM_SWELL = 0.96;
const FOLDED_SWELL = 1.28;

const STUDY_OPTICS = {
  default: [1.0, 1.0],
  refraction: [1.85, 1.05],
  proportion: [1.05, 1.58],
  archive: [0.68, 0.70]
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
let benchManualOverride = false;
const datumLabelEl = document.querySelector('#horizon-datum .datum-label');
let pendingWavelengthNm = null;
let lastFlushedWavelengthNm = null;
let lastWavelengthFlushAt = 0;
let activePlateWavelengthEl = null;

const TRAIL_NODES = 6;
const trail = new Float32Array(TRAIL_NODES * 2).fill(1000);
let targetMouse = [1000, 1000];
let trailEnergy = 0;
let pointerActive = false;

let currentSwell = PHI;
let targetSwell = PHI;
let currentOptics = [1.0, 1.0];
let targetOptics = [1.0, 1.0];
let currentDispersion = 1.0;
let targetDispersion = 1.0;
let rippleOrigin = [0, 0];
let rippleRadius = 0;
let rippleAmp = 0;
let tensionHold = false;
let holdTimer = 0;
let downX = 0;
let downY = 0;
let datumPulseTimer = 0;
let datumSpectrumTimer = 0;
let markPulseTimer = 0;
let archiveEchoTimer = 0;

const SHADER_PRESETS = {
  obsidian: { dispersion: 1.0,  optics: [1.0, 1.0],   swell: CALM_SWELL },
  prism:    { dispersion: 1.65, optics: [1.95, 1.38], swell: 1.44 },
  glass:    { dispersion: 0.42, optics: [0.65, 0.72], swell: 0.78 }
};

function uvSpan() {
  return innerHeight * (1 - INV_PHI) + Math.min(innerWidth, innerHeight) * INV_PHI;
}

function toUV(clientX, clientY) {
  const span = Math.max(1, uvSpan());
  return [
    (clientX - innerWidth / 2) / span,
    (innerHeight / 2 - clientY) / span
  ];
}

function resetTrail(x = 1000, y = 1000) {
  for (let i = 0; i < TRAIL_NODES; i++) {
    trail[i * 2] = x;
    trail[i * 2 + 1] = y;
  }
}

function triggerCapillaryDrop(clientX, clientY, strength = 0.55) {
  if (reduced.matches || document.hidden) return;
  clearTimeout(archiveEchoTimer);
  const [ux, uy] = toUV(clientX, clientY);
  rippleOrigin[0] = ux;
  rippleOrigin[1] = uy;
  rippleRadius = 0.012;
  const prevPos = Math.max(0, rippleAmp);
  rippleAmp = Math.min(0.95, Math.max(prevPos * 0.35 + strength, strength));
}

function dropFromElement(el, strength = 0.52) {
  if (!el || reduced.matches) return;
  const r = el.getBoundingClientRect();
  triggerCapillaryDrop(r.left + r.width * INV_PHI2, r.top + r.height * 0.5, strength);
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

function loop(now) {
  if (reduced.matches || document.hidden || lost || !draw) return;
  raf = requestAnimationFrame(loop);

  const swellSettling = Math.abs(targetSwell - currentSwell) > 0.004;
  const opticsSettling =
    Math.abs(targetOptics[0] - currentOptics[0]) > 0.005 ||
    Math.abs(targetOptics[1] - currentOptics[1]) > 0.005;
  const dispSettling = Math.abs(targetDispersion - currentDispersion) > 0.004;
  const activeFluid =
    trailEnergy > 0.012 || Math.abs(rippleAmp) > 0.004 || tensionHold || swellSettling || opticsSettling || dispSettling;
  const minInterval = activeFluid ? 0 : 66.6;
  const elapsed = lastDraw ? now - lastDraw : 0;
  if (lastDraw && minInterval > 0 && elapsed < minInterval - 4) return;

  const dt = lastDraw ? Math.min(elapsed / 1000, 0.1) : 1 / 60;
  if (lastDraw) time = (time + dt) % 10240.0;
  lastDraw = now;

  // Rolling frame-time monitor for DPR adaptive resolution step-down (>18ms active)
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

  if (swellSettling) {
    currentSwell += (targetSwell - currentSwell) * Math.min(1, dt * 1.8);
  } else {
    currentSwell = targetSwell;
  }

  if (opticsSettling) {
    const step = Math.min(1, dt * 2.6);
    currentOptics[0] += (targetOptics[0] - currentOptics[0]) * step;
    currentOptics[1] += (targetOptics[1] - currentOptics[1]) * step;
  } else {
    currentOptics[0] = targetOptics[0];
    currentOptics[1] = targetOptics[1];
  }

  if (dispSettling) {
    currentDispersion += (targetDispersion - currentDispersion) * Math.min(1, dt * 4.5);
  } else {
    currentDispersion = targetDispersion;
  }

  // Flush throttled spectral wavelength readout inside rAF (<= 10Hz, value-deduped)
  if (pendingWavelengthNm !== null && now - lastWavelengthFlushAt >= 100) {
    if (pendingWavelengthNm !== lastFlushedWavelengthNm) {
      lastFlushedWavelengthNm = pendingWavelengthNm;
      if (datumLabelEl) datumLabelEl.textContent = `dev.meniscus.space · λ ${pendingWavelengthNm}nm`;
      if (activePlateWavelengthEl) activePlateWavelengthEl.textContent = `λ ${pendingWavelengthNm}nm`;
    }
    lastWavelengthFlushAt = now;
    pendingWavelengthNm = null;
  }

  draw();
}

function start() {
  stop();
  if (!reduced.matches && !document.hidden && !lost && draw) {
    raf = requestAnimationFrame(loop);
  }
}

const ledgerBounds = new WeakMap();

function resize(paint = true) {
  if (!canvas) return;
  const w = Math.max(1, innerWidth);
  const h = Math.max(1, innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const baseScale = Math.min(dpr, 1180 / Math.max(w, h), Math.sqrt(620000 / (w * h)));
  const scale = Math.max(0.35, baseScale * resScale);
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const telemetryEl = document.querySelector('#shader-telemetry');
  if (telemetryEl) {
    const kpx = Math.round((canvas.width * canvas.height) / 1000);
    telemetryEl.textContent = `${canvas.width}×${canvas.height} · ~${kpx}k px · 15–60fps`;
  }
  document.querySelectorAll('.work-ledger').forEach(l => ledgerBounds.delete(l));
  if (syncViewport && !lost) syncViewport();
  if (paint && draw && !lost) draw();
  updateRailIndicators();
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
    ['uRes', 'uTime', 'uTrail[0]', 'uTrailEnergy', 'uSwell', 'uRipple', 'uOptics', 'uDispersion'].map(n => [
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
    gl.uniform1f(u.uDispersion, currentDispersion);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

function releaseTensionHold(rebound = false) {
  clearTimeout(holdTimer);
  holdTimer = 0;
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
  resetTrail(1000, 1000);
  targetMouse = [1000, 1000];
  trailEnergy = 0;
  rippleAmp = 0;
  releaseTensionHold(false);
  pointerActive = false;
  currentSwell = targetSwell;
  currentOptics = [...targetOptics];
  currentDispersion = targetDispersion;
  if (draw && !lost) draw();
  start();
}

canvas?.addEventListener('webglcontextlost', event => {
  event.preventDefault();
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
  document.querySelectorAll('.work-ledger').forEach(l => ledgerBounds.delete(l));
}, { passive: true });
reduced.addEventListener('change', sync);

function canInteract(event) {
  return !reduced.matches && !document.hidden && !event.target.closest('input, textarea, .brief-form');
}

function queueSpectralWavelength(nx, ny, plateEl = null) {
  if (reduced.matches) return;
  const wave = 0.5 + 0.5 * Math.sin(nx * 2.4 - ny * 1.9 + time * 0.14);
  pendingWavelengthNm = Math.round(442 + wave * 214);
  if (plateEl) activePlateWavelengthEl = plateEl.querySelector('.plate-wavelength');
  clearTimeout(datumSpectrumTimer);
  datumSpectrumTimer = setTimeout(() => {
    pendingWavelengthNm = null;
    lastFlushedWavelengthNm = null;
    if (datumLabelEl) datumLabelEl.textContent = 'dev.meniscus.space · φ 1.618';
  }, 1600);
}

function feedTracer(clientX, clientY, boost = 0) {
  const [nx, ny] = toUV(clientX, clientY);
  if (!pointerActive || trail[0] > 900) {
    resetTrail(nx, ny);
  }
  const dx = nx - targetMouse[0];
  const dy = ny - targetMouse[1];
  const speed = Math.hypot(dx, dy);
  targetMouse[0] = nx;
  targetMouse[1] = ny;
  pointerActive = true;
  trailEnergy = Math.min(1, Math.max(trailEnergy, INV_PHI2 + Math.min(speed * 14, INV_PHI) + boost));
  queueSpectralWavelength(nx, ny);
}

window.addEventListener(
  'pointermove',
  event => {
    if (holdTimer && !tensionHold && Math.hypot(event.clientX - downX, event.clientY - downY) > 10) {
      clearTimeout(holdTimer);
      holdTimer = 0;
    }
    if (!canInteract(event)) return;
    feedTracer(event.clientX, event.clientY);
  },
  { passive: true }
);

window.addEventListener(
  'pointerdown',
  event => {
    if (!canInteract(event)) return;
    downX = event.clientX;
    downY = event.clientY;
    feedTracer(event.clientX, event.clientY, INV_PHI2);

    const onContent = event.target.closest('a, button, .stage-view, .surface-epigraph');
    if (currentView === 'index' && !onContent && event.button === 0) {
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        tensionHold = true;
        document.body.classList.add('is-tension-hold');
      }, 150);
    }
  },
  { passive: true }
);

window.addEventListener(
  'pointerup',
  event => {
    releaseTensionHold(true);
    if (event.pointerType === 'touch') {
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

// Unified pointer, horizontal touch scrub (10px dead zone), and keyboard optical bench
document.querySelectorAll('.work-ledger').forEach(ledger => {
  function refreshBounds() {
    const rect = ledger.getBoundingClientRect();
    const b = { left: rect.left, width: Math.max(1, rect.width) };
    ledgerBounds.set(ledger, b);
    return b;
  }

  let touchScrub = null;

  function applySeamNormalized(norm, itemEl = null, plateEl = null) {
    const clamped = Math.max(0, Math.min(1, norm));
    const u = clamped * 2 - 1;
    ledger.style.setProperty('--seam-x', `${(clamped * 100).toFixed(1)}%`);
    ledger.style.setProperty('--seam-u', u.toFixed(3));
    if (plateEl) {
      plateEl.style.setProperty('--seam-x', `${(clamped * 100).toFixed(1)}%`);
      plateEl.style.setProperty('--seam-u', u.toFixed(3));
      const nm = Math.round(442 + clamped * 214);
      const wlEl = plateEl.querySelector('.plate-wavelength');
      if (wlEl && !reduced.matches) wlEl.textContent = `λ ${nm}nm`;
      if (!reduced.matches) {
        pendingWavelengthNm = nm;
        activePlateWavelengthEl = wlEl;
      }
    } else if (itemEl && !reduced.matches) {
      const wlEl = itemEl.querySelector('.plate-wavelength');
      if (wlEl) activePlateWavelengthEl = wlEl;
    }
  }

  ledger.addEventListener(
    'pointerenter',
    () => {
      refreshBounds();
    },
    { passive: true }
  );

  ledger.addEventListener(
    'pointerdown',
    event => {
      refreshBounds();
      if (event.pointerType !== 'mouse') {
        const item = event.target.closest('.ledger-item');
        const plate = event.target.closest('.specimen-plate');
        touchScrub = { x: event.clientX, y: event.clientY, locked: null, item, plate };
      }
    },
    { passive: true }
  );

  ledger.addEventListener(
    'pointermove',
    event => {
      const b = ledgerBounds.get(ledger) || refreshBounds();
      if (event.pointerType !== 'mouse') {
        if (!touchScrub || touchScrub.locked === 'v') return;
        const dx = Math.abs(event.clientX - touchScrub.x);
        const dy = Math.abs(event.clientY - touchScrub.y);
        if (!touchScrub.locked) {
          if (dx < 10 && dy < 10) return;
          touchScrub.locked = dx >= dy ? 'h' : 'v';
          if (touchScrub.locked === 'v') return;
          touchScrub.item?.classList.add('is-scrubbing');
          touchScrub.plate?.classList.add('is-scrubbing');
        }
        const norm = (event.clientX - b.left) / b.width;
        applySeamNormalized(norm, touchScrub.item, touchScrub.plate);
        return;
      }
      const norm = (event.clientX - b.left) / b.width;
      const item = event.target.closest('.ledger-item');
      const plate = event.target.closest('.specimen-plate');
      applySeamNormalized(norm, item, plate);
    },
    { passive: true }
  );

  function endScrub() {
    if (touchScrub) {
      touchScrub.item?.classList.remove('is-scrubbing');
      touchScrub.plate?.classList.remove('is-scrubbing');
      touchScrub = null;
    }
    ledger.style.setProperty('--seam-u', '0');
  }

  ledger.addEventListener('pointerup', endScrub, { passive: true });
  ledger.addEventListener('pointercancel', endScrub, { passive: true });
  ledger.addEventListener(
    'pointerleave',
    () => {
      endScrub();
    },
    { passive: true }
  );

  ledger.querySelectorAll('.specimen-plate').forEach(plate => {
    let keyU = 0;
    plate.addEventListener('focus', () => {
      if (reduced.matches) return;
      keyU = 0.25;
      applySeamNormalized((keyU + 1) / 2, plate.closest('.ledger-item'), plate);
    });
    plate.addEventListener('blur', () => {
      keyU = 0;
      plate.style.setProperty('--seam-u', '0');
      ledger.style.setProperty('--seam-u', '0');
    });
    plate.addEventListener('keydown', event => {
      let nextU = null;
      if (event.key === 'ArrowRight') nextU = Math.min(1, keyU + 0.25);
      else if (event.key === 'ArrowLeft') nextU = Math.max(-1, keyU - 0.25);
      else if (event.key === 'Home') nextU = -1;
      else if (event.key === 'End') nextU = 1;
      if (nextU === null) return;
      event.preventDefault();
      keyU = Number(nextU.toFixed(2));
      if (!reduced.matches) {
        applySeamNormalized((keyU + 1) / 2, plate.closest('.ledger-item'), plate);
      }
    });
  });
});

const titles = {
  work: 'Work',
  capabilities: 'Capabilities',
  approach: 'Approach',
  inquire: 'Inquire'
};

const stageViews = {
  work: document.querySelector('#work-view'),
  capabilities: document.querySelector('#capabilities-view'),
  approach: document.querySelector('#approach-view'),
  inquire: document.querySelector('#inquire-view')
};

let currentView = 'index';
let committedView = 'index';
let activeWorkSlug = '';
let activeWorkScope = '';
let lightboxReturnFocus = null;
let hoveredNavLink = null;
let keyboardInstant = false;
let hasBooted = false;
let veilTimer = 0;
let lastIndicatorKey = '';

const PROJECTS_BY_SLUG = new Map((STUDIO_CONFIG.projects || []).map(p => [p.slug, p]));

function buildWorkHash(slug = activeWorkSlug, scope = activeWorkScope) {
  const base = slug ? `#work/${encodeURIComponent(slug)}` : '#work';
  return scope ? `${base}?scope=${encodeURIComponent(scope)}` : base;
}

function updateWorkDocumentTitle() {
  if (currentView !== 'work') return;
  const project = activeWorkSlug ? PROJECTS_BY_SLUG.get(activeWorkSlug) : null;
  document.title = project
    ? `${project.title} · Work · Meniscus / dev`
    : 'Work · Meniscus / dev';
}

function applyWorkScopeFilter(scope, { syncUrl = false } = {}) {
  const validScope = (STUDIO_CONFIG.scopeOptions || []).some(s => s.id === scope) ? scope : '';
  activeWorkScope = validScope;

  document.querySelectorAll('#work-filter-bar [data-work-scope]').forEach(btn => {
    const active = (btn.dataset.workScope || '') === validScope;
    btn.classList.toggle('is-selected', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  document.querySelectorAll('#work-projects-ledger .spec-tag-btn').forEach(btn => {
    btn.classList.toggle('is-active', Boolean(validScope && btn.dataset.workScope === validScope));
  });

  const items = [...document.querySelectorAll('#work-projects-ledger .ledger-item')];
  let visibleCount = 0;
  items.forEach(item => {
    const scopes = String(item.dataset.scopes || '').split(/\s+/).filter(Boolean);
    const match = !validScope || scopes.includes(validScope);
    item.hidden = !match;
    if (match) visibleCount++;
    else if (item.classList.contains('is-expanded')) {
      item.classList.remove('is-expanded');
      item.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', 'false');
      if (item.dataset.slug === activeWorkSlug) activeWorkSlug = '';
    }
  });

  const countEl = document.querySelector('#work-filter-count');
  if (countEl) countEl.textContent = `Showing ${visibleCount} of ${items.length}`;
  const emptyEl = document.querySelector('#work-empty-state');
  if (emptyEl) emptyEl.hidden = visibleCount > 0;

  if (syncUrl && currentView === 'work') {
    history.replaceState(history.state, '', buildWorkHash(activeWorkSlug, activeWorkScope));
    updateWorkDocumentTitle();
  }
}

function expandWorkSlug(slug, { scroll = false } = {}) {
  const ledger = document.querySelector('#work-projects-ledger');
  if (!ledger) return;
  const items = [...ledger.querySelectorAll('.ledger-item')];
  if (!slug) {
    activeWorkSlug = '';
    updateWorkDocumentTitle();
    return;
  }
  const target = items.find(i => i.dataset.slug === slug);
  if (!target) return;
  if (target.hidden && activeWorkScope) {
    applyWorkScopeFilter('', { syncUrl: false });
  }
  items.forEach(item => {
    const isTarget = item === target;
    item.classList.toggle('is-expanded', isTarget);
    item.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', isTarget ? 'true' : 'false');
  });
  activeWorkSlug = slug;
  syncStageTide();
  updateWorkDocumentTitle();
  if (scroll) {
    requestAnimationFrame(() => target.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'nearest' }));
  }
}

function openWorkLightbox(slug, triggerEl = null) {
  const dialog = document.querySelector('#work-lightbox');
  const project = PROJECTS_BY_SLUG.get(slug);
  if (!dialog || !project) return;
  lightboxReturnFocus = triggerEl || document.activeElement;
  const img = document.querySelector('#work-lightbox-img');
  const titleEl = document.querySelector('#work-lightbox-title');
  const badgeEl = document.querySelector('#work-lightbox-badge');
  const capEl = document.querySelector('#work-lightbox-caption');
  const liveLink = document.querySelector('#work-lightbox-live');
  const liveSep = document.querySelector('#work-lightbox-live-sep');
  const copyBtn = document.querySelector('#work-lightbox-copy');
  const inquireLink = document.querySelector('#work-lightbox-inquire');

  if (img) {
    img.src = project.previewSrc;
    img.alt = project.previewAlt;
  }
  if (titleEl) titleEl.textContent = project.title;
  if (badgeEl) badgeEl.textContent = project.previewBadge;
  if (capEl) capEl.textContent = project.previewCaption;
  if (liveLink && liveSep) {
    if (project.liveUrl) {
      liveLink.href = project.liveUrl;
      liveLink.hidden = false;
      liveSep.hidden = false;
    } else {
      liveLink.hidden = true;
      liveSep.hidden = true;
    }
  }
  if (copyBtn) {
    copyBtn.dataset.copySlug = project.slug;
    copyBtn.textContent = 'Copy link';
  }
  if (inquireLink) {
    inquireLink.dataset.inquireScope = project.inquireScope || 'fullstack';
  }
  if (!dialog.open) dialog.showModal();
  document.querySelector('#work-lightbox-close')?.focus({ preventScroll: true });
}

function closeWorkLightbox() {
  const dialog = document.querySelector('#work-lightbox');
  if (dialog?.open) dialog.close();
  const returnEl = lightboxReturnFocus && document.contains(lightboxReturnFocus) ? lightboxReturnFocus : null;
  lightboxReturnFocus = null;
  returnEl?.focus?.({ preventScroll: true });
}

document.querySelector('#work-lightbox')?.addEventListener('cancel', event => {
  event.preventDefault();
  closeWorkLightbox();
});
document.querySelector('#work-lightbox')?.addEventListener('click', event => {
  if (event.target === event.currentTarget) closeWorkLightbox();
});

function syncBenchSliders() {
  const dispSlider = document.querySelector('#dispersion-slider');
  const dispReadout = document.querySelector('#dispersion-readout');
  const swellSlider = document.querySelector('#swell-slider');
  const swellReadout = document.querySelector('#swell-readout');
  if (dispSlider) dispSlider.value = targetDispersion.toFixed(2);
  if (dispReadout) dispReadout.textContent = `${targetDispersion.toFixed(2)}×`;
  if (swellSlider) swellSlider.value = Math.max(0.6, Math.min(1.8, targetSwell)).toFixed(2);
  if (swellReadout) swellReadout.textContent = `${targetSwell.toFixed(2)}×`;
}

function setBenchDockOpen(open, { focusToggle = false } = {}) {
  const dock = document.querySelector('#surface-bench-dock');
  const toggleBtn = document.querySelector('#surface-bench-toggle');
  if (!dock || !toggleBtn) return;
  const next = Boolean(open);
  dock.hidden = !next;
  toggleBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
  if (next) syncBenchSliders();
  if (!next && focusToggle) toggleBtn.focus({ preventScroll: true });
}

function syncStageTide() {
  if (benchManualOverride) return;
  const activeStage = stageViews[currentView];
  if (!activeStage) {
    targetSwell = PHI;
    targetOptics = [...STUDY_OPTICS.default];
  } else {
    const expanded = activeStage.querySelector('.ledger-item.is-expanded');
    targetSwell = expanded ? CALM_SWELL : FOLDED_SWELL;
    const key = expanded?.dataset.study;
    targetOptics = [...(STUDY_OPTICS[key] || STUDY_OPTICS.default)];
  }
  syncBenchSliders();
  if (reduced.matches) {
    currentSwell = targetSwell;
    currentOptics = [...targetOptics];
    paintStaticIfReduced();
  }
}

function updateRailIndicators(previewEl = hoveredNavLink) {
  const indexNav = document.querySelector('.index-links');
  const indicator = indexNav?.querySelector('.rail-indicator');
  if (!indicator || !indexNav) return;

  const activeBtn = indexNav.querySelector('[data-dialog].is-active');
  const targetBtn = previewEl || activeBtn;

  if (targetBtn && indexNav.contains(targetBtn)) {
    const inset = innerWidth <= 600 ? 9 : 1;
    const left = targetBtn.offsetLeft;
    const top = targetBtn.offsetTop + targetBtn.offsetHeight - inset;
    const width = targetBtn.offsetWidth;
    const isPreview = Boolean(previewEl && previewEl !== activeBtn);
    const key = `${left}:${top}:${width}`;
    const baseTransform = `translate3d(${left}px, ${top}px, 0) scaleX(${width})`;

    indicator.classList.toggle('is-preview', isPreview);
    indicator.style.transform = baseTransform;
    indicator.style.opacity = isPreview ? '0.52' : '1';

    if (lastIndicatorKey && lastIndicatorKey !== key && !reduced.matches && indicator.animate) {
      indicator.animate(
        [
          { transform: `${baseTransform} scaleY(1)` },
          { transform: `${baseTransform} scaleY(1.76)`, offset: 0.42 },
          { transform: `${baseTransform} scaleY(1)` }
        ],
        { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
    }
    lastIndicatorKey = key;
  } else {
    lastIndicatorKey = '';
    indicator.classList.remove('is-preview');
    indicator.style.opacity = '0';
  }
}

document.querySelectorAll('.index-links [data-dialog]').forEach(link => {
  link.addEventListener(
    'pointerenter',
    () => {
      if (!finePointer.matches) return;
      hoveredNavLink = link;
      updateRailIndicators(link);
    },
    { passive: true }
  );
  link.addEventListener(
    'pointerleave',
    () => {
      if (hoveredNavLink === link) hoveredNavLink = null;
      updateRailIndicators(null);
    },
    { passive: true }
  );
  link.addEventListener('focusin', () => {
    hoveredNavLink = link;
    updateRailIndicators(link);
  });
  link.addEventListener('focusout', () => {
    if (hoveredNavLink === link) hoveredNavLink = null;
    updateRailIndicators(null);
  });
});

document.fonts?.ready?.then(() => updateRailIndicators());

function openStage(id, viaKeyboard = false) {
  if (!titles[id]) return;
  if (currentView === id) {
    closeStage(viaKeyboard);
    return;
  }
  keyboardInstant = viaKeyboard;
  const fromSurface = currentView === 'index';
  history.pushState({ meniscusDev: true, fromSurface }, '', `#${id}`);
  syncHash();
}

function closeStage(viaKeyboard = false) {
  if (currentView === 'index') return;
  keyboardInstant = viaKeyboard;
  if (history.state?.fromSurface === true) {
    history.back();
  } else {
    history.pushState(null, '', location.pathname + location.search);
    syncHash();
  }
}

// Draft persistence & auto-grow for Project Brief textarea
const inquiryForm = document.querySelector('#inquiry-form');
const nameField = document.querySelector('#inq-name');
const emailField = document.querySelector('#inq-email');
const timelineField = document.querySelector('#inq-timeline');
const refUrlField = document.querySelector('#inq-ref-url');
const noteField = document.querySelector('#inq-message');
const clearBtn = document.querySelector('#inq-clear-btn');
const clearSep = document.querySelector('#inq-clear-sep');
const statusEl = document.querySelector('#inq-status');
const submitBtn = document.querySelector('#inq-submit-btn');
const selectedScopes = new Set();

function setFieldError(fieldEl, statusId) {
  if (!fieldEl) return;
  fieldEl.setAttribute('aria-invalid', 'true');
  if (statusId) fieldEl.setAttribute('aria-describedby', statusId);
}

function clearFieldError(el) {
  el?.removeAttribute('aria-invalid');
  el?.removeAttribute('aria-describedby');
  if (statusEl?.textContent) {
    statusEl.textContent = '';
    statusEl.classList.remove('is-error');
  }
}

function syncNoteControls() {
  const hasBudget = Boolean(document.querySelector('#budget-pill-bar [data-budget].is-selected'));
  const hasAny =
    Boolean(nameField?.value.trim()) ||
    Boolean(emailField?.value.trim()) ||
    Boolean(timelineField?.value.trim()) ||
    Boolean(refUrlField?.value.trim()) ||
    Boolean(noteField?.value.trim()) ||
    selectedScopes.size > 0 ||
    hasBudget;
  if (clearBtn) clearBtn.hidden = !hasAny;
  if (clearSep) clearSep.hidden = !hasAny;
  if (noteField && noteField.offsetParent !== null) {
    noteField.style.height = 'auto';
    const sh = noteField.scrollHeight;
    noteField.style.height = `${Math.min(sh, 220)}px`;
    noteField.style.overflowY = sh > 220 ? 'auto' : 'hidden';
  }
}

const DEV_BRIEF_DRAFT_KEY = 'meniscus.dev.brief';

function getSelectedBudget() {
  return document.querySelector('#budget-pill-bar [data-budget].is-selected')?.dataset.budget || '';
}

function saveBriefDraft() {
  try {
    const draft = {
      name: nameField?.value || '',
      email: emailField?.value || '',
      scopes: [...selectedScopes],
      budget: getSelectedBudget(),
      timeline: timelineField?.value || '',
      referenceUrl: refUrlField?.value || '',
      message: noteField?.value || '',
      savedAt: Date.now()
    };
    const hasContent = Boolean(
      draft.name.trim() ||
      draft.email.trim() ||
      draft.scopes.length ||
      draft.budget ||
      draft.timeline.trim() ||
      draft.referenceUrl.trim() ||
      draft.message.trim()
    );
    if (!hasContent) {
      sessionStorage.removeItem(DEV_BRIEF_DRAFT_KEY);
      return;
    }
    sessionStorage.setItem(DEV_BRIEF_DRAFT_KEY, JSON.stringify(draft));
  } catch {}
}

function restoreBriefDraft() {
  try {
    const raw = sessionStorage.getItem(DEV_BRIEF_DRAFT_KEY);
    if (!raw) return;
    let draft = null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        draft = parsed;
      }
    } catch {
      draft = null;
    }
    if (!draft) {
      if (noteField) noteField.value = raw;
      syncNoteControls();
      return;
    }
    if (nameField && typeof draft.name === 'string') nameField.value = draft.name;
    if (emailField && typeof draft.email === 'string') emailField.value = draft.email;
    if (timelineField && typeof draft.timeline === 'string') timelineField.value = draft.timeline;
    if (refUrlField && typeof draft.referenceUrl === 'string') refUrlField.value = draft.referenceUrl;
    if (noteField && typeof draft.message === 'string') noteField.value = draft.message;

    selectedScopes.clear();
    const scopeSet = new Set(Array.isArray(draft.scopes) ? draft.scopes : []);
    document.querySelectorAll('#scope-pill-bar [data-scope]').forEach(pill => {
      const active = scopeSet.has(pill.dataset.scope);
      if (active) selectedScopes.add(pill.dataset.scope);
      pill.classList.toggle('is-selected', active);
      pill.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const budgetVal = typeof draft.budget === 'string' ? draft.budget : '';
    const budgetPills = [...document.querySelectorAll('#budget-pill-bar [data-budget]')];
    let matchedBudget = false;
    budgetPills.forEach(pill => {
      const active = Boolean(budgetVal) && pill.dataset.budget === budgetVal;
      if (active) matchedBudget = true;
      pill.classList.toggle('is-selected', active);
      pill.setAttribute('aria-checked', active ? 'true' : 'false');
      pill.tabIndex = active ? 0 : -1;
    });
    if (!matchedBudget && budgetPills[0]) {
      budgetPills[0].tabIndex = 0;
    }

    syncNoteControls();
  } catch {}
}

function selectScopePill(scopeId, forceOn = false) {
  const pill = document.querySelector(`#scope-pill-bar [data-scope="${scopeId}"]`);
  if (!pill) return;
  const next = forceOn ? true : !selectedScopes.has(scopeId);
  if (next) selectedScopes.add(scopeId);
  else selectedScopes.delete(scopeId);
  pill.classList.toggle('is-selected', next);
  pill.setAttribute('aria-pressed', next ? 'true' : 'false');
  syncNoteControls();
  saveBriefDraft();
}

restoreBriefDraft();

[nameField, timelineField].forEach(el => {
  el?.addEventListener('input', () => {
    syncNoteControls();
    saveBriefDraft();
  });
});

[emailField, refUrlField].forEach(el => {
  el?.addEventListener('input', () => {
    clearFieldError(el);
    syncNoteControls();
    saveBriefDraft();
  });
});

noteField?.addEventListener('input', () => {
  clearFieldError(noteField);
  syncNoteControls();
  saveBriefDraft();
});

noteField?.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    inquiryForm?.requestSubmit();
  }
});

function applyViewCommit(id) {
  const didChange = committedView !== id;
  veilTimer = 0;
  committedView = id;
  const isStage = Boolean(stageViews[id]);
  const epigraph = document.querySelector('#surface-epigraph');
  if (epigraph) epigraph.inert = isStage;

  document.body.classList.toggle('is-instant', keyboardInstant);
  if (keyboardInstant) {
    requestAnimationFrame(() => {
      document.body.classList.remove('is-instant');
      keyboardInstant = false;
    });
  }

  document.querySelectorAll('.is-veiling').forEach(el => el.classList.remove('is-veiling'));
  Object.entries(stageViews).forEach(([key, section]) => {
    if (section) section.hidden = key !== id;
  });
  document.body.classList.toggle('has-stage', isStage);
  if (id === 'inquire') syncNoteControls();

  if (didChange && hasBooted) {
    const target = isStage ? stageViews[id]?.querySelector('h2') : document.querySelector('.masthead a');
    target?.focus({ preventScroll: true });
  }
}

function renderView(id) {
  if (hasBooted && id === currentView && (committedView === id || veilTimer)) return;
  currentView = id;
  releaseTensionHold(false);
  clearTimeout(veilTimer);
  veilTimer = 0;

  syncStageTide();

  document.title =
    id === 'index'
      ? 'Meniscus / dev · Full-spectrum web engineering & interactive systems'
      : `${titles[id]} · Meniscus / dev`;

  document.querySelectorAll('.index-links [data-dialog]').forEach(link => {
    const active = link.dataset.dialog === id;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  updateRailIndicators();

  if (committedView !== id && hasBooted && !keyboardInstant && !reduced.matches) {
    const outgoing = stageViews[committedView] || document.querySelector('#surface-epigraph');
    if (outgoing && !outgoing.hidden) {
      outgoing.classList.add('is-veiling');
      veilTimer = setTimeout(() => applyViewCommit(id), 145);
      return;
    }
  }
  applyViewCommit(id);
}

function syncHash() {
  const parsed = parseWorkHash(location.hash);
  const nextView = titles[parsed.view] ? parsed.view : 'index';
  renderView(nextView);
  if (nextView === 'work') {
    applyWorkScopeFilter(parsed.scope, { syncUrl: false });
    if (parsed.slug) {
      expandWorkSlug(parsed.slug, { scroll: hasBooted });
    } else {
      const currentlyExpanded = document.querySelector('#work-projects-ledger .ledger-item.is-expanded:not([hidden])');
      activeWorkSlug = currentlyExpanded?.dataset.slug || '';
      updateWorkDocumentTitle();
    }
  } else {
    activeWorkSlug = '';
  }
}

window.addEventListener('hashchange', syncHash);
window.addEventListener('popstate', syncHash);

document.addEventListener('click', async event => {
  const skipLink = event.target.closest('.skip-link');
  if (skipLink) {
    event.preventDefault();
    const target = stageViews[committedView]?.querySelector('h2') || document.querySelector('#surface-epigraph');
    target?.focus({ preventScroll: true });
    return;
  }

  const benchToggle = event.target.closest('#surface-bench-toggle');
  if (benchToggle) {
    event.preventDefault();
    const dock = document.querySelector('#surface-bench-dock');
    setBenchDockOpen(dock?.hidden);
    dropFromElement(benchToggle, 0.42);
    return;
  }

  const openBenchFromWork = event.target.closest('#open-bench-from-work');
  if (openBenchFromWork) {
    event.preventDefault();
    setBenchDockOpen(true);
    document.querySelector('#surface-bench-dock [data-shader-preset]')?.focus({ preventScroll: true });
    dropFromElement(openBenchFromWork, 0.46);
    return;
  }

  const benchPulseBtn = event.target.closest('#bench-pulse-btn');
  if (benchPulseBtn) {
    event.preventDefault();
    if (reduced.matches) {
      time = (time + 1.35) % 10240.0;
      paintStaticIfReduced();
    } else {
      triggerCapillaryDrop(innerWidth * 0.5, innerHeight * 0.5, 0.84);
    }
    return;
  }

  const benchResetBtn = event.target.closest('#bench-reset-btn');
  if (benchResetBtn) {
    event.preventDefault();
    benchManualOverride = false;
    targetDispersion = 1.0;
    document.querySelectorAll('[data-shader-preset]').forEach(b => {
      const active = b.dataset.shaderPreset === 'obsidian';
      b.classList.toggle('is-selected', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    syncStageTide();
    if (reduced.matches) {
      currentDispersion = targetDispersion;
      paintStaticIfReduced();
    }
    dropFromElement(benchResetBtn, 0.36);
    return;
  }

  const datumBtn = event.target.closest('#horizon-datum');
  if (datumBtn) {
    event.preventDefault();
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

  const plateBtn = event.target.closest('.specimen-plate');
  if (plateBtn) {
    event.preventDefault();
    const study = plateBtn.closest('.ledger-item')?.dataset.study;
    const svg = plateBtn.querySelector('svg');
    const r = (svg || plateBtn).getBoundingClientRect();
    plateBtn.classList.remove('is-sounding');
    void plateBtn.offsetWidth;
    plateBtn.classList.add('is-sounding');
    setTimeout(() => plateBtn.classList.remove('is-sounding'), 650);
    if (reduced.matches) {
      if (study === 'refraction') currentOptics = [2.95, 1.15];
      else if (study === 'proportion') currentOptics = [1.18, 2.55];
      else if (study === 'archive') currentOptics = [0.4, 0.42];
      time = (time + 0.9) % 10240.0;
      paintStaticIfReduced();
      return;
    }

    if (study === 'refraction') {
      currentOptics = [2.95, 1.15];
      triggerCapillaryDrop(r.left + r.width * 0.5, r.top + r.height * 0.51, 0.72);
    } else if (study === 'proportion') {
      currentOptics = [1.18, 2.55];
      triggerCapillaryDrop(r.left + r.width * 0.57, r.top + r.height * 0.594, 0.72);
    } else if (study === 'archive') {
      currentOptics = [0.4, 0.42];
      clearTimeout(archiveEchoTimer);
      const [ux, uy] = toUV(r.left + r.width * 0.567, r.top + r.height * 0.5);
      rippleOrigin[0] = ux;
      rippleOrigin[1] = uy;
      rippleRadius = 0.018;
      rippleAmp = -0.54;
      archiveEchoTimer = setTimeout(() => {
        if (!tensionHold && !reduced.matches) {
          rippleRadius = 0.02;
          rippleAmp = 0.74;
        }
      }, 160);
    }
    return;
  }

  const lightboxClose = event.target.closest('#work-lightbox-close');
  if (lightboxClose) {
    event.preventDefault();
    closeWorkLightbox();
    return;
  }

  const previewTrigger = event.target.closest('[data-preview-slug]');
  if (previewTrigger) {
    event.preventDefault();
    openWorkLightbox(previewTrigger.dataset.previewSlug, previewTrigger);
    dropFromElement(previewTrigger, 0.36);
    return;
  }

  const workScopeBtn = event.target.closest('[data-work-scope]');
  if (workScopeBtn) {
    event.preventDefault();
    const nextScope = workScopeBtn.dataset.workScope || '';
    const toggled = workScopeBtn.classList.contains('spec-tag-btn') && activeWorkScope === nextScope ? '' : nextScope;
    applyWorkScopeFilter(toggled, { syncUrl: true });
    dropFromElement(workScopeBtn, 0.34);
    return;
  }

  if (event.target.closest('#work-filter-reset')) {
    event.preventDefault();
    applyWorkScopeFilter('', { syncUrl: true });
    return;
  }

  const copyProjBtn = event.target.closest('[data-copy-slug]');
  if (copyProjBtn) {
    event.preventDefault();
    const slug = copyProjBtn.dataset.copySlug || '';
    const canonical = `${STUDIO_CONFIG.publicSiteUrl}/#work/${encodeURIComponent(slug)}`;
    const linkStatusEl = document.querySelector('#work-link-status');
    const announce = msg => {
      if (!linkStatusEl) return;
      linkStatusEl.textContent = '';
      requestAnimationFrame(() => {
        linkStatusEl.textContent = msg;
      });
    };
    clearTimeout(copyProjBtn._copyTimer);
    try {
      await navigator.clipboard.writeText(canonical);
      copyProjBtn.textContent = 'Copied';
      announce(`Copied link ${canonical}`);
      dropFromElement(copyProjBtn, 0.4);
    } catch {
      copyProjBtn.textContent = 'Copy failed';
      announce(`Copy failed. Share ${canonical}`);
    }
    copyProjBtn._copyTimer = setTimeout(() => {
      copyProjBtn.textContent = 'Copy link';
    }, 1800);
    return;
  }

  const scopeLink = event.target.closest('[data-inquire-scope]');
  if (scopeLink) {
    event.preventDefault();
    if (document.querySelector('#work-lightbox')?.open) closeWorkLightbox();
    const scopeId = scopeLink.dataset.inquireScope;
    if (scopeId) selectScopePill(scopeId, true);
    triggerCapillaryDrop(event.clientX || innerWidth * 0.4, event.clientY || innerHeight * 0.5, 0.58);
    if (currentView !== 'inquire') openStage('inquire', false);
    const briefItem = document.querySelector('#inquire-view .ledger-item');
    if (briefItem && !briefItem.classList.contains('is-expanded')) {
      briefItem.classList.add('is-expanded');
      briefItem.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', 'true');
    }
    return;
  }

  const scopePill = event.target.closest('#scope-pill-bar [data-scope]');
  if (scopePill) {
    event.preventDefault();
    selectScopePill(scopePill.dataset.scope, false);
    dropFromElement(scopePill, 0.34);
    return;
  }

  const budgetPill = event.target.closest('#budget-pill-bar [data-budget]');
  if (budgetPill) {
    event.preventDefault();
    const wasSelected = budgetPill.classList.contains('is-selected');
    const pills = [...document.querySelectorAll('#budget-pill-bar [data-budget]')];
    pills.forEach((p, idx) => {
      const active = !wasSelected && p === budgetPill;
      p.classList.toggle('is-selected', active);
      p.setAttribute('aria-checked', active ? 'true' : 'false');
      p.tabIndex = active || (wasSelected && idx === 0) ? 0 : -1;
    });
    syncNoteControls();
    saveBriefDraft();
    dropFromElement(budgetPill, 0.34);
    return;
  }

  const copyBtn = event.target.closest('#copy-email-btn');
  if (copyBtn) {
    event.preventDefault();
    const copyStatusEl = document.querySelector('#copy-email-status');
    const announceCopyStatus = msg => {
      if (!copyStatusEl) return;
      copyStatusEl.textContent = '';
      requestAnimationFrame(() => {
        copyStatusEl.textContent = msg;
      });
    };
    clearTimeout(copyResetTimer);
    try {
      await navigator.clipboard.writeText(STUDIO_CONFIG.defaultContactEmail);
      copyBtn.textContent = 'Copied';
      announceCopyStatus('Email address copied to clipboard.');
      dropFromElement(copyBtn, 0.45);
    } catch {
      copyBtn.textContent = 'Copy failed';
      announceCopyStatus(`Copy failed. Use the mailto link for ${STUDIO_CONFIG.defaultContactEmail}.`);
    }
    copyResetTimer = setTimeout(() => {
      copyBtn.textContent = 'Copy';
      if (copyStatusEl) copyStatusEl.textContent = '';
    }, 1800);
    return;
  }

  const homeMark = event.target.closest('[data-surface-home]');
  if (homeMark) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (reduced.matches) {
      time = (time + 1.2) % 10240.0;
      paintStaticIfReduced();
    } else {
      triggerCapillaryDrop(event.clientX || innerWidth * 0.12, event.clientY || 64, currentView !== 'index' ? 0.62 : 0.52);
    }
    homeMark.classList.add('is-pulsed');
    clearTimeout(markPulseTimer);
    markPulseTimer = setTimeout(() => homeMark.classList.remove('is-pulsed'), 520);
    if (currentView !== 'index') closeStage(false);
    return;
  }

  const presetBtn = event.target.closest('[data-shader-preset]');
  if (presetBtn) {
    event.preventDefault();
    const key = presetBtn.dataset.shaderPreset;
    const preset = SHADER_PRESETS[key];
    if (preset) {
      benchManualOverride = true;
      targetDispersion = preset.dispersion;
      targetOptics = [...preset.optics];
      targetSwell = preset.swell;
      syncBenchSliders();
      document.querySelectorAll('[data-shader-preset]').forEach(b => {
        const active = b === presetBtn;
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      if (reduced.matches) {
        currentDispersion = targetDispersion;
        currentOptics = [...targetOptics];
        currentSwell = targetSwell;
        paintStaticIfReduced();
      }
      dropFromElement(presetBtn, 0.54);
    }
    return;
  }

  const trigger = event.target.closest('[data-dialog]');
  if (trigger) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    triggerCapillaryDrop(event.clientX || innerWidth * 0.2, event.clientY || innerHeight * INV_PHI2, 0.56);
    if (trigger.closest('.index-links') && currentView === trigger.dataset.dialog) {
      closeStage(false);
    } else {
      openStage(trigger.dataset.dialog, false);
    }
    return;
  }

  const ledgerTrigger = event.target.closest('.ledger-trigger');
  if (ledgerTrigger) {
    event.preventDefault();
    const item = ledgerTrigger.closest('.ledger-item');
    const ledger = item?.closest('.work-ledger');
    if (item) {
      const expanding = !item.classList.contains('is-expanded');
      if (expanding && ledger) {
        ledger.querySelectorAll('.ledger-item.is-expanded').forEach(sib => {
          if (sib !== item) {
            sib.classList.remove('is-expanded');
            sib.querySelector('.ledger-trigger')?.setAttribute('aria-expanded', 'false');
          }
        });
      }
      item.classList.toggle('is-expanded', expanding);
      ledgerTrigger.setAttribute('aria-expanded', expanding ? 'true' : 'false');
      if (ledger?.id === 'work-projects-ledger' && currentView === 'work') {
        activeWorkSlug = expanding ? (item.dataset.slug || '') : '';
        history.replaceState(history.state, '', buildWorkHash(activeWorkSlug, activeWorkScope));
        updateWorkDocumentTitle();
      }
      syncStageTide();
      triggerCapillaryDrop(event.clientX || innerWidth * 0.5, event.clientY || innerHeight * 0.45, expanding ? 0.42 : 0.26);
    }
    return;
  }

  if (event.target.closest('#inq-clear-btn')) {
    event.preventDefault();
    if (nameField) nameField.value = '';
    if (emailField) emailField.value = '';
    if (timelineField) timelineField.value = '';
    if (refUrlField) refUrlField.value = '';
    if (noteField) noteField.value = '';
    selectedScopes.clear();
    document.querySelectorAll('#scope-pill-bar [data-scope]').forEach(p => {
      p.classList.remove('is-selected');
      p.setAttribute('aria-pressed', 'false');
    });
    document.querySelectorAll('#budget-pill-bar [data-budget]').forEach((p, idx) => {
      p.classList.remove('is-selected');
      p.setAttribute('aria-checked', 'false');
      p.tabIndex = idx === 0 ? 0 : -1;
    });
    [emailField, refUrlField, noteField].forEach(el => clearFieldError(el));
    try {
      sessionStorage.removeItem('meniscus.dev.brief');
    } catch {}
    syncNoteControls();
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.classList.remove('is-error');
    }
    (nameField || noteField)?.focus();
  }
});

const budgetGroupEl = document.querySelector('#budget-pill-bar');
budgetGroupEl?.addEventListener('keydown', event => {
  const pills = [...budgetGroupEl.querySelectorAll('[role="radio"]')];
  const idx = pills.indexOf(event.target?.closest('[role="radio"]'));
  if (idx === -1 || pills.length === 0) return;
  let next = -1;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (idx + 1) % pills.length;
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (idx - 1 + pills.length) % pills.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = pills.length - 1;
  if (next === -1) return;
  event.preventDefault();
  pills.forEach((p, i) => {
    const active = i === next;
    p.classList.toggle('is-selected', active);
    p.setAttribute('aria-checked', active ? 'true' : 'false');
    p.tabIndex = active ? 0 : -1;
  });
  pills[next].focus();
  syncNoteControls();
  saveBriefDraft();
  dropFromElement(pills[next], 0.34);
});

// Project brief submission -> POST /api/inquire (Cloudflare Email Service)
inquiryForm?.addEventListener('submit', async event => {
  event.preventDefault();
  const nameEl = inquiryForm.querySelector('#inq-name');
  const emailEl = inquiryForm.querySelector('#inq-email');
  const timelineEl = inquiryForm.querySelector('#inq-timeline');
  const refUrlEl = inquiryForm.querySelector('#inq-ref-url');
  const websiteEl = inquiryForm.querySelector('#inq-website');
  const selectedBudget =
    document.querySelector('#budget-pill-bar [data-budget].is-selected')?.dataset.budget || '';

  const email = emailEl?.value.trim() || '';
  const referenceUrl = refUrlEl?.value.trim() || '';
  const message = noteField?.value.trim() || '';

  const setStatus = (text, isError = false, mailtoFallback = false) => {
    if (!statusEl) return;
    statusEl.textContent = '';
    statusEl.classList.toggle('is-error', isError);
    if (mailtoFallback) {
      statusEl.append(document.createTextNode(`${text} `));
      const mailLink = document.createElement('a');
      mailLink.className = 'text-link';
      const subject = encodeURIComponent('Project Inquiry · Meniscus / dev');
      const body = encodeURIComponent(message);
      mailLink.href = `mailto:${STUDIO_CONFIG.defaultContactEmail}?subject=${subject}&body=${body}`;
      mailLink.textContent = STUDIO_CONFIG.defaultContactEmail;
      statusEl.append(mailLink);
    } else {
      statusEl.textContent = text;
    }
  };

  [emailEl, refUrlEl, noteField].forEach(el => clearFieldError(el));
  dropFromElement(submitBtn || inquiryForm, 0.78);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setFieldError(emailEl, 'inq-status');
    setStatus('Enter a valid email address so I can reply.', true);
    emailEl?.focus();
    return;
  }

  if (referenceUrl) {
    let validRef = false;
    try {
      const parsed = new URL(referenceUrl);
      validRef = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      validRef = false;
    }
    if (!validRef) {
      setFieldError(refUrlEl, 'inq-status');
      setStatus('Reference URL must start with https:// or http://.', true);
      refUrlEl?.focus();
      return;
    }
  }

  if (message.length < 8) {
    setFieldError(noteField, 'inq-status');
    setStatus('Share a brief sentence or two about your project (at least 8 characters).', true);
    noteField?.focus();
    return;
  }

  if (submitBtn) submitBtn.disabled = true;
  setStatus('Dispatching brief...');

  try {
    const res = await fetch('/api/inquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: nameEl?.value.trim() || '',
        email,
        scopes: [...selectedScopes],
        timeline: timelineEl?.value.trim() || '',
        budget: selectedBudget,
        referenceUrl,
        message,
        website: websiteEl?.value || ''
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.delivered === false) {
      setStatus(
        data.error || 'Email delivery is unavailable right now. Your brief is still here — write directly to',
        true,
        true
      );
      return;
    }

    if (nameEl) nameEl.value = '';
    if (emailEl) emailEl.value = '';
    if (noteField) noteField.value = '';
    if (timelineEl) timelineEl.value = '';
    if (refUrlEl) refUrlEl.value = '';
    selectedScopes.clear();
    document.querySelectorAll('#scope-pill-bar [data-scope]').forEach(p => {
      p.classList.remove('is-selected');
      p.setAttribute('aria-pressed', 'false');
    });
    document.querySelectorAll('#budget-pill-bar [data-budget]').forEach((p, idx) => {
      p.classList.remove('is-selected');
      p.setAttribute('aria-checked', 'false');
      p.tabIndex = idx === 0 ? 0 : -1;
    });
    [emailField, refUrlField, noteField].forEach(el => clearFieldError(el));
    try {
      sessionStorage.removeItem('meniscus.dev.brief');
    } catch {}
    syncNoteControls();

    const ref = data.reference ? ` (${data.reference})` : '';
    setStatus(`Received${ref} · replies in 1–2 business days`, false);
  } catch {
    setStatus('Network paused. Your brief is intact — write directly to', true, true);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

function flashShortcutKey(keyName) {
  const el = document.querySelector(`.shortcut-hint [data-key="${keyName}"]`);
  if (!el) return;
  el.classList.add('is-pressed');
  setTimeout(() => el.classList.remove('is-pressed'), 300);
}

window.addEventListener('keydown', event => {
  if (event.isComposing) return;

  const noMod = !event.metaKey && !event.ctrlKey && !event.altKey;

  if (noMod) {
    const navItem = event.target?.closest?.('.ledger-trigger, .index-links [data-dialog]');
    if (navItem) {
      const group = navItem.closest('.work-ledger, .index-links');
      const items = group
        ? [...group.querySelectorAll(navItem.matches('.ledger-trigger') ? '.ledger-trigger' : '[data-dialog]')]
        : [];
      const idx = items.indexOf(navItem);
      if (idx !== -1 && items.length > 1) {
        const isHoriz = group.classList.contains('index-links') && innerWidth <= 600;
        let next = -1;
        if (event.key === 'ArrowDown' || (isHoriz && event.key === 'ArrowRight')) next = (idx + 1) % items.length;
        else if (event.key === 'ArrowUp' || (isHoriz && event.key === 'ArrowLeft'))
          next = (idx - 1 + items.length) % items.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = items.length - 1;
        if (next !== -1) {
          event.preventDefault();
          items[next].focus();
          return;
        }
      }
    }
  }

  // Guard editable form controls BEFORE Escape so Escape inside inputs never closes the inquiry view
  if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;

  if (noMod && event.key === 'Escape') {
    const dock = document.querySelector('#surface-bench-dock');
    if (dock && !dock.hidden) {
      event.preventDefault();
      setBenchDockOpen(false, { focusToggle: true });
      return;
    }
    if (currentView !== 'index') {
      event.preventDefault();
      flashShortcutKey('escape');
      dropFromElement(document.querySelector('.masthead-mark'), 0.48);
      closeStage(true);
    }
    return;
  }

  // Modifier-gated global shortcuts (Alt+Shift + physical key code, WCAG 2.2 SC 2.1.4)
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
  const shortcutMap = {
    KeyW: { target: 'work', key: 'w' },
    KeyC: { target: 'capabilities', key: 'c' },
    KeyA: { target: 'approach', key: 'a' },
    KeyI: { target: 'inquire', key: 'i' }
  };
  const match = shortcutMap[event.code];
  if (match) {
    event.preventDefault();
    flashShortcutKey(match.key);
    dropFromElement(document.querySelector(`.index-links [data-dialog="${match.target}"]`), 0.48);
    openStage(match.target, true);
  }
});

// Live Dispersion & Swell Sliders inside Persistent Surface Bench Dock
const dispersionSlider = document.querySelector('#dispersion-slider');
const dispersionReadout = document.querySelector('#dispersion-readout');
const swellSlider = document.querySelector('#swell-slider');
const swellReadout = document.querySelector('#swell-readout');

dispersionSlider?.addEventListener('input', () => {
  benchManualOverride = true;
  const val = Math.max(0.35, Math.min(1.8, parseFloat(dispersionSlider.value) || 1.0));
  targetDispersion = val;
  if (dispersionReadout) dispersionReadout.textContent = `${val.toFixed(2)}×`;
  document.querySelectorAll('[data-shader-preset]').forEach(b => {
    b.classList.remove('is-selected');
    b.setAttribute('aria-pressed', 'false');
  });
  if (reduced.matches) {
    currentDispersion = val;
    paintStaticIfReduced();
  }
});

swellSlider?.addEventListener('input', () => {
  benchManualOverride = true;
  const val = Math.max(0.6, Math.min(1.8, parseFloat(swellSlider.value) || CALM_SWELL));
  targetSwell = val;
  if (swellReadout) swellReadout.textContent = `${val.toFixed(2)}×`;
  document.querySelectorAll('[data-shader-preset]').forEach(b => {
    b.classList.remove('is-selected');
    b.setAttribute('aria-pressed', 'false');
  });
  if (reduced.matches) {
    currentSwell = val;
    paintStaticIfReduced();
  }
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
    el.textContent = `ET · ${nowStr} · Remote`;
  } catch {}
}
updateEasternClock();
setInterval(updateEasternClock, 30000);

// Boot WebGL optical surface & sync route
try {
  setup();
  resize(false);
  sync();
} catch {
  if (canvas) canvas.hidden = true;
}

syncHash();
hasBooted = true;
