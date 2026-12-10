/* The hud-updates optimization's page script (manifest "page"): the HUD overlay's display setters.

   The game's engine calls Module.hudOverlay methods every frame with the
   values to show. Each call writes the same text and styles again, which
   makes the page redo style and layout work and wakes every observer of the
   page even when nothing changed.

   Part 1: whole calls. A call is skipped when
     - its arguments are exactly those of the method's last call, and
     - everything the method writes on the page is still exactly as that last
       call left it (nothing else has changed it since).
   Then running it would change nothing, so skipping it changes nothing.
   Only methods that do nothing but set what is shown are wrapped (checked
   against the game's code):
     setScale              root font size and --hud-scale
     applyChatLayout       chat panel size, opacity, shown/hidden (+ setScale)
     updateStatusBars      health/energy fills and numbers, panel shown/hidden
     updateInventory       inventory panel shown/hidden and its three lines
     updateHarvestCooldown cooldown bar shown/hidden, position and fill
     updateTopStatus       connection line and region line; it also reads the
                           region name from the game's state, which counts as
                           one more argument
     updateMenu            only a hide while already hidden and empty (the
                           menu-visible flag it passes on is already false:
                           this method is the only one that sets it)
     updateBuilding        only a hide while both parts are already hidden
   Not wrapped: updateInput (also tells the typing module) and the chat line
   methods (they add and remove elements).

   Part 2: the floating labels (buildings) and harvest popups. Every frame the
   engine calls begin(), append() once per label, finish(). The game's
   versions rewrite each label's class list, click handler, position and texts
   and hide then show the whole layer. Here begin and append are replaced by
   versions that write the same things, but only those that differ from what
   is on the page; the layer is shown or hidden once, in finish. They are
   replaced only when the game's own methods are exactly the ones these were
   written against (their source text is compared by hash); otherwise nothing
   is changed. The labels then end up exactly as the game's versions leave
   them.
   ui-game.js measures every label after finish() to hide those under a HUD
   panel. With the matching hook in the game's script (this optimization's patches,
   "hud-tidy"), that measuring runs only when a label moved or changed, the
   window was resized, or 500 ms have passed.

   Runs in the page's own world. Waits for the overlay to exist; does nothing
   if the methods are not found. window.__hudDedup.stop() puts the game's own
   methods back; running this again turns it back on. Switching off and on
   any number of times leaves at most one layer of this script's own around
   each method.

   window.__asciilandsPerfOff.hud (or .all), set at any time, turns off all
   of the above at once without a reload: every wrapped setter runs the
   game's own each call, begin and append call the game's own, finish only
   passes the call on, and the label measuring in ui-game.js runs every time.
   Clearing it turns everything back on. */
