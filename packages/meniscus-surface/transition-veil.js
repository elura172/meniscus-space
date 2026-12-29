/* Meniscus Surface — Cross-site GPU-composited opaline exit & entry veil */

const VALID_POLARITIES = new Set(['air', 'dev']);

export const MENISCUS_HOSTS = Object.freeze({
  'meniscus.space': 'home',
  'www.meniscus.space': 'home',
  'air.meniscus.space': 'air',
  'dev.meniscus.space': 'dev'
});

const DEFAULT_VEIL_DURATION_MS = 160;
const DISSOLVE_CLEANUP_MS = 240;

let veilEl = null;
let exitTimer = 0;
let dissolveTimer = 0;
let navigating = false;

export function normalizePolarity(value, fallback = 'air') {
  return VALID_POLARITIES.has(value) ? value : fallback;
}

export function parseHandoffFromUrl(href) {
  try {
    const url = new URL(href, 'https://meniscus.space');
    const raw = url.searchParams.get('from');
    return VALID_POLARITIES.has(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function stripHandoffFromUrl(href) {
  try {
    const url = new URL(href, 'https://meniscus.space');
    if (!url.searchParams.has('from')) {
      return url.pathname + url.search + url.hash;
    }
    url.searchParams.delete('from');
    return url.pathname + (url.search ? url.search : '') + url.hash;
  } catch {
    return href;
  }
}

export function buildHandoffUrl(href, fromPolarity) {
  const polarity = normalizePolarity(fromPolarity, 'air');
  try {
    const url = new URL(href, typeof window !== 'undefined' ? window.location.href : 'https://meniscus.space');
    url.searchParams.set('from', polarity);
    return url.toString();
  } catch {
    return href;
  }
}

export function resolveTargetSite(href, { originMap = null, explicitTarget = null } = {}) {
  if (explicitTarget === 'home' || explicitTarget === 'air' || explicitTarget === 'dev') {
    return explicitTarget;
  }
  try {
    const url = new URL(href, typeof window !== 'undefined' ? window.location.href : 'https://meniscus.space');
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (originMap && Object.prototype.hasOwnProperty.call(originMap, url.origin)) {
      return originMap[url.origin];
    }
    return MENISCUS_HOSTS[url.hostname.toLowerCase()] || null;
  } catch {
    return null;
  }
}

export function resolveVeilPolarity(targetSite, currentPolarity = 'air') {
  if (targetSite === 'air') return 'air';
  if (targetSite === 'dev') return 'dev';
  return normalizePolarity(currentPolarity, 'air');
}

export function shouldInterceptLinkClick(event, link, { currentOrigin, currentSite, originMap = null } = {}) {
  if (!event || !link) return false;
  if (event.defaultPrevented) return false;
  if (typeof event.button === 'number' && event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;

  const targetAttr = typeof link.getAttribute === 'function' ? link.getAttribute('target') : link.target;
  if (targetAttr && targetAttr !== '_self') return false;
  if (typeof link.hasAttribute === 'function' && link.hasAttribute('download')) return false;

  const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') : link.href;
  if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return false;

  const explicitTarget = link.dataset?.surfaceTarget || null;
  const targetSite = resolveTargetSite(href, { originMap, explicitTarget });
  if (!targetSite) return false;

  try {
    const parsed = new URL(href, currentOrigin || 'https://meniscus.space');
    if (currentOrigin && parsed.origin === currentOrigin && !explicitTarget) {
      return false;
    }
  } catch {
    return false;
  }

  if (currentSite && targetSite === currentSite && !explicitTarget) {
    return false;
  }

  return true;
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function ensureVeilElement() {
  if (typeof document === 'undefined') return null;
  if (veilEl && document.body?.contains(veilEl)) return veilEl;
  const existing = document.querySelector('[data-surface-veil]');
  if (existing) {
    veilEl = existing;
    return veilEl;
  }
  const el = document.createElement('div');
  el.className = 'meniscus-transition-veil';
  el.setAttribute('data-surface-veil', '');
  el.setAttribute('data-veil-state', 'idle');
  el.setAttribute('aria-hidden', 'true');
  document.body?.appendChild(el);
  veilEl = el;
  return veilEl;
}

export function clearVeil() {
  if (typeof window !== 'undefined') {
    window.clearTimeout(exitTimer);
    window.clearTimeout(dissolveTimer);
  }
  exitTimer = 0;
  dissolveTimer = 0;
  navigating = false;

  if (typeof document !== 'undefined') {
    delete document.documentElement.dataset.veilEntry;
    const el = veilEl || document.querySelector('[data-surface-veil]');
    if (el) {
      el.dataset.veilState = 'idle';
    }
  }
}

export function getEntryHandoff() {
  if (typeof document === 'undefined') return { from: null };
  const fromDataset = document.documentElement.dataset.surfaceFrom || null;
  if (VALID_POLARITIES.has(fromDataset)) {
    return { from: fromDataset };
  }
  if (typeof window !== 'undefined') {
    const fromUrl = parseHandoffFromUrl(window.location.href);
    if (fromUrl) {
      document.documentElement.dataset.surfaceFrom = fromUrl;
      const clean = stripHandoffFromUrl(window.location.href);
      try {
        window.history?.replaceState?.(window.history.state, '', clean);
      } catch {}
      return { from: fromUrl };
    }
  }
  return { from: null };
}

export function dissolveEntryVeil() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!root.dataset.veilEntry) return;

  if (prefersReducedMotion()) {
    delete root.dataset.veilEntry;
    return;
  }

  const runDissolve = () => {
    if (!root.dataset.veilEntry) return;
    root.dataset.veilEntry = 'dissolving';
    window.clearTimeout(dissolveTimer);
    dissolveTimer = window.setTimeout(() => {
      delete root.dataset.veilEntry;
      dissolveTimer = 0;
    }, DISSOLVE_CLEANUP_MS);
  };

  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(runDissolve);
    });
  } else {
    runDissolve();
  }
}

