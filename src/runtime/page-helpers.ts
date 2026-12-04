/**
 * Code that runs inside the page under test. Installed on demand (idempotent) as
 * `window.__keepThis`. Kept as a plain string so it needs no bundling.
 *
 * "Visible" here means what a visitor would see: attached, rendered (not
 * display:none / visibility:hidden / opacity:0 on it or an ancestor), non-zero
 * size, and at least partly inside the viewport.
 *
 * The watcher samples every animation frame (and every scroll event), so a
 * flash lasting a single frame is caught. Polling assertions would miss it.
 */
export const PAGE_HELPERS = String.raw`(() => {
  if (window.__keepThis && window.__keepThis.v === 2) return;
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    if (typeof el.checkVisibility === 'function') {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    } else {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const state = (el) => ({
    visible: visible(el),
    value: el && typeof el.value === 'string' && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? el.value : null,
    text: norm(el && el.textContent),
  });
  // Mirrors holds() in src/conditions.ts.
  const holds = (cond, els) => {
    if (cond === 'visible') return els.some(visible);
    if (cond === 'hidden') return !els.some(visible);
    const st = els[0] ? state(els[0]) : null;
    if (!st) return false;
    if ('value' in cond) return st.value === cond.value;
    return st.text === norm(cond.text);
  };
  const seenOf = (cond, els) => {
    if (typeof cond === 'string' || !els[0]) return null;
    const st = state(els[0]);
    return 'value' in cond ? st.value : st.text;
  };
  const watches = new Map();
  const sampleOne = (w, now) => {
    for (const s of w.specs) {
      let els;
      if (s.css) {
        try { els = Array.from(document.querySelectorAll(s.css)); } catch { els = []; }
      } else if (s.el) {
        if (s.el.isConnected) els = [s.el];
        else { s.lost = true; continue; }
      } else {
        els = [];
      }
      const ok = holds(s.cond, els);
      if (!ok) {
        if (s.firstBad == null) s.seen = seenOf(s.cond, els);
        const dt = s.lastBad != null ? Math.min(now - s.lastBad, 50) : 0;
        s.badMs += dt;
        s.badFrames += 1;
        if (s.firstBad == null) { s.firstBad = now - w.start; s.firstBadScrollY = Math.round(scrollY); }
        s.lastBadAt = now - w.start;
        s.lastBad = now;
      } else {
        s.lastBad = null;
      }
    }
    w.samples += 1;
  };
  const api = {
    v: 2,
    visible,
    state,
    watch(id, specs, els) {
      const w = {
        start: performance.now(), samples: 0, stopped: false,
        specs: specs.map((s, i) => ({ ...s, el: els[i] || null, seen: null, badFrames: 0, badMs: 0, firstBad: null, firstBadScrollY: null, lastBadAt: null, lastBad: null, lost: false })),
      };
      const tick = () => { if (w.stopped) return; sampleOne(w, performance.now()); requestAnimationFrame(tick); };
      w.onScroll = () => sampleOne(w, performance.now());
      addEventListener('scroll', w.onScroll, { capture: true, passive: true });
      watches.set(id, w);
      sampleOne(w, performance.now());
      requestAnimationFrame(tick);
    },
    unwatch(id) {
      const w = watches.get(id);
      if (!w) return null;
      sampleOne(w, performance.now());
      w.stopped = true;
      removeEventListener('scroll', w.onScroll, { capture: true });
      watches.delete(id);
      return {
        samples: w.samples,
        durationMs: Math.round(performance.now() - w.start),
        specs: w.specs.map((s) => ({ name: s.name, cond: s.cond, badFrames: s.badFrames, badMs: Math.round(s.badMs), firstBad: s.firstBad == null ? null : Math.round(s.firstBad), firstBadScrollY: s.firstBadScrollY, lastBadAt: s.lastBadAt == null ? null : Math.round(s.lastBadAt), lost: s.lost, seen: s.seen })),
      };
    },
    /** Does this CSS selector match exactly this element (and nothing else)? */
    selectsOnly(css, el) {
      try { const all = document.querySelectorAll(css); return all.length === 1 && all[0] === el; } catch { return false; }
    },
  };
  Object.defineProperty(window, '__keepThis', { value: api, configurable: true });
})();`;
