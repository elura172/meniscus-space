/* Meniscus Surface — Pre-paint cross-site entry veil boot (CSP script-src 'self' compliant) */
(function bootMeniscusSurfaceVeil() {
  try {
    var root = document.documentElement;
    var url = new URL(window.location.href);
    var rawFrom = url.searchParams.get('from');
    var from = rawFrom === 'air' || rawFrom === 'dev' ? rawFrom : null;
    if (!from) return;

    root.dataset.surfaceFrom = from;

    var site = root.dataset.surfaceSite || 'home';
    if (site === 'home' && from === 'dev') {
      root.dataset.polarity = 'dev';
    } else if (site === 'home' && from === 'air') {
      delete root.dataset.polarity;
    }

    var reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!reducedMotion) {
      var entryPolarity = site === 'dev' ? 'dev' : site === 'air' ? 'air' : from;
      root.dataset.veilEntry = entryPolarity;

      /* Fail-safe: never leave the page obscured if module boot stalls or throws */
      window.setTimeout(function failSafeClearVeil() {
        if (root.dataset.veilEntry && root.dataset.veilEntry !== 'dissolving') {
          root.dataset.veilEntry = 'dissolving';
          window.setTimeout(function removeEntryAttr() {
            delete root.dataset.veilEntry;
          }, 260);
        }
      }, 1200);
    }

    /* Strip handoff parameter cleanly while preserving other query params and hash */
    url.searchParams.delete('from');
    var cleanUrl = url.pathname + (url.search ? url.search : '') + url.hash;
    if (window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState(window.history.state, '', cleanUrl);
    }
  } catch (_) {
    /* Never block page boot on veil errors */
  }
})();