export function navigateWithVeil(
  href,
  {
    targetSite = null,
    targetPolarity = null,
    fromPolarity = 'air',
    durationMs = DEFAULT_VEIL_DURATION_MS,
    navigate = null
  } = {}
) {
  const resolvedTarget = targetSite || resolveTargetSite(href);
  const handoffFrom = normalizePolarity(fromPolarity, 'air');
  const nextUrl = buildHandoffUrl(href, handoffFrom);
  const go =
    typeof navigate === 'function'
      ? navigate
      : url => {
          window.location.assign(url);
        };

  if (typeof document === 'undefined' || prefersReducedMotion()) {
    go(nextUrl);
    return;
  }

  if (navigating) return;
  navigating = true;

  const veilPolarity = normalizePolarity(
    targetPolarity || resolveVeilPolarity(resolvedTarget, handoffFrom),
    handoffFrom
  );
  const el = ensureVeilElement();
  const clampedMs = Math.max(0, Math.min(180, Number(durationMs) || DEFAULT_VEIL_DURATION_MS));

  if (el) {
    el.dataset.veilPolarity = veilPolarity;
    el.dataset.veilState = 'idle';
    // Force style flush so opacity 0 -> 1 transition always plays cleanly
    void el.offsetWidth;
    el.dataset.veilState = 'exiting';
  }

  window.clearTimeout(exitTimer);
  exitTimer = window.setTimeout(() => {
    exitTimer = 0;
    navigating = false;
    go(nextUrl);
  }, clampedMs);
}

export function initTransitionVeil({
  site = 'home',
  getPolarity = () => (document.documentElement.dataset.polarity === 'dev' ? 'dev' : 'air'),
  originMap = null,
  durationMs = DEFAULT_VEIL_DURATION_MS
} = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { handoff: { from: null }, destroy() {} };
  }

  const handoff = getEntryHandoff();

  const onClick = event => {
    const link = event.target?.closest?.('a[href]');
    if (!link) return;
    if (
      !shouldInterceptLinkClick(event, link, {
        currentOrigin: window.location.origin,
        currentSite: site,
        originMap
      })
    ) {
      return;
    }

    event.preventDefault();
    const explicitTarget = link.dataset?.surfaceTarget || null;
    const targetSite = resolveTargetSite(link.href, { originMap, explicitTarget });
    const currentPolarity = normalizePolarity(getPolarity(), site === 'dev' ? 'dev' : 'air');
    const targetPolarity = resolveVeilPolarity(targetSite, currentPolarity);

    navigateWithVeil(link.href, {
      targetSite,
      targetPolarity,
      fromPolarity: currentPolarity,
      durationMs
    });
  };

  const onPageShow = () => {
    clearVeil();
  };

  document.addEventListener('click', onClick);
  window.addEventListener('pageshow', onPageShow);

  return {
    handoff,
    destroy() {
      document.removeEventListener('click', onClick);
      window.removeEventListener('pageshow', onPageShow);
    }
  };
}
