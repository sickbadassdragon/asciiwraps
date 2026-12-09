/* Open panels instantly: the instant-panels mod's page script (manifest "page"; on by default).

   Using a chest, crafting station or market stall in the world, the game
   first asks the server (a station_visit action), and only opens its menu
   window when the answer comes back. Two hooks in the game's script
   (this mod's patches.json, "instant-panels") call this:
     sent(station)  just after the game has sent that question;
     settled(msg)   just after the game has handled the answer: it has opened
                    the window, or shown its own message saying why not.
   In between, a copy of the game's menu window is shown: its own heading and
   section list, the page the game will open (Inventory for chests and boat
   holds, Trade for a market stall, Crafting for stations, the forge
   included), and one loading line where the contents go. The game's own
   stylesheets and any theme style it like the real one.

   It only shows something. It sends nothing, changes nothing the game keeps,
   and shows no contents: nothing in it can be used, and every click on it is
   dropped. Keys are left to the game. The real window replaces it in the
   same frame, as soon as the game opens it. It goes away, leaving the game
   exactly as without it, when
     - the answer is handled and the game opened nothing (refused: the game's
       own "Locked!" or "Can't reach that" message shows; a training dummy);
     - the game's own menu opens some other way (Escape, a shortcut);
     - the player changes region;
     - no answer has come after WAIT_MS. That is the game's own limit for a
       station open: after it, the game takes another press as a new open.
       If a late answer does come, the game still opens the window itself.
   Runs in the page's own world. window.__asciilandsPanelOpen.stop() removes
   everything it added; running this again turns it back on. */