(() => {
  if (window.__hudDedup) { window.__hudDedup.start(); return true; }

  const NOTE = '[Asciilands Desktop] ';
  const perfOff = () => { const o = window.__asciilandsPerfOff; return !!(o && (o.all || o.hud)); };
  const zoneName = online => {
    const api = window.Browserlands && window.Browserlands.state;
    const zone = api && typeof api.legacy === 'function' ? api.legacy() : null;
    return online && zone ? String(zone.currentZoneName || '').trim() : '';
  };

  // name -> { read(o): what the method writes, as it is now;
  //           extra(args): anything else its result depends on;
  //           when(args): only these calls may be skipped }
  const STATE = {
    setScale: { read: o => [o.root && o.root.style.getPropertyValue('--hud-scale'), o.root && o.root.style.fontSize] },
    applyChatLayout: {
      read: o => {
        const c = o.chat || {};
        const p = c.panel, l = c.log;
        return [p && p.style.fontSize, p && p.style.lineHeight, p && p.style.width, p && p.style.opacity,
          p && p.classList.contains('hidden'), l && l.style.maxHeight,
          o.root && o.root.style.getPropertyValue('--hud-scale'), o.root && o.root.style.fontSize];
      },
    },
    updateStatusBars: {
      read: o => {
        const s = o.status || {};
        return [s.panel && s.panel.classList.contains('hidden'), s.hpFill && s.hpFill.style.width,
          s.energyFill && s.energyFill.style.width, s.hpValue && s.hpValue.textContent, s.energyValue && s.energyValue.textContent];
      },
    },
    updateInventory: {
      read: o => {
        const i = o.inventory || {};
        return [i.panel && i.panel.classList.contains('hidden'), i.wood && i.wood.textContent,
          i.stone && i.stone.textContent, i.slots && i.slots.textContent];
      },
    },
    updateHarvestCooldown: {
      read: o => {
        const h = o.harvestCooldown || {};
        return [h.panel && h.panel.classList.contains('hidden'), h.panel && h.panel.style.left,
          h.panel && h.panel.style.top, h.fill && h.fill.style.width];
      },
    },
    updateTopStatus: {
      read: o => {
        const s = o.status || {};
        return [s.panel && s.panel.classList.contains('hidden'), s.connection && s.connection.textContent,
          s.connection && s.connection.classList.contains('offline'), s.map && s.map.textContent];
      },
      extra: args => [zoneName(!!args[1])],
    },
    updateMenu: {
      read: o => {
        const m = o.menu || {};
        return [m.panel && m.panel.classList.contains('hidden'), m.list ? m.list.childNodes.length : -1];
      },
      // A hide only. Its list of entries is an array, so it never counts as
      // "the same arguments": compare the flag alone.
      when: args => !args[3],
      key: args => [!!args[3]],
    },
    updateBuilding: {
      read: o => {
        const b = o.building || {};
        return [b.panel && b.panel.classList.contains('hidden'), b.cursor && b.cursor.classList.contains('hidden')];
      },
      when: args => !args[2],
      key: args => [!!args[2]],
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

  const stats = { calls: 0, skipped: 0, wrapped: [], labels: { frames: 0, writes: 0, kept: 0, tidy: 0, tidySkipped: 0 }, note: '' };
  let overlay = null;
  const saved = new Map();          // 'name' or 'buildings.append' -> the game's own function
  let on = false;
  let timer = null;

  function note(text) {
    if (stats.note) return;
    stats.note = text;
    console.log(NOTE + text);
  }

  // ---------------------------------------------------------------- part 1
  function wrapSetters(o) {
    for (const name of Object.keys(STATE)) {
      const fn = o[name];
      if (typeof fn !== 'function' || fn.__hudDedup) continue;
      const spec = STATE[name];
      let lastKey = null, lastState = null;
      const keyOf = args => {
        if (spec.key) return spec.key(args);
        if (!plain(args)) return null;
        return spec.extra ? args.concat(spec.extra(args)) : args.slice();
      };
      const wrapped = function (...args) {
        stats.calls++;
        let key = null;
        if (this === o && (!spec.when || spec.when(args))) { try { key = keyOf(args); } catch { key = null; } }
        if (on && key && lastKey && sameList(key, lastKey) && !perfOff()) {
          let now = null;
          try { now = spec.read(o); } catch {}
          if (now && sameList(now, lastState)) { stats.skipped++; return undefined; }
        }
        const result = fn.apply(this, args);
        if (key) {
          lastKey = key;
          try { lastState = spec.read(o); } catch { lastState = null; lastKey = null; }
        } else {
          lastKey = null;
        }
        return result;
      };
      wrapped.__hudDedup = true;
      saved.set(name, fn);
      o[name] = wrapped;
      stats.wrapped.push(name);
    }
  }

  // ---------------------------------------------------------------- part 2
  // FNV-1a of each method's source text, as in the game's index.js these were
  // written against. A different text means a different game: left alone.
  const fnv = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
  const KNOWN = {
    'buildings.begin': '76dca662', 'buildings.append': '5bb80b30', 'buildings.finish': 'f30d7594',
    'harvest.begin': '76dca662', 'harvest.append': '6b6c15af', 'harvest.finish': '9025801f',
  };
  const isKnown = (key, fn) => { try { return typeof fn === 'function' && fnv(Function.prototype.toString.call(fn)) === KNOWN[key]; } catch { return false; } };

  const memo = new WeakMap();       // pool entry -> what was last written to it
  const clamp01 = value => Math.max(0, Math.min(1, value));
  // Tidy (ui-game.js) needs to run again when any label moved, changed or
  // appeared or went: the frame's label work sets this.
  let dirty = true, tidyAt = -1e9, tidyW = 0, tidyH = 0, hudOn = false;

  // Writes a style property when the page does not already show what the
  // last write left (the page serialises the value its own way, so the value
  // read back after a write is what is compared).
  function setStyle(m, node, prop, value) {
    const k = prop;
    if (m[k] === value && node.style[prop] === m[k + '@']) return false;
    node.style[prop] = value;
    m[k] = value;
    m[k + '@'] = node.style[prop];
    return true;
  }
  function setText(node, text) {
    if (node.textContent === text) return false;
    node.textContent = text;
    return true;
  }

  function hallClick(ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    if (typeof window.akOpenGovernanceFromHud === 'function') window.akOpenGovernanceFromHud();
  }

  function buildingsBegin() { this.active = 0; }
  function buildingsAppend(index, normX, normY, labelType, isOwned, isFull, isEmpty, header, detail, worldX, worldY) {
    const hall = labelType === 0 && typeof window.akHallLabel === 'function' ? window.akHallLabel(worldX, worldY) : '';
    if (hall) header = String(hall).toUpperCase();
    let entry = this.pool[index];
    if (!entry) {
      const wrap = document.createElement('div');
      wrap.className = 'hud-floating-label';
      wrap.style.transform = 'translate(-50%, -125%)';
      wrap.style.display = 'none';
      const titleNode = document.createElement('div');
      titleNode.className = 'title';
      const detailNode = document.createElement('div');
      detailNode.className = 'detail';
      wrap.appendChild(titleNode);
      wrap.appendChild(detailNode);
      this.container.appendChild(wrap);
      entry = { wrap, title: titleNode, detail: detailNode };
      this.pool[index] = entry;
    }
    let m = memo.get(entry);
    if (!m) { m = {}; memo.set(entry, m); }
    const wrap = entry.wrap;
    let changed = false;
    // The class list the game's version ends with, in the same order.
    let cls = 'hud-floating-label';
    if (labelType === 0) cls += ' townhall clickable';
    else if (labelType === 1) cls += ' sawmill';
    else if (labelType === 2) cls += ' quarry';
    else if (labelType === 3) cls += ' exit';
    if (isOwned) cls += ' owned';
    if (isFull) cls += ' full';
    if (wrap.className !== cls) { wrap.className = cls; changed = true; }
    // The game gives a hall label a fresh click handler each frame, and every
    // other label none; one handler doing the same is kept while it stays one.
    if (labelType === 0) { if (wrap.onclick !== hallClick) wrap.onclick = hallClick; }
    else if (wrap.onclick !== null) wrap.onclick = null;
    changed = setStyle(m, wrap, 'left', (clamp01(normX) * 100).toFixed(2) + '%') || changed;
    changed = setStyle(m, wrap, 'top', (clamp01(normY) * 100).toFixed(2) + '%') || changed;
    if (wrap.style.display !== '') { wrap.style.display = ''; changed = true; }
    changed = setText(entry.title, header) || changed;
    changed = setText(entry.detail, detail) || changed;
    if (entry.detail.classList.contains('empty') !== !!isEmpty) { entry.detail.classList.toggle('empty', !!isEmpty); changed = true; }
    const show = detail.length ? '' : 'none';
    if (entry.detail.style.display !== show) { entry.detail.style.display = show; changed = true; }
    if (changed) { dirty = true; stats.labels.writes++; } else stats.labels.kept++;
    this.active = Math.max(this.active, index + 1);
  }

  function harvestBegin() { this.active = 0; }
  function harvestAppend(index, normX, normY, popupType, hasPlus, progress, text) {
    let entry = this.pool[index];
    if (!entry) {
      const wrap = document.createElement('div');
      wrap.className = 'hud-harvest-popup generic';
      wrap.style.display = 'none';
      const plus = document.createElement('span');
      plus.className = 'plus';
      const label = document.createElement('span');
      label.className = 'label';
      wrap.appendChild(plus);
      wrap.appendChild(label);
      this.container.appendChild(wrap);
      entry = { wrap, plus, label };
      this.pool[index] = entry;
    }
    let m = memo.get(entry);
    if (!m) { m = {}; memo.set(entry, m); }
    const wrap = entry.wrap;
    const cls = 'hud-harvest-popup generic' + (popupType === 0 ? ' wood' : popupType === 1 ? ' stone' : '');
    if (wrap.className !== cls) wrap.className = cls;
    setStyle(m, wrap, 'left', (clamp01(normX) * 100).toFixed(2) + '%');
    setStyle(m, wrap, 'top', (clamp01(normY) * 100).toFixed(2) + '%');
    setStyle(m, wrap, 'opacity', (0.3 + (1 - clamp01(progress)) * 0.7).toFixed(3));
    if (hasPlus) {
      setText(entry.plus, '+');
      if (entry.plus.classList.contains('hidden')) entry.plus.classList.remove('hidden');
    } else if (!entry.plus.classList.contains('hidden')) entry.plus.classList.add('hidden');
    setText(entry.label, text);
    if (wrap.style.display !== '') wrap.style.display = '';
    this.active = Math.max(this.active, index + 1);
  }

  // finish: the layer is shown when something was added, hidden otherwise,
  // then whatever finish was there (the game's, which hides the unused pool
  // entries, possibly with ui-game.js's hook around it) runs.
  function makeFinish(inner, isBuildings) {
    let lastActive = -1;
    const frame = { open: false, ours: false };   // a frame begun by this script's begin
    const finish = function () {
      const ours = frame.ours;
      frame.open = false;
      frame.ours = false;
      if (finish.__on && ours && this && this.container) {
        const want = this.active > 0 ? '' : 'none';
        if (this.container.style.display !== want) { this.container.style.display = want; if (isBuildings) dirty = true; }
        if (isBuildings) {
          stats.labels.frames++;
          if (this.active !== lastActive) { lastActive = this.active; dirty = true; }
        }
      }
      return inner.apply(this, arguments);
    };
    finish.__hudDedup = true;
    finish.__on = true;
    finish.__frame = frame;
    return finish;
  }

  const parts = [];                 // { obj, name, mine, game } for putting back
  // obj -> this script's finish that stop() had to leave inside ui-game.js's
  // hook (passing calls through). Switching back on uses it again instead of
  // wrapping the hook in one more layer.
  const kept = new WeakMap();
  function replaceLabels(o) {
    const sets = [
      ['buildings', buildingsBegin, buildingsAppend],
      ['harvest', harvestBegin, harvestAppend],
    ];
    let done = 0;
    for (const [key, begin, append] of sets) {
      const obj = o[key];
      if (!obj || typeof obj !== 'object' || !obj.container || !Array.isArray(obj.pool)) continue;
      if (obj.begin && obj.begin.__hudDedup) { done++; continue; }
      // The game's finish may already have ui-game.js's hook around it; that
      // one calls the game's own, so only begin and append are compared here
      // and finish is checked when it is still the game's.
      const finishOk = isKnown(key + '.finish', obj.finish) || (obj.finish && /\btidy\(/.test(Function.prototype.toString.call(obj.finish)));
      if (!isKnown(key + '.begin', obj.begin) || !isKnown(key + '.append', obj.append) || !finishOk) continue;
      const game = { begin: obj.begin, append: obj.append, finish: obj.finish };
      const reused = kept.get(obj) || null;
      kept.delete(obj);
      const finish = reused || makeFinish(obj.finish, key === 'buildings');
      finish.__on = true;
      const frame = finish.__frame;
      let lost = false;
      const myBegin = function () {
        // This script's finish did not run after the last frame it began:
        // it is no longer inside whatever finish is now. The game's own
        // begin and append are used for this object from then on.
        if (frame.open && frame.ours && !lost) {
          lost = true;
          if (obj.begin === myBegin) obj.begin = game.begin;
          if (obj.append === myAppend) obj.append = game.append;
          note('hud-dedup: ' + key + '.finish was replaced; the game\'s own label methods are used');
        }
        frame.open = true;
        frame.ours = !lost && !perfOff();
        return (frame.ours ? begin : game.begin).apply(this, arguments);
      };
      const myAppend = function () {
        return (frame.ours ? append : game.append).apply(this, arguments);
      };
      myBegin.__hudDedup = myAppend.__hudDedup = true;
      const mine = { begin: myBegin, append: myAppend, finish };
      for (const name of ['begin', 'append', 'finish']) {
        if (!(name === 'finish' && reused)) obj[name] = mine[name];
        parts.push({ obj, name, mine: mine[name], game: game[name] });
      }
      stats.wrapped.push(key + '.begin/append/finish');
      done++;
    }
    hudOn = done > 0;
    if (!done) note('hud-dedup: the floating label methods are not the ones expected; left as they are');
  }

  // The hook in ui-game.js asks this before measuring the labels.
  window.__asciilandsHudTidy = {
    skip() {
      const off = window.__asciilandsPerfOff;
      if (!on || !hudOn || (off && (off.all || off.hud))) { stats.labels.tidy++; dirty = true; return false; }
      const now = performance.now();
      if (!dirty && now - tidyAt < 500 && innerWidth === tidyW && innerHeight === tidyH) { stats.labels.tidySkipped++; return true; }
      dirty = false; tidyAt = now; tidyW = innerWidth; tidyH = innerHeight;
      stats.labels.tidy++;
      return false;
    },
  };

  // ---------------------------------------------------------------- start / stop
  function look() {
    const o = window.Module && window.Module.hudOverlay;
    if (!o || typeof o !== 'object') return false;
    if (overlay !== o) {
      overlay = o; saved.clear(); parts.length = 0; stats.wrapped = [];
      wrapSetters(o);
      replaceLabels(o);
      if (!stats.wrapped.length) note('hud-dedup: no display setters found on Module.hudOverlay; left as it is');
    }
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
        note('hud-dedup: Module.hudOverlay never appeared; left as it is');
      }
    }, 1000);
    look();
  }

  function stop() {
    on = false;
    hudOn = false;
    clearInterval(timer);
    timer = null;
    if (overlay) for (const [name, fn] of saved) if (overlay[name] && overlay[name].__hudDedup) overlay[name] = fn;
    // Where ui-game.js has since hooked around our finish, ours stays inside
    // its hook but only passes the call through; it is kept to be used again.
    for (const p of parts) {
      if (p.mine.__on !== undefined) p.mine.__on = false;
      if (p.obj[p.name] === p.mine) p.obj[p.name] = p.game;
      else if (p.name === 'finish') kept.set(p.obj, p.mine);
    }
    parts.length = 0;
    saved.clear();
    stats.wrapped = [];
    overlay = null;
    dirty = true;
  }

  window.__hudDedup = { start, stop, stats };
  start();
  return true;
})();
