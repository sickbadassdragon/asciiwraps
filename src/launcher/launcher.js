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

  // ------------------------------------------------------------ views
  function show(next) {
    view = next;
    for (const name of ['home', 'configure', 'recommend']) $('view-' + name).hidden = name !== next;
    document.title = next === 'configure' ? 'Configure themes and mods'
      : next === 'recommend' ? 'Recommended settings' : 'Asciilands Desktop';
    const heading = document.querySelector(`#view-${next} h2:not(.visually-hidden)`);
    const first = next === 'home' ? $('btn-play').hidden ? $('btn-configure') : $('btn-play') : heading;
    if (first) { if (first.tagName === 'H2') first.tabIndex = -1; first.focus(); }
    if (next === 'recommend') startRecommend();
  }
  for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => show('home'));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && view !== 'home' && !busy) show('home');
  });

  // ------------------------------------------------------------ state
  async function refresh() {
    try { state = await api.state(); } catch (err) { return; }
    $('version').textContent = 'Version ' + state.version;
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
  function showApplies(result, done) {
    if (!result) return;
    if (!result.ok) {
      if (!result.cancelled) notice(result.error || 'That did not work.', { error: true });
      return;
    }
    const text = appliesText(result.applies);
    notice(text || done || '', { applies: result.applies });
  }
  $('notice-reload').addEventListener('click', () => api.reloadGame());
  $('notice-restart').addEventListener('click', () => api.restartApp());

  function radioList(container, name, items, active, onPick) {
    container.replaceChildren(...items.map(item => {
      const input = el('input', { type: 'radio', name, value: item.id === null ? '' : item.id, checked: item.id === active, 'data-focus': name + ':' + (item.id || '') });
      input.addEventListener('change', async () => {
        if (!input.checked) return;
        for (const r of container.querySelectorAll('input')) r.disabled = true;
        try {
          const result = await onPick(item.id);
          if (result && !result.ok) notice(result.error || 'That did not work.', { error: true });
        } finally { await refresh(); }
      });
      return el('label', {}, input, el('span', { text: item.name }));
    }));
  }

  // The order of the type headings; anything else goes last.
  const TYPES = ['Game Optimization', 'Interface', 'Utility', 'Other'];
  const openMods = new Set();   // mods whose frame is open

  function modItem(m) {
    const badge = m.verified
      ? el('span', { class: 'badge verified', text: 'Verified', title: 'Signed with the Asciiwraps mod key' })
      : el('span', { class: 'badge unsigned', text: 'Unsigned', title: 'Nobody has checked this mod' });
    const asks = el('ul', { class: 'mod-asks' },
      m.changesGameCode && el('li', { class: 'game-code', text: 'Changes the game\'s code (only Verified mods may)' }),
      m.script && el('li', { text: 'State feed: your region, position and the theme in use (read-only)' }),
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
    const remove = el('button', { type: 'button', class: 'danger', text: 'Remove', 'data-focus': 'remove:' + m.id });
    remove.setAttribute('aria-label', `Remove ${m.name}`);
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try { showApplies(await api.removeMod(m.id), `${m.name} was removed.`); }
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
      el('div', { class: 'mod-controls' }, el('span', { class: 'mod-meta', text: meta }), remove));
    body.hidden = !open;
    return el('li', { class: 'mod' + (m.enabled ? '' : ' off') + (open ? ' open' : '') },
      el('div', { class: 'mod-head' },
        arrow,
        el('span', { class: 'mod-name', text: m.name }),
        el('span', { class: 'badge type', text: m.type || 'Other', title: 'Type' }),
        badge,
        m.experimental && el('span', { class: 'badge experimental', text: 'Experimental' }),
        m.builtin && el('span', { class: 'badge builtin', text: 'Built in' }),
        m.problem && el('span', { class: 'badge unsigned', text: 'Not running' }),
        el('span', { class: 'mod-spacer' }),
        toggle),
      body);
  }

  function renderConfigure() {
    if (!state) return;
    keepFocus(() => {
      $('mods-off').hidden = state.modsEnabled;
      radioList($('theme-list'), 'theme', [{ id: null, name: 'Original' }, ...state.themes.list], state.themes.active, id => api.setTheme(id));
      radioList($('pack-list'), 'pack', [{ id: null, name: 'None' }, ...state.packs.list], state.packs.active, id => api.setSoundPack(id));

      // Grouped by type, under a heading each; Game Optimization first.
      const list = $('mod-list');
      const groups = new Map();
      for (const m of state.scriptMods) {
        const type = TYPES.includes(m.type) ? m.type : 'Other';
        if (!groups.has(type)) groups.set(type, []);
        groups.get(type).push(m);
      }
      const order = TYPES.filter(t => groups.has(t));
      if (!order.length) list.replaceChildren(el('li', { class: 'empty', text: 'No mods installed.' }));
      else {
        list.replaceChildren(...order.map(type => {
          const headingId = 'mod-type-' + type.toLowerCase().replace(/[^a-z]+/g, '-');
          // Numbers in names sort by value: "Optimization Mod #2" before "#10".
          const items = groups.get(type).slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
          const group = el('li', { class: 'mod-group' },
            el('h4', { id: headingId, text: type }),
            el('ul', { class: 'mods' }, ...items.map(modItem)));
          group.setAttribute('aria-labelledby', headingId);
          return group;
        }));
      }

      const allow = $('allow-unsigned');
      allow.checked = state.allowUnsigned;
      allow.disabled = false;
      allow.setAttribute('data-focus', 'allow-unsigned');

      const warnings = [];
      for (const m of state.scriptMods) {
        if (!m.verified) {
          warnings.push(el('li', { class: 'unsigned' },
            el('strong', { text: m.name }), ` is unsigned: nobody has checked it. If it is on, it can read and change the game page${m.enabled ? '' : ' (it is off now)'}.`));
        } else {
          for (const addr of m.network) warnings.push(el('li', {}, el('strong', { text: m.name }), ' can connect to ', el('code', { text: addr })));
        }
      }
      $('warning-list').replaceChildren(...(warnings.length ? warnings : [el('li', { class: 'empty', text: 'No warnings.' })]));
    });
  }

  $('allow-unsigned').addEventListener('change', async e => {
    const want = e.target.checked;
    e.target.disabled = true;
    try { showApplies(await api.setAllowUnsigned(want), want ? 'Unsigned mods are allowed.' : 'Unsigned mods are not allowed.'); }
    finally { await refresh(); }
  });
  $('btn-add').addEventListener('click', async () => {
    const b = $('btn-add');
    b.disabled = true;
    try { await api.addFiles(); } finally { b.disabled = false; await refresh(); }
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
      el('td', { class: 'value after', text: r.changes ? r.afterText : r.afterText + ' (no change)', title: r.after === null ? '' : r.after }),
      el('td', { text: r.why || '' }))));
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
  $('btn-play').addEventListener('click', () => { $('btn-play').disabled = true; api.play(); });
  $('btn-configure').addEventListener('click', () => show('configure'));
  $('btn-recommend').addEventListener('click', () => show('recommend'));
  $('btn-uninstall').addEventListener('click', () => api.uninstall());
  $('btn-exit').addEventListener('click', () => window.close());

  // The Configure window opened from the game has no Play or Uninstall.
  if (mode === 'configure') for (const node of document.querySelectorAll('[data-launcher-only]')) node.hidden = true;

  api.onChanged(() => refresh());
  refresh().then(() => show(view));
})();