(() => {
  if (window.__asciilandsPanelOpen) { window.__asciilandsPanelOpen.start(); return true; }

  const WAIT_MS = 3000;
  const NOTE = '[Asciilands Desktop] ';
  // The page the game opens for each kind of station, as its own code does
  // (react-shell openFrontierStation). Containers open in the Pack, which is
  // the Inventory page. Anything not listed (a training dummy, which only
  // answers with a message, or a kind added later) gets nothing.
  const CONTAINERS = ['storage_chest', 'metal_chest', 'drop_box', 'bookshelf', 'lectern', 'raft', 'sailboat', 'cog'];
  const STATIONS = ['workbench', 'stonecutter', 'smelter', 'stove', 'loom', 'forge', 'anvil', 'grinding_wheel', 'still',
    'inscription_table', 'rune_bench', 'alchemy_bench', 'bottle_rack', 'campfire'];
  const HOLDS = { raft: 'hold', sailboat: 'hold', cog: 'hold' };
  const pageFor = type => CONTAINERS.includes(type) ? 'Inventory' : type === 'market_stall' ? 'Trade' : STATIONS.includes(type) ? 'Crafting' : null;
  const nameFor = type => HOLDS[type] || type.replace(/_/g, ' ');

  // While shown, the HUD steps aside as it does for the game's open menu
  // (body.game-menu-open in game-menu.css), so the real window takes over
  // without anything else on screen changing.
  const CSS = `
#game-menu[data-asciilands-pending] { cursor: progress; animation: none; }
#game-menu[data-asciilands-pending] * { pointer-events: none; }
html.asciilands-panel-pending #zone-panel, html.asciilands-panel-pending #minimap-panel,
html.asciilands-panel-pending #inventory-hotbar, html.asciilands-panel-pending #hud-root,
html.asciilands-panel-pending #game-menu-toggle, html.asciilands-panel-pending #explore-controls { visibility: hidden; }
`;
  // Every pointer event on the copy stops there: it never reaches the world
  // under it, or anything else. (Listeners on the window that run first see a
  // click inside #game-menu, as for the real window.)
  const SWALLOW = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu',
    'wheel', 'touchstart', 'touchend'];
  const swallow = event => { if (event.cancelable) event.preventDefault(); event.stopPropagation(); };

  const stats = { sent: 0, shown: 0, opened: 0, refused: 0, timedOut: 0, interrupted: 0, skipped: 0, note: '' };
  let on = false;
  let style = null;
  let serial = 0;           // which open the current shell belongs to
  let pending = false;      // an open is waiting for its answer
  let timer = 0, frame = 0;
  let shell = null, watcher = null;

  function note(text) {
    if (stats.note) return;
    stats.note = text;
    console.log(NOTE + text);
  }

  function clear() {
    pending = false;
    if (frame) cancelAnimationFrame(frame);
    if (timer) clearTimeout(timer);
    frame = timer = 0;
    if (watcher) watcher.disconnect();
    watcher = null;
    if (shell) shell.remove();
    shell = null;
    document.documentElement.classList.remove('asciilands-panel-pending');
  }

  // A copy of the game's menu window (game-menu.js), without its pages.
  function build(real, page, text) {
    const head = real.querySelector('.game-menu-heading');
    const layout = real.querySelector('.game-menu-layout');
    const nav = real.querySelector('#game-menu-nav');
    const pages = real.querySelector('#game-menu-pages');
    if (!head || !layout || !nav || !pages || !head.querySelector('#game-menu-title')) {
      note('instant-panels: the game menu\'s parts were not found; panels open as usual');
      return null;
    }
    const out = real.cloneNode(false);
    out.hidden = false;
    out.setAttribute('data-asciilands-pending', '');
    out.setAttribute('aria-busy', 'true');
    out.removeAttribute('aria-modal');
    const top = head.cloneNode(true);
    top.querySelector('#game-menu-title').textContent = page;
    const body = layout.cloneNode(false);
    const list = nav.cloneNode(true);
    for (const button of list.querySelectorAll('button[data-section]')) {
      const current = button.dataset.section === page;
      button.classList.toggle('is-active', current);
      button.setAttribute('aria-current', current ? 'page' : 'false');
    }
    const content = pages.cloneNode(false);
    // The game's own status line (as under its cooking station).
    const line = document.createElement('p');
    line.className = 'ui-status is-hint';
    line.setAttribute('role', 'status');
    line.textContent = text;
    content.append(line);
    body.append(list, content);
    out.append(top, body);
    const foot = real.querySelector('#game-menu-foot');
    if (foot) out.append(foot.cloneNode(true));
    for (const node of out.querySelectorAll('button, a, input, select, textarea, [tabindex]')) {
      node.tabIndex = -1;
      node.setAttribute('aria-disabled', 'true');
    }
    for (const type of SWALLOW) out.addEventListener(type, swallow, { capture: true, passive: false });
    return out;
  }

  function show(token, page, text) {
    frame = 0;
    if (!on || !pending || token !== serial || shell) return;
    const real = document.getElementById('game-menu');
    if (!real) { note('instant-panels: the game menu (#game-menu) was not found; panels open as usual'); return; }
    // The game's own window is already up, or the region is changing.
    if (!real.hidden || window.akZoneTransferActive) { stats.skipped++; return; }
    const copy = build(real, page, text);
    if (!copy) return;
    // Right after the real one, so every lookup by id still finds the game's.
    real.after(copy);
    shell = copy;
    document.documentElement.classList.add('asciilands-panel-pending');
    stats.shown++;
    // The game's own window opening, by any route, takes over.
    watcher = new MutationObserver(() => { if (!real.hidden || !real.isConnected) { stats.interrupted++; clear(); } });
    watcher.observe(real, { attributes: true, attributeFilter: ['hidden'] });
  }

  // Hook: the game has just sent a station open and marked it pending.
  function sent(station) {
    if (!on || !station) return;
    stats.sent++;
    const type = String(station.structure_type || '');
    const page = pageFor(type);
    clear();                          // a newer open replaces an older one
    if (!page) { stats.skipped++; return; }
    pending = true;
    const token = ++serial;
    timer = setTimeout(() => { timer = 0; if (pending && token === serial) { stats.timedOut++; clear(); } }, WAIT_MS);
    // Built just before the next frame is drawn, not inside the game's key or
    // click handler.
    frame = requestAnimationFrame(() => show(token, page, 'Opening the ' + nameFor(type) + '...'));
  }

  // Hook: the game has handled the answer (and opened its window, if ok).
  function settled(msg) {
    if (!pending) return;
    if (msg && msg.ok) stats.opened++; else stats.refused++;
    clear();
  }

  function onZoneTransfer(event) {
    if (pending && event && event.detail && event.detail.active) { stats.interrupted++; clear(); }
  }

  function start() {
    if (on) return;
    on = true;
    if (!style) {
      style = document.createElement('style');
      style.id = 'asciilands-instant-panels';
      style.textContent = CSS;
    }
    (document.head || document.documentElement).append(style);
    window.addEventListener('browserlands-zone-transfer', onZoneTransfer);
  }

  function stop() {
    on = false;
    clear();
    window.removeEventListener('browserlands-zone-transfer', onZoneTransfer);
    if (style) style.remove();
  }

  window.__asciilandsPanelOpen = {
    sent: station => { try { sent(station); } catch (err) { clear(); note('instant-panels: ' + (err && err.message || err)); } },
    settled: msg => { try { settled(msg); } catch (err) { clear(); } },
    start, stop, stats,
    get pending() { return pending; },
  };
  start();
  return true;
})();
