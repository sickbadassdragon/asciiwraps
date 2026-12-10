/* The paint-containment optimization's page script (manifest "page"): CSS containment
   for the full-screen label layers. The rules themselves are its style.css.

   The building labels, harvest popups and player name tags each sit in a
   layer that covers the whole window. Their contents move every frame, and
   without containment the page checks whether that could affect anything
   else on it. `contain: strict` on the layer tells it they cannot, and
   `contain: layout style` on each label keeps a label's own changes inside it.

   contain: strict also clips to the layer and ignores its content for its
   size. So it is only switched on (a class on <html>, the rules below) while
   each layer has been checked to be absolutely or fixed positioned and exactly
   the size of the window: then its size never came from its content, and
   anything outside it is outside the window anyway. The check runs when a
   layer appears, when the window is resized and every few seconds.
   window.__asciilandsContain.stop() takes it off. */
(() => {
  if (window.__asciilandsContain) { window.__asciilandsContain.start(); return true; }

  const LAYERS = {
    hud: ['#hud-root .hud-floating-layer', '#hud-root .hud-harvest-layer'],
    tags: ['#player-tags'],
  };
  const CLASS = { hud: 'asciilands-contain-hud', tags: 'asciilands-contain-tags' };
  const stats = { checks: 0, hud: false, tags: false, why: {} };
  let on = false, timer = 0;

  const off = () => { const o = window.__asciilandsPerfOff; return !!(o && (o.all || o.contain)); };
  // Fills the window exactly, positioned on its own: true / a reason.
  function fits(selector) {
    const el = document.querySelector(selector);
    if (!el) return 'missing';
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return true;        // nothing to clip or size while hidden
    if (cs.position !== 'absolute' && cs.position !== 'fixed') return 'position ' + cs.position;
    const r = el.getBoundingClientRect();
    if (Math.abs(r.left) > 1 || Math.abs(r.top) > 1 || Math.abs(r.width - innerWidth) > 1 || Math.abs(r.height - innerHeight) > 1)
      return 'box ' + [r.left, r.top, r.width, r.height].map(v => Math.round(v)).join(',');
    return true;
  }

  function check() {
    stats.checks++;
    const root = document.documentElement;
    for (const group of Object.keys(LAYERS)) {
      let ok = !off() && on;
      if (ok) {
        const had = root.classList.contains(CLASS[group]);
        for (const sel of LAYERS[group]) {
          const result = fits(sel);
          if (result === 'missing') continue;
          if (result !== true) { ok = false; stats.why[group] = sel + ': ' + result; break; }
        }
        if (!LAYERS[group].some(sel => document.querySelector(sel))) ok = had;   // not made yet: leave as is
      }
      stats[group] = ok;
      root.classList.toggle(CLASS[group], ok);
    }
  }

  function start() {
    on = true;
    clearInterval(timer);
    timer = setInterval(check, 4000);
    window.addEventListener('resize', check);
    check();
  }
  function stop() {
    on = false;
    clearInterval(timer);
    window.removeEventListener('resize', check);
    for (const c of Object.values(CLASS)) document.documentElement.classList.remove(c);
  }

  window.__asciilandsContain = { start, stop, check, stats };
  start();
  return true;
})();
