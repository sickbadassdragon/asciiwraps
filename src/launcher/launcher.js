'use strict';
/* The launcher page: Play, Configure themes and mods, Recommended settings
   and Uninstall. It talks to the app only through window.launcher
   (launcher-preload.js). Names and text from themes and mods are always set
   as text, never as HTML. */
(() => {
  const api = window.launcher;
  const $ = id => document.getElementById(id);
  const mode = new URLSearchParams(location.search).get('window') === 'configure' ? 'configure' : 'launcher';
  let state = null;
  let view = mode === 'configure' ? 'configure' : 'home';

  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('data-')) node.setAttribute(k, v);
      else if (k === 'for') node.htmlFor = v;
      else node[k] = v;
    }
    for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  };

  // ------------------------------------------------------------ home art
  // A wrap drawn like the game's sprites: every cell is a tile with its own
  // background colour and a glyph on top. Letters in the map are drawn as
  // themselves on the foil band; '_' is a blank band tile.
  function drawScene() {
    const rows = [
      '*..........................',
      '.......TTTTTTTTTTTTT.....*.',
      '......TlrcmlrclmrclmT......',
      '.....TlrcmlclrmclrcmlT.....',
      '..*..TmclrlcmrlclmrcmT.....',
      '.....TTlrcmlclrmclrclT..*..',
      '.....eTTTTTTTTTTTTTTTe.....',
      '.....fffffffffffffffff.....',
      '.....BBBBA_S_C_I_IBBBB.....',
      '..*..fffffffffffffffff.....',
      '.....fffffffffffffffff..*..',
      '......fffffffffffffff......',
      'ggggggggggggggggggggggggggg',
    ];
    // Two [background, glyph colour] shades per tile kind, and its glyphs.
    const kinds = {
      T: [['#9a6234', '#c98a4f'], ['#8a5629', '#b87a40'], '~,'],
      e: [['#6e4220', '#4a2a12'], ['#5e3819', '#3e220e'], '~'],
      l: [['#3f7a2c', '#8fd36a'], ['#356a24', '#7cc058'], '"*'],
      r: [['#9c2a1e', '#f07050'], ['#86221a', '#e05a3c'], 'o'],
      c: [['#b8901e', '#ffe27a'], ['#a07c18', '#f3cf5a'], '#='],
      m: [['#5a3420', '#a8704a'], ['#4c2c1a', '#966040'], '%'],
      f: [['#8c8c8c', '#d8d8d8'], ['#6e6e6e', '#bdbdbd'], '/'],
      B: [['#3a3a3a', '#707070'], ['#333333', '#666666'], '='],
      g: [['#2a3a1e', '#5f8a3c'], ['#22301a', '#4f7632'], ',.'],
      '*': [['#050805', '#e9d27a'], ['#050805', '#e9d27a'], '*'],
      '.': [['#050805', '#050805'], ['#050805', '#050805'], ' '],
    };
    const hash = (x, y) => ((x * 73856093) ^ (y * 19349663)) >>> 0;
    const scene = $('scene');
    const width = Math.max(...rows.map(r => r.length));
    scene.style.gridTemplateColumns = `repeat(${width}, var(--tile))`;
    rows.forEach((row, y) => [...row.padEnd(width, '.')].forEach((k, x) => {
      let bg, fg, ch;
      if ('ASCI'.includes(k)) [bg, fg, ch] = ['#3a3a3a', '#ffd75a', k];
      else if (k === '_') [bg, fg, ch] = ['#3a3a3a', '#3a3a3a', ' '];
      else {
        const [a, b, glyphs] = kinds[k];
        const v = hash(x, y);
        // Foil gets diagonal stripes; everything else a scattered shade.
        [bg, fg] = (k === 'f' ? ((x + y) >> 1) % 2 : v % 2) ? b : a;
        ch = glyphs[(v >> 3) % glyphs.length];
      }
      const tile = el('span', { text: ch });
      tile.style.background = bg;
      tile.style.color = fg;
      scene.append(tile);
    }));
  }
  drawScene();

  // ------------------------------------------------------------ views
  const appName = () => (state && state.name) || 'Asciiwraps Modloader';
  function show(next) {
    view = next;
    for (const name of ['home', 'configure', 'recommend', 'browse']) $('view-' + name).hidden = name !== next;
    // The launcher window widens for Configure and Browse only (main.js, setView).
    if (mode === 'launcher' && api.setView) api.setView(next).catch(() => {});
    document.title = next === 'configure' ? 'Configure themes and mods'
      : next === 'recommend' ? 'Recommended settings'
        : next === 'browse' ? (browsing === 'looks' ? 'Browse themes/soundpacks' : 'Browse mods') : appName();
    const heading = document.querySelector(`#view-${next} h2:not(.visually-hidden)`);
    const first = next === 'home' ? $('btn-play').hidden ? $('btn-configure') : $('btn-play') : heading;
    if (first) { if (first.tagName === 'H2') first.tabIndex = -1; first.focus(); }
    if (next === 'recommend') startRecommend();
  }
  for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => show('home'));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && view !== 'home' && !busy) show(view === 'browse' ? 'configure' : 'home');
  });

  // ------------------------------------------------------------ state
  async function refresh() {
    try { state = await api.state(); } catch (err) { return; }
    $('version').textContent = `${state.name} ${state.version}`;
    if (view === 'home') document.title = appName();
    renderLoaderUpdate();
    renderConfigure();
  }

  // Keeps keyboard focus on the same control across a re-render.
  function keepFocus(render) {
    const key = document.activeElement && document.activeElement.getAttribute('data-focus');
    render();
    if (key) {
      const again = document.querySelector(`[data-focus="${CSS.escape(key)}"]`);
      if (again) again.focus();
    }
  }

  // ------------------------------------------------------------ configure
  function notice(text, { error = false, applies = null } = {}) {
    const box = $('configure-notice');
    $('configure-notice-text').textContent = text;
    box.classList.toggle('error', error);
    $('notice-reload').hidden = !(applies === 'reload' && state && state.gameOpen);
    $('notice-restart').hidden = applies !== 'restart';
    box.hidden = !text;
  }
  const appliesText = applies => (applies === 'reload'
    ? 'Reload the game to apply this: mods start and stop when the game page loads.'
    : applies === 'restart'
      ? 'Restart the app to apply this: the game window was opened before this mod was installed.'
      : '');
  // The notice box is only for what needs the player: an error, or a reload
  // or restart to apply a change. A change that simply worked shows nothing
  // (the list itself shows it); done is kept by the callers for reading only.
  function showApplies(result, done) {   // eslint-disable-line no-unused-vars
    if (!result) return;
    if (!result.ok) {
      if (!result.cancelled) notice(result.error || 'That did not work.', { error: true });
      return;
    }
    notice(appliesText(result.applies), { applies: result.applies });
  }
  $('notice-reload').addEventListener('click', () => api.reloadGame());
  $('notice-restart').addEventListener('click', () => api.restartApp());

  // Themes and sound packs, framed like the mods, one line each: the name,
  // Enable/Disable and Delete (the one in use is outlined). One of each is in use at a time:
  // Enable switches to it, Disable goes back to the base (Original, None).
  // The base (id null) has no Delete and no Disable.
  function choiceList(container, kind, items, active, { pick, remove, base }) {
    const busy = () => { for (const b of container.querySelectorAll('button')) b.disabled = true; };
    const run = async (fn, done) => {
      busy();
      try {
        const result = await fn();
        if (result && !result.ok) { if (!result.cancelled) notice(result.error || 'That did not work.', { error: true }); }
        else notice('');   // worked: nothing to say (done is not shown)
      } finally { await refresh(); }
    };
    container.replaceChildren(...items.map(item => {
      const on = item.id === active;
      const isBase = item.id === null;
      const toggle = el('button', { type: 'button', class: 'mod-toggle', text: on ? (isBase ? 'In use' : 'Disable') : 'Enable', disabled: on && isBase, 'data-focus': kind + ':toggle:' + (item.id || '') });
      toggle.setAttribute('aria-label', (on ? (isBase ? item.name + ' is in use' : 'Disable ') : 'Enable ') + (on && isBase ? '' : item.name));
      toggle.addEventListener('click', () => run(() => pick(on ? null : item.id), on ? `${item.name} is off; ${base} is in use.` : `${item.name} is in use.`));
      const del = !isBase && el('button', { type: 'button', class: 'danger', text: 'Delete', 'data-focus': kind + ':delete:' + item.id });
      if (del) {
        del.setAttribute('aria-label', 'Delete ' + item.name);
        del.addEventListener('click', () => run(() => remove(item.id), `${item.name} was deleted.`));
      }
      // One line: the name (cut with an ellipsis when long; the full name on hover) and the buttons.
      return el('li', { class: 'mod choice' + (on ? ' active' : ' off') },
        el('div', { class: 'mod-head choice-head' },
          el('span', { class: 'mod-name choice-name', text: item.name, title: item.name }),
          // The base (no Delete) has its button on the right, where Delete is on the others.
          el('div', { class: 'mod-buttons' }, ...(del ? [toggle, del] : [el('span', { class: 'button-space', 'aria-hidden': 'true' }), toggle]))));
    }));
  }

  // The order of the type headings: these first, then any other type (each
  // its own heading, A to Z), then Other, and Game Optimization always last,
  // however many types there are.
  const TYPES = ['Interface', 'Utility'];
  const LAST_TYPES = ['Other', 'Game Optimization'];
  const typeRank = t => (TYPES.includes(t) ? TYPES.indexOf(t) : LAST_TYPES.includes(t) ? 1000 + LAST_TYPES.indexOf(t) : 500);
  const typeOrder = (a, b) => typeRank(a) - typeRank(b) || a.localeCompare(b);
  const openMods = new Set();   // mods whose frame is open
  // Type headings fold with an arrow; Game Optimization starts folded.
  const foldedTypes = new Set(['Game Optimization']);

  function modItem(m) {
    // Signed on this device: this PC's own key (developer mode), never shown as Verified.
    const device = m.signer === 'device';
    const badge = device
      ? el('span', { class: 'badge device', text: 'Signed on this device', title: 'Signed with this PC\'s own signing key (Developer mode). Nobody else has checked it, and it runs only on this PC.' })
      : m.verified
        ? el('span', { class: 'badge verified', text: 'Verified', title: 'Signed with the Asciiwraps mod key' })
        : el('span', { class: 'badge unsigned', text: 'Unsigned', title: 'Nobody has checked this mod' });
    const asks = el('ul', { class: 'mod-asks' },
      m.changesGameCode && el('li', { class: 'game-code', text: device ? 'Changes the game\'s code (signed on this device)' : 'Changes the game\'s code (only Verified mods may)' }),
      m.script && el('li', { text: 'State feed: your region, position, theme, world time, camera view, indoors, menu and window size (read-only)' }),
      m.script && el('li', { text: 'Its own saved data (up to 256 KB, deleted with the mod)' }),
      m.worker && el('li', { text: 'A background worker' }));
    if (!m.script) {
      // Game code only: no world of its own, so no state feed or network.
    } else if (m.verified) {
      if (m.network.length) for (const addr of m.network) asks.append(el('li', {}, 'Network: ', el('code', { text: addr })));
      else asks.append(el('li', { text: 'No network access' }));
    } else {
      asks.append(el('li', { text: 'No network access (unsigned mods never get any)' }));
      for (const addr of m.network) asks.append(el('li', {}, 'Network (ignored, unsigned): ', el('code', { text: addr })));
    }
    const toggle = el('button', { type: 'button', class: 'mod-toggle', text: m.enabled ? 'Disable' : 'Enable', 'data-focus': 'mod:' + m.id });
    toggle.setAttribute('aria-label', (m.enabled ? 'Disable ' : 'Enable ') + m.name);
    toggle.addEventListener('click', async () => {
      const want = !m.enabled;
      toggle.disabled = true;
      try { showApplies(await api.setModEnabled(m.id, want), want ? `${m.name} is on.` : `${m.name} is off.`); }
      finally { await refresh(); }
    });
    // Delete: every mod but the optimizations (switch those off instead).
    const remove = m.type !== 'Game Optimization' && el('button', { type: 'button', class: 'danger', text: 'Delete', 'data-focus': 'remove:' + m.id });
    if (remove) remove.setAttribute('aria-label', `Delete ${m.name}`);
    if (remove) remove.addEventListener('click', async () => {
      remove.disabled = true;
      try { showApplies(await api.removeMod(m.id), `${m.name} was deleted.`); }
      finally { await refresh(); }
    });
    // A frame per mod: name, type and tags, and Enable/Disable. The arrow
    // opens the rest; which frames are open survives a re-render.
    const bodyId = 'mod-body-' + m.id;
    const open = openMods.has(m.id);
    const arrow = el('button', { type: 'button', class: 'mod-arrow', text: open ? '▼' : '▶', 'data-focus': 'arrow:' + m.id });
    arrow.setAttribute('aria-expanded', String(open));
    arrow.setAttribute('aria-controls', bodyId);
    arrow.setAttribute('aria-label', (open ? 'Hide details of ' : 'Show details of ') + m.name);
    arrow.addEventListener('click', () => {
      if (openMods.has(m.id)) openMods.delete(m.id); else openMods.add(m.id);
      renderConfigure();
    });
    const meta = [m.version && 'Version ' + m.version, m.author && 'by ' + m.author].filter(Boolean).join(' ');
    const body = el('div', { class: 'mod-body', id: bodyId },
      m.description && el('p', { class: 'mod-desc', text: m.description }),
      m.details && el('p', { class: 'mod-details', text: m.details }),
      asks,
      m.modifiedBuiltin && el('p', { class: 'mod-note', text: 'Its files differ from the copy that came with the app, so app updates leave it as it is.' }),
      m.problem && el('p', { class: 'mod-problem', text: 'Not running: ' + m.problem }),
      meta && el('div', { class: 'mod-controls' }, el('span', { class: 'mod-meta', text: meta })));
    body.hidden = !open;
    return el('li', { class: 'mod' + (m.enabled ? '' : ' off') + (open ? ' open' : '') },
      // Arrow | name and tags (the tags wrap under the name when narrow) | button.
      el('div', { class: 'mod-head' },
        arrow,
        el('div', { class: 'mod-title' },
          el('span', { class: 'mod-name', text: m.name }),
          el('span', { class: 'mod-tags' },
            el('span', { class: 'badge type', text: m.type || 'Other', title: 'Type' }),
            badge,
            m.experimental && el('span', { class: 'badge experimental', text: 'Experimental' }),
            m.builtin && !device && el('span', { class: 'badge builtin', text: 'Built in' }),
            m.problem && el('span', { class: 'badge unsigned', text: 'Not running' }))),
        el('div', { class: 'mod-buttons' }, toggle, remove)),
      body);
  }

  function renderConfigure() {
    if (!state) return;
    keepFocus(() => {
      $('mods-off').hidden = state.modsEnabled;
      choiceList($('theme-list'), 'theme', [{ id: null, name: 'Original' }, ...state.themes.list], state.themes.active,
        { pick: id => api.setTheme(id), remove: id => api.removeTheme(id), base: 'Original' });
      choiceList($('pack-list'), 'pack', [{ id: null, name: 'None' }, ...state.packs.list], state.packs.active,
        { pick: id => api.setSoundPack(id), remove: id => api.removeSoundPack(id), base: 'None' });

      // Grouped by type, under a heading each; Game Optimization last.
      const list = $('mod-list');
      const groups = new Map();
      for (const m of state.scriptMods) {
        const type = typeof m.type === 'string' && m.type.trim() ? m.type.trim() : 'Other';
        if (!groups.has(type)) groups.set(type, []);
        groups.get(type).push(m);
      }
      const order = [...groups.keys()].sort(typeOrder);
      if (!order.length) list.replaceChildren(el('li', { class: 'empty', text: 'No mods installed.' }));
      else {
        list.replaceChildren(...order.map(type => {
          const headingId = 'mod-type-' + type.toLowerCase().replace(/[^a-z]+/g, '-');
          // Numbers in names sort by value: "Optimization Mod #2" before "#10".
          const items = groups.get(type).slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
          const folded = foldedTypes.has(type);
          const groupId = headingId + '-list';
          const fold = el('button', { type: 'button', class: 'group-fold', id: headingId, 'data-focus': 'type:' + type },
            el('span', { class: 'fold-arrow', text: folded ? '▶' : '▼' }),
            el('span', { text: type }),
            el('span', { class: 'group-count', text: `(${items.length})` }));
          fold.setAttribute('aria-expanded', String(!folded));
          fold.setAttribute('aria-controls', groupId);
          fold.addEventListener('click', () => {
            if (foldedTypes.has(type)) foldedTypes.delete(type); else foldedTypes.add(type);
            renderConfigure();
          });
          const mods = el('ul', { class: 'mods', id: groupId }, ...items.map(modItem));
          mods.hidden = folded;
          const group = el('li', { class: 'mod-group' + (folded ? ' folded' : '') }, el('h4', {}, fold), mods);
          group.setAttribute('aria-labelledby', headingId);
          return group;
        }));
      }

      const allow = $('allow-unsigned');
      allow.checked = state.allowUnsigned;
      allow.disabled = false;
      allow.setAttribute('data-focus', 'allow-unsigned');

      // Logs: what the mod index did this run (removed, updated, downloaded,
      // failed), then the standing warnings (unsigned mods, network access).
      const warnings = [];
      const ix = state.modIndex;
      if (ix) {
        for (const n of ix.notices) {
          warnings.push(el('li', { class: 'removed' },
            el('strong', { text: n.name }), ` was removed: the mod index no longer offers it${n.reason ? ` (${n.reason})` : ''}. It was uninstalled and cannot be installed again.`));
        }
        for (const c of (ix.status && ix.status.changes) || []) {
          warnings.push(el('li', { class: 'updated' },
            el('strong', { text: c.name }), c.from ? ` was updated from ${c.from} to ${c.version}.` : ` ${c.version} was downloaded.`));
        }
        for (const e of (ix.status && ix.status.errors) || []) {
          const named = state.scriptMods.find(m => m.id === e.id);
          warnings.push(el('li', { class: 'unsigned' }, el('strong', { text: e.name || (named ? named.name : e.id) }), ` could not be updated: ${e.error}`));
        }
      }
      for (const m of state.scriptMods) {
        if (m.signer === 'device') {
          warnings.push(el('li', { class: 'unsigned' },
            el('strong', { text: m.name }), ' is signed on this device: nobody else has checked it, and it runs only on this PC while Developer mode is on.'));
          for (const addr of m.network) warnings.push(el('li', {}, el('strong', { text: m.name }), ' can connect to ', el('code', { text: addr })));
        } else if (!m.verified) {
          warnings.push(el('li', { class: 'unsigned' },
            el('strong', { text: m.name }), ` is unsigned: nobody has checked it. If it is on, it can read and change the game page${m.enabled ? '' : ' (it is off now)'}.`));
        } else {
          for (const addr of m.network) warnings.push(el('li', {}, el('strong', { text: m.name }), ' can connect to ', el('code', { text: addr })));
        }
      }
      $('warning-list').replaceChildren(...(warnings.length ? warnings : [el('li', { class: 'empty', text: 'Nothing to show.' })]));
      renderIndex();
      renderDeveloper();
    });
  }

  // ------------------------------------------------------------ the mod index
  // The two auto-update switches and the index's mods that are not
  // installed, each with Download. What the index removed, updated or could
  // not install is in Logs (renderConfigure).
  const sizeText = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  function renderIndex() {
    const ix = state.modIndex;
    for (const which of ['optimizations', 'mods', 'looks']) {
      const toggle = $('auto-update-' + which);
      toggle.disabled = !ix;
      toggle.checked = !!(ix && ix.autoUpdate && ix.autoUpdate[which]);
      toggle.setAttribute('data-focus', 'auto-update-' + which);
    }
    const st = ix && ix.status;
    $('index-status').textContent = !st ? ''
      : st.busy ? 'Checking the mod index…'
        : st.ok === false ? 'The mod index could not be checked (offline?); the next start tries again.' : '';
    renderBrowse();
  }

  // ------------------------------------------------------------ browse
  // Browse mods / Browse themes/soundpacks (from Configure): what the mod
  // index offers that is not installed, one line each, with Download. Back
  // (and Esc) return to Configure.
  let browsing = 'mods';   // 'mods' or 'looks'
  function browseNotice(text, error = false) {
    $('browse-notice-text').textContent = text;
    $('browse-notice').classList.toggle('error', error);
    $('browse-notice').hidden = !text;
  }
  function renderBrowse() {
    const ix = state && state.modIndex;
    const looks = browsing === 'looks';
    $('browse-title').textContent = looks ? 'Browse themes/soundpacks' : 'Browse mods';
    const st = ix && ix.status;
    $('browse-status').textContent = !ix ? 'The mod index is not available.'
      : st && st.busy ? 'Checking the mod index…'
        : st && st.ok === false ? 'The mod index could not be checked (offline?); this is the last list the app saw.' : '';
    // Optimizations come with the loader and update on their own: not offered here.
    const items = !ix ? [] : looks ? (ix.availableLooks || []) : ix.available.filter(m => m.type !== 'Game Optimization');
    const list = $('browse-list');
    if (!items.length) {
      list.replaceChildren(el('li', { class: 'empty', text: looks ? 'No themes or sound packs to download yet.' : 'No mods to download yet.' }));
      return;
    }
    list.replaceChildren(...items.map(m => {
      const key = (looks ? m.kind + ':' : '') + m.id;
      const b = el('button', { type: 'button', text: m.installed ? 'Installed' : m.downloading ? 'Downloading…' : 'Download', disabled: !!(m.installed || m.downloading), 'data-focus': 'download:' + key });
      b.setAttribute('aria-label', m.installed ? `${m.name} is installed` : `Download ${m.name}`);
      b.addEventListener('click', async () => {
        b.disabled = true;
        b.textContent = 'Downloading…';
        try {
          const r = looks ? await api.downloadIndexLook(m.kind, m.id) : await api.downloadIndexMod(m.id);
          if (r && !r.ok) browseNotice(r.error || 'That did not work.', true);
          // Worked: it leaves the list; only a reload or restart it needs is said.
          else browseNotice(r && r.applies === 'reload' ? `Reload the game to use ${m.name}.`
            : r && r.applies === 'restart' ? `Restart the app to use ${m.name}.` : '');
        } finally { await refresh(); }
      });
      const kindText = looks ? (m.kind === 'theme' ? 'Theme' : 'Sound pack') : m.type;
      return el('li', { class: 'mod browse-item' },
        el('div', { class: 'mod-head choice-head' },
          el('div', { class: 'mod-title' },
            el('span', { class: 'mod-name choice-name', text: m.name, title: m.name }),
            el('span', { class: 'mod-tags' },
              el('span', { class: 'badge type', text: kindText }),
              el('span', { class: 'mod-meta', text: `Version ${m.version}, ${sizeText(m.size)}${m.declined ? ', deleted by you' : ''}` }))),
          el('div', { class: 'mod-buttons' }, b)));
    }));
  }
  function openBrowse(which) {
    browsing = which;
    browseNotice('');
    renderBrowse();
    show('browse');
  }
  $('btn-browse-mods').addEventListener('click', () => openBrowse('mods'));
  $('btn-browse-looks').addEventListener('click', () => openBrowse('looks'));
  $('browse-back').addEventListener('click', () => show('configure'));

  $('allow-unsigned').addEventListener('change', async e => {
    const want = e.target.checked;
    e.target.disabled = true;
    try { showApplies(await api.setAllowUnsigned(want), want ? 'Unsigned mods are allowed.' : 'Unsigned mods are not allowed.'); }
    finally { await refresh(); }
  });
  const autoUpdateDone = {
    optimizations: on => (on ? 'Optimizations are downloaded and updated automatically.' : 'Optimizations are not downloaded or updated automatically; removed mods are still taken out.'),
    mods: on => (on ? 'Downloaded mods are updated automatically.' : 'Mods are not updated automatically; removed mods are still taken out.'),
    looks: on => (on ? 'Your themes and sound packs are updated automatically.' : 'Themes and sound packs are not updated automatically.'),
  };
  for (const which of ['optimizations', 'mods', 'looks']) {
    $('auto-update-' + which).addEventListener('change', async e => {
      const want = e.target.checked;
      e.target.disabled = true;
      try { showApplies(await api.setAutoUpdate(which, want), autoUpdateDone[which](want)); }
      finally { await refresh(); }
    });
  }
  $('btn-add').addEventListener('click', async () => {
    const b = $('btn-add');
    b.disabled = true;
    try { await api.addFiles(); } finally { b.disabled = false; await refresh(); }
  });

  // ------------------------------------------------------------ developer mode
  // The switch on Recommended settings' title line, and Configure > Developer
  // (only while it is on). The key itself never reaches this page.
  function renderDeveloper() {
    const on = !!state.developerMode;
    const box = $('developer-mode');
    box.checked = on;
    box.disabled = false;
    box.setAttribute('data-focus', 'developer-mode');
    $('developer-panel').hidden = !on;
    for (const id of ['btn-copy-key', 'btn-new-key']) $(id).setAttribute('data-focus', id);
    const k = state.deviceKey;
    if (on && k && !$('developer-status').dataset.sticky) {
      // Nothing about the key itself is ever shown (a screen share could catch it).
      $('developer-status').textContent = !k.exists ? 'There is no signing key on this PC yet.'
        : k.encrypted ? '' : 'The key is stored unencrypted: Windows encryption was not available.';
    }
  }
  function developerStatus(text, error = false) {
    const s = $('developer-status');
    s.textContent = text;
    s.classList.toggle('error', error);
    s.dataset.sticky = text ? '1' : '';
  }
  $('developer-mode').addEventListener('change', async e => {
    const want = e.target.checked;
    e.target.disabled = true;
    developerStatus('');
    try {
      const r = await api.setDeveloperMode(want);
      if (r && !r.ok && !r.cancelled) recStatus(r.error || 'That did not work.', true);
      else if (r && r.ok && r.applies === 'reload') notice(appliesText('reload'), { applies: 'reload' });
    } finally { await refresh(); }
  });
  $('btn-copy-key').addEventListener('click', async () => {
    const b = $('btn-copy-key');
    b.disabled = true;
    try {
      const r = await api.copySigningKey();
      if (r && r.ok) developerStatus('The signing key is on the clipboard. Paste it into a file only you can read, and never share it.');
      else if (r && !r.cancelled) developerStatus(r.error || 'That did not work.', true);
    } finally { b.disabled = false; await refresh(); }
  });
  $('btn-new-key').addEventListener('click', async () => {
    const b = $('btn-new-key');
    b.disabled = true;
    try {
      const r = await api.newSigningKey();
      if (r && r.ok) {
        developerStatus('A new key was made. Mods signed with the old key no longer run; sign them again with the new key.');
        if (r.applies === 'reload') notice(appliesText('reload'), { applies: 'reload' });
      } else if (r && !r.cancelled) developerStatus(r.error || 'That did not work.', true);
    } finally { b.disabled = false; await refresh(); }
  });

  // ------------------------------------------------------------ recommended settings
  let busy = false;
  const recButtons = ['btn-apply', 'btn-cancel', 'btn-undo', 'btn-reload-game', 'btn-retry'];
  function recStatus(text, error = false) {
    $('recommend-status').textContent = text;
    $('recommend-status').classList.toggle('error', error);
  }
  function showButtons(...ids) { for (const id of recButtons) $(id).hidden = !ids.includes(id); }
  function table(rows, { caption, before, after }) {
    $('recommend-caption').textContent = caption;
    $('col-before').textContent = before;
    $('col-after').textContent = after;
    $('recommend-rows').replaceChildren(...rows.map(r => el('tr', { class: r.changes ? 'changes' : 'same' },
      el('th', { scope: 'row', text: r.label }),
      el('td', { class: 'value', text: r.beforeText, title: r.before === null ? '' : r.before }),
      el('td', { class: 'value after', title: r.after === null ? '' : r.after }, r.afterText, !r.changes && el('span', { class: 'no-change', text: ' (no change)' })))));
    $('recommend-table').hidden = !rows.length;
  }

  async function startRecommend() {
    if (busy) return;
    busy = true;
    showButtons();
    $('recommend-table').hidden = true;
    $('hardware').textContent = '';
    recStatus("Reading this PC's hardware and the game's current settings…");
    try {
      const p = await api.proposeSettings();
      $('hardware').textContent = p.hardware ? 'This PC: ' + p.hardware : '';
      if (!p.ok) {
        recStatus('Could not read the game\'s settings, so nothing was changed. ' + (p.error || ''), true);
        showButtons('btn-retry', 'btn-cancel');
        return;
      }
      const changing = p.rows.filter(r => r.changes).length;
      table(p.rows, { caption: 'Recommended: ' + p.summary, before: 'Now', after: 'Recommended' });
      if (changing) {
        recStatus(`${changing} setting${changing === 1 ? '' : 's'} would change. Apply to write ${changing === 1 ? 'it' : 'them'}; Cancel changes nothing.`);
        showButtons('btn-apply', 'btn-cancel', ...(p.canUndo ? ['btn-undo'] : []));
      } else {
        recStatus('Your settings already match the recommendation. Nothing to change.');
        showButtons('btn-cancel', ...(p.canUndo ? ['btn-undo'] : []));
        $('btn-cancel').textContent = 'Back';
      }
    } catch (err) {
      recStatus('Something went wrong: ' + (err && err.message || err), true);
      showButtons('btn-retry', 'btn-cancel');
    } finally { busy = false; }
  }

  $('btn-retry').addEventListener('click', () => startRecommend());
  $('btn-cancel').addEventListener('click', () => { $('btn-cancel').textContent = 'Cancel'; show('home'); });
  $('btn-apply').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    showButtons();
    recStatus('Writing the settings…');
    try {
      const r = await api.applySettings();
      if (!r.ok) {
        recStatus('Nothing was changed. ' + (r.error || ''), true);
        showButtons('btn-retry', 'btn-cancel');
        return;
      }
      if (!r.rows.length) {
        recStatus('Your settings already matched; nothing was written.');
        showButtons('btn-cancel');
        $('btn-cancel').textContent = 'Back';
        return;
      }
      table(r.rows, { caption: 'Changed', before: 'Before', after: 'After' });
      recStatus(r.gameOpen
        ? 'Applied. The game reads these when it loads: reload it to use them (this takes you back to the title screen).'
        : 'Applied. The game uses them the next time it starts.');
      showButtons('btn-undo', 'btn-cancel', ...(r.gameOpen ? ['btn-reload-game'] : []));
      $('btn-cancel').textContent = 'Done';
      $('btn-undo').focus();
    } finally { busy = false; }
  });
  $('btn-undo').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    showButtons();
    recStatus('Putting the previous values back…');
    try {
      const r = await api.undoSettings();
      if (!r.ok) {
        recStatus('Undo did not work. ' + (r.error || ''), true);
        showButtons('btn-undo', 'btn-cancel');
        return;
      }
      $('recommend-table').hidden = true;
      recStatus(r.gameOpen ? 'The previous values are back. Reload the game to use them.' : 'The previous values are back.');
      showButtons('btn-cancel', ...(r.gameOpen ? ['btn-reload-game'] : []));
      $('btn-cancel').textContent = 'Done';
      $('btn-cancel').focus();
    } finally { busy = false; }
  });
  $('btn-reload-game').addEventListener('click', () => api.reloadGame());

  // ------------------------------------------------------------ home
  // The loader's own update (main.js, loader-update.js): a warning line with
  // Update when a newer release is out on this channel; the download's
  // progress and any error in the same place.
  let updating = false;
  const mbText = n => (n / 1048576).toFixed(1);
  function renderLoaderUpdate() {
    const u = state && state.loaderUpdate;
    const box = $('loader-update');
    const shown = !!u && (['available', 'downloading', 'verifying', 'installing', 'quitting', 'blocked'].includes(u.state) || (u.state === 'error' && !!u.error));
    box.hidden = !shown;
    if (!shown) return;
    const outdated = u.latest ? `${appName()} is out of date: ${u.current} → ${u.latest}.` : '';
    // How big the download is, and that a small one is quick.
    const size = u.download ? `${mbText(u.download)} MB` : '';
    const bar = $('loader-update-progress');
    const button = $('btn-update-loader');
    let text = u.how === 'code' ? `${outdated} Small update, takes a few seconds.` : outdated;
    bar.hidden = true;
    button.hidden = false;
    button.textContent = size && u.how !== 'page' ? `Update (${size})` : 'Update';
    button.disabled = updating;
    $('btn-loader-page').hidden = true;
    if (u.state === 'downloading') {
      const part = u.total ? u.received / u.total : 0;
      text = `Downloading ${u.latest}… ${Math.floor(part * 100)}% (${mbText(u.received)} of ${mbText(u.total)} MB)`;
      bar.hidden = false;
      bar.value = part;
      button.disabled = true;
    } else if (u.state === 'verifying') {
      text = `Checking the download of ${u.latest}…`;
      button.disabled = true;
    } else if (u.state === 'installing' || u.state === 'quitting') {
      text = `Installing ${u.latest}: the app closes and starts again…`;
      button.disabled = true;
    } else if (u.state === 'blocked') {
      text = `${outdated} ${u.error}`.trim();
      button.hidden = true;
      $('btn-loader-page').hidden = false;
    } else if (u.state === 'error') {
      text = (outdated ? outdated + ' ' : '') + 'The update did not work: ' + u.error;
      button.textContent = 'Try again';
      button.hidden = !u.latest;
    }
    box.classList.toggle('error', u.state === 'error');
    $('loader-update-text').textContent = text;
  }
  $('btn-update-loader').addEventListener('click', async () => {
    if (updating) return;
    updating = true;
    $('btn-update-loader').disabled = true;
    try { await api.updateLoader(); } catch {}
    finally { updating = false; await refresh(); }
  });
  $('btn-loader-page').addEventListener('click', () => api.openLoaderDownloadPage());

  $('btn-play').addEventListener('click', () => { $('btn-play').disabled = true; api.play(); });
  $('btn-configure').addEventListener('click', () => show('configure'));
  $('btn-recommend').addEventListener('click', () => show('recommend'));
  $('btn-uninstall').addEventListener('click', () => api.uninstall());
  $('btn-exit').addEventListener('click', () => window.close());

  // The Configure window opened from the game has no Play or Uninstall.
  if (mode === 'configure') for (const node of document.querySelectorAll('[data-launcher-only]')) node.hidden = true;

  api.onChanged(() => refresh());
  // A share link for a mod the player lacks opens Browse mods (main.js).
  let started = false;
  let browseWanted = false;
  if (api.onOpenBrowse) api.onOpenBrowse(() => { if (started) refresh().then(() => openBrowse('mods')); else browseWanted = true; });
  refresh().then(() => { started = true; if (browseWanted) openBrowse('mods'); else show(view); });
})();
