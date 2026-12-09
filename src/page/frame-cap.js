/* Frame-rate limit (Performance > Frame rate limit). Runs in the page's own
   world. The game draws the world from its own requestAnimationFrame loop,
   the global function AsciickerLoop, which asks for the next frame by that
   name each time. Replacing the global with a pacing wrapper lets a frame
   through only when its time has come; the others are passed over (the
   wrapper simply asks for the next frame). V-Sync stays on, so frames still
   arrive in step with the screen; the limit only takes some of them away.
   The game's background calls (its second argument true) always go through.
   The same loop also runs the game's network and sends the player's
   position (by time, 20 times a second), so a limit under 20 frames a
   second would send it less often: such a limit is treated as none.

   window.__frameCap.set(fps) sets the limit; set(null) puts the game's own
   loop back. If AsciickerLoop is not found, nothing is changed (one note in
   the console). */
(() => {
  if (window.__frameCap) return true;

  const MIN_FPS = 20;
  let original = null;
  let interval = 0;           // ms between frames; 0: no limit
  let next = 0;
  const stats = { passed: 0, skipped: 0, note: '' };

  function paced(time, background) {
    if (background === true || !interval || !original) return original.apply(this, arguments);
    // A frame is let through when it is no more than a millisecond early.
    if (next && time + 1 < next) {
      stats.skipped++;
      window.requestAnimationFrame(paced);
      return undefined;
    }
    next = next && time - next < interval ? next + interval : time + interval;
    stats.passed++;
    return original.apply(this, arguments);
  }
  paced.__frameCap = true;

  function install() {
    const current = window.AsciickerLoop;
    if (typeof current !== 'function') return false;
    if (current.__frameCap) return true;
    original = current;
    window.AsciickerLoop = paced;
    return window.AsciickerLoop === paced;
  }

  function uninstall() {
    if (original && window.AsciickerLoop === paced) window.AsciickerLoop = original;
  }

  let tries = 0;
  let timer = null;
  function set(fps) {
    const n = Number(fps);
    interval = Number.isFinite(n) && n >= MIN_FPS ? 1000 / n : 0;
    next = 0;
    clearInterval(timer);
    if (!interval) { uninstall(); return true; }
    if (install()) return true;
    // Defined by the game's page script; wait a little for it.
    tries = 0;
    timer = setInterval(() => {
      if (install() || ++tries > 40) {
        clearInterval(timer);
        if (tries > 40 && !stats.note) {
          stats.note = 'frame-cap: AsciickerLoop not found; frame rate left as it is';
          console.log('[Asciilands Desktop] ' + stats.note);
        }
      }
    }, 250);
    return true;
  }

  window.__frameCap = { set, stats, get fps() { return interval ? 1000 / interval : null; } };
  return true;
})();
