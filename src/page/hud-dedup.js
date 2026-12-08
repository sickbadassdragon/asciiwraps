/* Game performance patch: the HUD overlay's display setters.

   The game's engine calls a few Module.hudOverlay methods every frame with the
   values to show. Each call writes the same text and styles again, which
   makes the page redo style work and wakes every observer of the page even
   when nothing changed. Here, a call is skipped when
     - its arguments are exactly those of the method's last call, and
     - everything the method writes on the page is still exactly as that last
       call left it (nothing else has changed it since).
   Then running it would change nothing, so skipping it changes nothing.

   Only methods that do nothing but set what is shown, from their arguments
   alone, are wrapped (checked against the game's code):
     setScale              root font size and --hud-scale
     applyChatLayout       chat panel size, opacity, shown/hidden (+ setScale)
     updateStatusBars      health/energy fills and numbers, panel shown/hidden
     updateInventory       inventory panel shown/hidden and its three lines
     updateHarvestCooldown cooldown bar shown/hidden, position and fill
   Not wrapped: updateTopStatus (also reads the zone name from game state),
   updateInput (also tells the typing module), updateMenu (also calls into the
   menu code), updateBuilding (also uses the pointer and layout), the chat
   line methods and the label/popup lists (they add and remove elements).

   Runs in the page's own world. Waits for the overlay to exist; does nothing
   if the methods are not found. window.__hudDedup.stop() puts the game's own
   methods back; running this again turns it back on. */
(() => {
  if (window.__hudDedup) { window.__hudDedup.start(); return true; }

  const STATE = {
    setScale: o => [o.root && o.root.style.getPropertyValue('--hud-scale'), o.root && o.root.style.fontSize],
    applyChatLayout: o => {
      const c = o.chat || {};
      const p = c.panel, l = c.log;
      return [p && p.style.fontSize, p && p.style.lineHeight, p && p.style.width, p && p.style.opacity,
        p && p.classList.contains('hidden'), l && l.style.maxHeight,
        o.root && o.root.style.getPropertyValue('--hud-scale'), o.root && o.root.style.fontSize];
    },
    updateStatusBars: o => {
      const s = o.status || {};
      return [s.panel && s.panel.classList.contains('hidden'), s.hpFill && s.hpFill.style.width,
        s.energyFill && s.energyFill.style.width, s.hpValue && s.hpValue.textContent, s.energyValue && s.energyValue.textContent];
    },
    updateInventory: o => {
      const i = o.inventory || {};
      return [i.panel && i.panel.classList.contains('hidden'), i.wood && i.wood.textContent,
        i.stone && i.stone.textContent, i.slots && i.slots.textContent];
    },
    updateHarvestCooldown: o => {
      const h = o.harvestCooldown || {};
      return [h.panel && h.panel.classList.contains('hidden'), h.panel && h.panel.style.left,
        h.panel && h.panel.style.top, h.fill && h.fill.style.width];
    },
  };

  const sameList = (a, b) => {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  };
  // Only plain values count as "the same arguments"; anything else runs.
  const plain = args => {
    for (const v of args) {
      const t = typeof v;
      if (v !== null && t !== 'number' && t !== 'string' && t !== 'boolean' && t !== 'undefined') return false;
    }
    return true;
  };

  const stats = { calls: 0, skipped: 0, wrapped: [], note: '' };
  let overlay = null;
  const saved = new Map();          // method name -> the game's own function
  let on = false;
  let timer = null;

  function wrap(o) {
    for (const name of Object.keys(STATE)) {
      const fn = o[name];
      if (typeof fn !== 'function' || fn.__hudDedup) continue;
      const read = STATE[name];
      let lastArgs = null, lastState = null;
      const wrapped = function (...args) {
        stats.calls++;
        if (on && this === o && lastArgs && plain(args) && sameList(args, lastArgs)) {
          let now = null;
          try { now = read(o); } catch {}
          if (now && sameList(now, lastState)) { stats.skipped++; return undefined; }
        }
        const result = fn.apply(this, args);
        if (this === o && plain(args)) {
          lastArgs = args;
          try { lastState = read(o); } catch { lastState = null; lastArgs = null; }
        } else {
          lastArgs = null;
        }
        return result;
      };
      wrapped.__hudDedup = true;
      saved.set(name, fn);
      o[name] = wrapped;
      stats.wrapped.push(name);
    }
    if (!stats.wrapped.length && !stats.note) {
      stats.note = 'hud-dedup: no display setters found on Module.hudOverlay; left as it is';
      console.log('[Asciilands Desktop] ' + stats.note);
    }
  }

  function look() {
    const o = window.Module && window.Module.hudOverlay;
    if (!o || typeof o !== 'object') return false;
    if (overlay !== o) { overlay = o; saved.clear(); stats.wrapped = []; wrap(o); }
    return true;
  }

  function start() {
    on = true;
    clearInterval(timer);
    let tries = 0;
    // The overlay is made when the game first shows its HUD. Look for it now
    // and then, and keep an eye out for a new one (a new page section).
    timer = setInterval(() => {
      tries++;
      look();
      if (tries > 600 && !overlay) {
        clearInterval(timer);
        if (!stats.note) { stats.note = 'hud-dedup: Module.hudOverlay never appeared; left as it is'; console.log('[Asciilands Desktop] ' + stats.note); }
      }
    }, 1000);
    look();
  }

  function stop() {
    on = false;
    clearInterval(timer);
    timer = null;
    if (overlay) for (const [name, fn] of saved) if (overlay[name] && overlay[name].__hudDedup) overlay[name] = fn;
    saved.clear();
    stats.wrapped = [];
    overlay = null;
  }

  window.__hudDedup = { start, stop, stats };
  start();
  return true;
})();
