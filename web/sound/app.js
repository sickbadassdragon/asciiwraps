// Sound pack editor: maps the game's sound ids to audio files and writes an
// .asciisound pack. Everything stays in this browser (IndexedDB).
import { makeZip, readZip } from '../shared/zip.js';
import { openStore, debounce } from '../shared/store.js';
import { CATEGORIES } from './catalog.js';
import * as pack from './pack.js';
import * as player from './player.js';

const $ = sel => document.querySelector(sel);
const store = openStore('asciiwraps-sound-editor');

// ---------------------------------------------------------------- catalog
const EVENTS = new Map();                 // id -> { id, name, when, category, ... }
for (const cat of CATEGORIES) for (const ev of cat.events) EVENTS.set(ev.id, { ...ev, category: cat.name });
const IDS = [...EVENTS.keys()];
const OTHER = 'Other ids from an imported file';

// ---------------------------------------------------------------- state
// library: [{ id, name, size, type, duration, undecodable }]; the Blobs are
// stored apart, under "blob:<id>" (and music files under "music:<name>").
function freshState() {
  return {
    v: 1,
    info: { id: '', name: '', author: '', version: 1, description: '', license: '' },
    volume: 1,
    events: {},
    library: [],
    music: null,             // { json: text, files: [{ name, size }] } from an import
    selected: 'ui_tick',
    open: {},                // category name -> collapsed?
  };
}
let state = freshState();
const blobs = new Map();     // library id -> Blob (cache)
const seqCursor = new Map(); // event key -> index of the clip to play next (sequence)
const lastPick = new Map();  // event key -> index played last (random)

const libById = id => state.library.find(item => item.id === id);
const nameOf = id => libById(id)?.name || null;
async function blobOf(id) {
  if (!blobs.has(id)) { const b = await store.get('blob:' + id); if (b) blobs.set(id, b); }
  return blobs.get(id) || null;
}
const entryOf = key => state.events[key];
function ensureEntry(key) {
  if (!state.events[key]) state.events[key] = pack.newEntry();
  return state.events[key];
}
const isReplaced = e => !!e && e.mode === 'replace' && e.clips.length > 0;
const hasWork = () => state.library.length > 0 || Object.values(state.events).some(e => e.mode !== 'game')
  || !!(state.info.id || state.info.name) || !!state.music;

// ---------------------------------------------------------------- saving
const savedEl = $('#saved');
async function saveState() {
  try {
    await store.set('state', state);
    savedEl.textContent = 'Saved in this browser';
    savedEl.classList.remove('bad');
  } catch (err) {
    savedEl.textContent = 'Could not save: ' + (err && err.message || err);
    savedEl.classList.add('bad');
  }
}
const saveLater = debounce(saveState, 300);
function changed() { savedEl.textContent = 'Saving…'; saveLater(); }
addEventListener('pagehide', () => { store.set('state', state).catch(() => {}); });

// ---------------------------------------------------------------- helpers
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const fmtSize = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B';
const fmtTime = s => s == null ? '?' : s < 10 ? s.toFixed(2) + ' s' : s < 60 ? s.toFixed(1) + ' s' : Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
const num = (v, lo, hi, fallback) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback; };
const MIME = { '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac' };
const isPackFile = name => /\.(asciisound|zip|theme)$/i.test(name);

let toastTimer = 0;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

// A modal with buttons; resolves the value of the button pressed (or null).
const dialog = $('#dialog');
function ask({ title, body = [], buttons = [{ label: 'OK', value: true, primary: true }], cancel = 'Cancel', wide = false }) {
  return new Promise(resolve => {
    dialog.replaceChildren();
    dialog.className = wide ? 'wide' : '';
    const done = value => { dialog.close(); resolve(value); };
    dialog.append(
      h('h2', { text: title }),
      h('div', { class: 'dialog-body' }, body),
      h('div', { class: 'dialog-buttons' },
        cancel ? h('button', { type: 'button', text: cancel, onclick: () => done(null) }) : null,
        buttons.map(b => h('button', { type: 'button', class: b.primary ? 'primary' : '', text: b.label, onclick: () => done(typeof b.value === 'function' ? b.value() : b.value) }))),
    );
    dialog.oncancel = e => { e.preventDefault(); done(null); };
    dialog.showModal();
    const primary = dialog.querySelector('.dialog-buttons .primary');
    if (primary) primary.focus();
  });
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------------------------------------------------------------- library
// Adds audio files to the library. Returns the library ids, in the order of
// the files (a file already in the library, same name and size, is reused).
async function addFiles(files) {
  const ids = [], refused = [], big = [];
  const taken = new Set(state.library.map(item => item.name.toLowerCase()));
  for (const file of files) {
    if (!pack.isAudioName(file.name)) { refused.push(file.name); continue; }
    const clean = pack.cleanFileName(file.name);
    const same = state.library.find(item => item.name === clean && item.size === file.size);
    if (same) { ids.push(same.id); continue; }
    const name = pack.uniqueName(clean, taken);
    taken.add(name.toLowerCase());
    const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const blob = file.type ? file : new Blob([file], { type: MIME[pack.extOf(name)] || '' });
    await store.set('blob:' + id, blob);
    blobs.set(id, blob);
    const item = { id, name, size: file.size, type: pack.extOf(name), duration: null };
    state.library.push(item);
    if (file.size > pack.BIG_EFFECT) big.push(name);
    ids.push(id);
    measure(item);
  }
  const notes = [];
  if (refused.length) notes.push(`Not added, not an audio type the app plays (ogg, mp3, wav, m4a, aac, opus, flac): ${refused.join(', ')}.`);
  if (big.length) notes.push(`Over 2 MB, large for an effect: ${big.join(', ')}.`);
  if (notes.length) toast(notes.join(' '));
  changed();
  renderLibrary();
  return ids;
}

async function measure(item) {
  const blob = await blobOf(item.id);
  const buffer = blob ? await player.decode(item.id, blob) : null;
  item.duration = buffer ? buffer.duration : null;
  item.undecodable = !buffer;
  changed();
  renderLibrary();
  if (state.selected && entryOf(state.selected)?.clips.includes(item.id)) renderEditor();
}

async function removeFromLibrary(ids) {
  for (const id of ids) {
    state.library = state.library.filter(item => item.id !== id);
    for (const entry of Object.values(state.events)) entry.clips = entry.clips.filter(c => c !== id);
    blobs.delete(id);
    player.forget(id);
    await store.del('blob:' + id);
  }
  changed();
  renderAll();
}

const usedBy = id => Object.entries(state.events).filter(([, e]) => e.clips.includes(id)).map(([k]) => k);

async function previewClip(id, level = 1, rate = [1, 1]) {
  const blob = await blobOf(id);
  const played = blob && await player.play(id, blob, { level, rate });
  if (!played) toast(`${nameOf(id) || 'This file'} can't be played in this browser.`);
  return played;
}

// ---------------------------------------------------------------- event list
const listEl = $('#event-list');
const searchEl = $('#search');
const filterEl = $('#filter');

function eventInfo(key) {
  if (EVENTS.has(key)) return EVENTS.get(key);
  const wild = key.endsWith('*');
  return { id: key, name: wild ? `Every "${key.slice(0, -1)}…" sound` : key, category: OTHER, other: true,
    when: wild ? `Every sound whose id starts with "${key.slice(0, -1)}", unless that id has its own entry` : 'Not a sound the game is known to play; kept in case it does' };
}

function stateLabel(entry) {
  if (!entry || entry.mode === 'game') return '';
  if (entry.mode === 'silent') return 'silent';
  const n = entry.clips.length;
  if (!n) return 'no file';
  return n === 1 ? '1 sound' : `${n} · ${entry.order === 'sequence' ? 'in order' : 'random'}`;
}

function categories() {
  const out = CATEGORIES.map(c => ({ name: c.name, events: c.events.map(e => eventInfo(e.id)) }));
  const others = Object.keys(state.events).filter(k => !EVENTS.has(k)).sort();
  if (others.length) out.push({ name: OTHER, events: others.map(eventInfo) });
  return out;
}

function matches(ev, query, filter) {
  const entry = entryOf(ev.id);
  if (filter === 'replaced' && !isReplaced(entry)) return false;
  if (filter === 'game' && entry && entry.mode !== 'game') return false;
  if (filter === 'silent' && !(entry && entry.mode === 'silent')) return false;
  if (filter === 'unreachable' && !ev.unreachable) return false;
  if (!query) return true;
  return (ev.name + ' ' + ev.id + ' ' + ev.when + ' ' + ev.category).toLowerCase().includes(query);
}

function renderList() {
  const query = searchEl.value.trim().toLowerCase();
  const filter = filterEl.value;
  const frag = document.createDocumentFragment();
  let shown = 0;
  for (const cat of categories()) {
    const events = cat.events.filter(ev => matches(ev, query, filter));
    if (!events.length) continue;
    shown += events.length;
    const done = cat.events.filter(ev => { const e = entryOf(ev.id); return e && e.mode !== 'game'; }).length;
    const collapsed = !query && state.open[cat.name] === false;
    const head = h('button', { type: 'button', class: 'cat-head', 'aria-expanded': String(!collapsed),
      onclick: () => { state.open[cat.name] = collapsed; changed(); renderList(); } },
      h('span', { class: 'chev', text: collapsed ? '▸' : '▾' }), h('span', { text: cat.name }),
      h('span', { class: 'count', text: done ? `${done}/${cat.events.length}` : String(cat.events.length) }));
    const group = h('div', { class: 'cat' }, head);
    if (!collapsed) {
      for (const ev of events) {
        const entry = entryOf(ev.id);
        const label = stateLabel(entry);
        const row = h('div', { class: 'ev' + (state.selected === ev.id ? ' selected' : '') + (entry && entry.mode !== 'game' ? ' set' : ''),
          role: 'button', tabindex: '0', dataset: { key: ev.id }, title: ev.when || ev.id },
          h('div', { class: 'ev-top' },
            h('span', { class: 'ev-name', text: ev.name }),
            ev.unreachable ? h('span', { class: 'badge warn', text: "can't replace" }) : null,
            label ? h('span', { class: 'badge ' + (entry.mode === 'silent' ? 'mute' : label === 'no file' ? 'warn' : 'on'), text: label }) : null),
          h('code', { class: 'ev-id', text: ev.id }));
        group.append(row);
      }
    }
    frag.append(group);
  }
  if (!shown) frag.append(h('p', { class: 'muted empty', text: 'No sounds match.' }));
  listEl.replaceChildren(frag);
}
function revealSelected() {
  if (state.selected && state.open[eventInfo(state.selected).category] === false) { state.open[eventInfo(state.selected).category] = true; renderList(); }
  listEl.querySelector('.ev.selected')?.scrollIntoView({ block: 'center' });
}

function select(key) {
  state.selected = key;
  changed();
  renderList();
  renderEditor();
}

listEl.addEventListener('click', e => {
  const row = e.target.closest('.ev');
  if (row) select(row.dataset.key);
});
listEl.addEventListener('keydown', e => {
  const row = e.target.closest('.ev');
  if (!row) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(row.dataset.key); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const rows = [...listEl.querySelectorAll('.ev')];
    const next = rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { select(next.dataset.key); listEl.querySelector(`.ev[data-key="${CSS.escape(next.dataset.key)}"]`)?.focus(); }
  }
});
searchEl.addEventListener('input', renderList);
filterEl.addEventListener('change', renderList);

// ---------------------------------------------------------------- editor
const editorEl = $('#editor');

function setMode(key, mode) {
  const entry = ensureEntry(key);
  entry.mode = mode;
  changed();
  renderList();
  renderEditor();
}

async function addClipsTo(key, ids, { replace = false } = {}) {
  const entry = ensureEntry(key);
  if (replace) entry.clips = [];
  for (const id of ids) if (!entry.clips.includes(id)) entry.clips.push(id);
  if (entry.clips.length) entry.mode = 'replace';
  seqCursor.delete(key);
  changed();
  renderList();
  if (state.selected === key) renderEditor();
}

// Plays the event the way the game picks: random (never the same twice in a
// row) or the next one in the list.
async function previewEvent(key) {
  const entry = entryOf(key);
  if (!isReplaced(entry)) return;
  const n = entry.clips.length;
  let index;
  if (entry.order === 'sequence' && n > 1) {
    index = (seqCursor.get(key) || 0) % n;
    seqCursor.set(key, (index + 1) % n);
  } else {
    index = player.pickIndex(n, lastPick.get(key));
  }
  lastPick.set(key, index);
  const played = await previewClip(entry.clips[index], entry.volume * state.volume, entry.rate);
  const out = editorEl.querySelector('.pick-note');
  if (out && played) {
    out.textContent = `Played ${index + 1} of ${n}: ${nameOf(entry.clips[index])}, pitch ${played.rate.toFixed(2)}`
      + (entry.order === 'sequence' && n > 1 ? `. Next: ${(seqCursor.get(key) || 0) + 1}` : '');
  }
  editorEl.querySelectorAll('.clip').forEach((el, i) => el.classList.toggle('playing', i === index));
}

function sliderRow(label, value, { min, max, step, onChange, note }) {
  const range = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
  const box = h('input', { type: 'number', min, max, step: step * 5, value: (+value).toFixed(2), 'aria-label': label + ' value' });
  range.addEventListener('input', () => { box.value = (+range.value).toFixed(2); onChange(+range.value); });
  box.addEventListener('change', () => { const v = num(box.value, min, max, value); box.value = v.toFixed(2); range.value = v; onChange(v); });
  return h('div', { class: 'field' }, h('span', { class: 'label', text: label }), h('div', { class: 'slider-row' }, range, box),
    note ? h('p', { class: 'small muted', text: note }) : null);
}

function renderEditor() {
  const key = state.selected;
  if (!key) { editorEl.replaceChildren(h('p', { class: 'muted', text: 'Choose a sound on the left.' })); return; }
  const ev = eventInfo(key);
  const entry = entryOf(key) || pack.newEntry();
  const mode = entry.mode;
  const parts = [];

  parts.push(h('div', { class: 'ed-head' },
    h('div', {}, h('div', { class: 'crumb small muted', text: ev.category }), h('h2', { text: ev.name }), h('code', { class: 'ed-id', text: key })),
    h('div', { class: 'badges' },
      ev.repeats ? h('span', { class: 'badge', text: 'repeats', title: 'Plays again and again while it lasts' }) : null,
      ev.distance ? h('span', { class: 'badge', text: 'quieter far away', title: 'The game lowers it with distance' }) : null)));
  if (ev.when) parts.push(h('p', { class: 'when' }, h('b', { text: 'When it plays: ' }), ev.when + '.'));
  if (ev.unreachable) parts.push(h('p', { class: 'note warn', text: "The game plays this sound from inside its own sound code, so the app can't replace it. A setting here has no effect for now." }));

  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'What plays' },
    [['game', "Game's sound"], ['replace', 'Replace'], ['silent', 'Silent']].map(([m, label]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(mode === m), class: mode === m ? 'on' : '', text: label, dataset: { mode: m }, onclick: () => setMode(key, m) })));
  parts.push(seg);

  if (mode === 'game') {
    parts.push(h('p', { class: 'muted', text: "The game's own sound plays. The original plays in the game; this page can't preview it." }));
    if (entry.clips.length) parts.push(h('p', { class: 'small muted', text: `${entry.clips.length} file(s) are kept here for when you switch back to Replace.` }));
  } else if (mode === 'silent') {
    parts.push(h('p', { class: 'muted', text: 'Nothing plays for this sound.' }));
  } else {
    if (!entry.clips.length) parts.push(h('p', { class: 'muted', text: "No file yet: the game's own sound plays until you add one." }));
    parts.push(renderClips(key, entry));
    if (entry.clips.length > 1) {
      parts.push(h('div', { class: 'field' }, h('span', { class: 'label', text: 'Order' }),
        h('div', { class: 'seg small-seg', role: 'radiogroup', 'aria-label': 'Order' },
          [['random', 'Random'], ['sequence', 'In sequence']].map(([o, label]) =>
            h('button', { type: 'button', role: 'radio', 'aria-checked': String(entry.order === o), class: entry.order === o ? 'on' : '', text: label, dataset: { order: o },
              onclick: () => { entry.order = o; seqCursor.delete(key); changed(); renderList(); renderEditor(); } }))),
        h('p', { class: 'small muted', text: entry.order === 'sequence'
          ? 'Plays the files top to bottom, then starts again. Drag to change the order.'
          : 'Plays any of the files, never the same one twice in a row.' })));
    }
    parts.push(sliderRow('Volume', entry.volume, { min: 0, max: 4, step: 0.01, note: '1 = as recorded. Up to 4.',
      onChange: v => { entry.volume = v; changed(); } }));
    parts.push(renderPitch(key, entry));
    if (entry.clips.length) {
      parts.push(h('div', { class: 'play-row' },
        h('button', { type: 'button', class: 'primary', id: 'play-event', text: entry.clips.length > 1 ? (entry.order === 'sequence' ? '▶ Play next, as the game would' : '▶ Play a random pick, as the game would') : '▶ Play, as the game would', onclick: () => previewEvent(key) }),
        h('span', { class: 'pick-note small muted' })));
    }
  }
  editorEl.replaceChildren(...parts);
}

function renderPitch(key, entry) {
  const [lo, hi] = entry.rate;
  const min = h('input', { type: 'number', min: 0.25, max: 4, step: 0.01, value: lo.toFixed(2), 'aria-label': 'Lowest pitch' });
  const max = h('input', { type: 'number', min: 0.25, max: 4, step: 0.01, value: hi.toFixed(2), 'aria-label': 'Highest pitch' });
  const update = which => {
    let a = num(min.value, 0.25, 4, entry.rate[0]), b = num(max.value, 0.25, 4, entry.rate[1]);
    if (a > b) { if (which === 'min') b = a; else a = b; }
    entry.rate = [a, b];
    min.value = a.toFixed(2); max.value = b.toFixed(2);
    changed();
  };
  min.addEventListener('change', () => update('min'));
  max.addEventListener('change', () => update('max'));
  const preset = (label, a, b) => h('button', { type: 'button', class: 'chip', text: label, onclick: () => { entry.rate = [a, b]; changed(); renderEditor(); } });
  return h('div', { class: 'field' }, h('span', { class: 'label', text: 'Pitch' }),
    h('div', { class: 'pitch-row' }, 'from', min, 'to', max, preset('none', 1, 1), preset('±3%', 0.97, 1.03), preset('±8%', 0.92, 1.08)),
    h('p', { class: 'small muted', text: 'Each play picks a pitch in this range (it also changes the speed). 1 = as recorded; 0.25 to 4.' }));
}

function renderClips(key, entry) {
  const list = h('ol', { class: 'clips' });
  entry.clips.forEach((id, index) => {
    const item = libById(id);
    const row = h('li', { class: 'clip', draggable: 'true', dataset: { index } },
      h('span', { class: 'grip', 'aria-hidden': 'true', text: '⋮⋮', title: 'Drag to reorder' }),
      h('span', { class: 'clip-n', text: String(index + 1) }),
      h('button', { type: 'button', class: 'icon', title: 'Play this file', 'aria-label': 'Play ' + (item?.name || ''), text: '▶', onclick: () => previewClip(id, entry.volume * state.volume, entry.rate) }),
      h('span', { class: 'clip-name', text: item ? item.name : '(missing file)' }),
      h('span', { class: 'small muted', text: item ? fmtTime(item.duration) : '' }),
      item && item.size > pack.BIG_EFFECT ? h('span', { class: 'badge warn', text: fmtSize(item.size) }) : null,
      index > 0 ? h('button', { type: 'button', class: 'icon', title: 'Move up', 'aria-label': 'Move up', text: '↑', onclick: () => moveClip(key, index, index - 1) }) : h('span', { class: 'icon-space' }),
      h('button', { type: 'button', class: 'icon', title: 'Remove from this sound (stays in the library)', 'aria-label': 'Remove', text: '✕',
        onclick: () => { entry.clips.splice(index, 1); seqCursor.delete(key); changed(); renderList(); renderEditor(); } }));
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-clip-index', String(index)); e.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-clip-index')) { e.preventDefault(); row.classList.add('drop-target'); } });
    row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
    row.addEventListener('drop', e => {
      if (!e.dataTransfer.types.includes('text/x-clip-index')) return;
      e.preventDefault(); e.stopPropagation();
      moveClip(key, +e.dataTransfer.getData('text/x-clip-index'), index);
    });
    list.append(row);
  });

  const options = state.library.filter(item => !entry.clips.includes(item.id));
  const picker = h('select', { 'aria-label': 'Add a file from the library' },
    h('option', { value: '', text: options.length ? 'Add from the library…' : 'Library: nothing else to add' }),
    options.map(item => h('option', { value: item.id, text: item.name })));
  picker.disabled = !options.length;
  picker.addEventListener('change', () => { if (picker.value) addClipsTo(key, [picker.value]); });
  const fileInput = h('input', { type: 'file', accept: 'audio/*,.ogg,.mp3,.wav,.m4a,.aac,.opus,.flac', multiple: true, hidden: true });
  fileInput.addEventListener('change', async () => { const ids = await addFiles([...fileInput.files]); fileInput.value = ''; addClipsTo(key, ids); });
  const drop = h('div', { class: 'drop', id: 'clip-drop' },
    entry.clips.length ? 'Drop more audio files here, ' : 'Drop audio files here, ',
    h('button', { type: 'button', class: 'link', text: 'choose files', onclick: () => fileInput.click() }), ' or ', picker, fileInput);
  dropTarget(drop, {
    files: async files => addClipsTo(key, await addFiles(files)),
    library: id => addClipsTo(key, [id]),
  });
  return h('div', { class: 'clip-box' },
    entry.clips.length ? list : null,
    entry.clips.length ? h('p', { class: 'small muted', text: entry.clips.length === 1 ? 'One sound. Add more to make a table of sounds.' : `A table of ${entry.clips.length} sounds.` }) : null,
    drop);
}

function moveClip(key, from, to) {
  const entry = entryOf(key);
  if (!entry || from === to || from < 0 || from >= entry.clips.length) return;
  const [id] = entry.clips.splice(from, 1);
  entry.clips.splice(to, 0, id);
  seqCursor.delete(key);
  changed();
  renderEditor();
}

// ---------------------------------------------------------------- drag and drop
// el accepts dropped files and library rows. handlers: files(File[]), library(id).
function dropTarget(el, handlers) {
  const accepts = e => e.dataTransfer && (e.dataTransfer.types.includes('Files') || (handlers.library && e.dataTransfer.types.includes('text/x-library-id')));
  el.addEventListener('dragover', e => { if (!accepts(e)) return; e.preventDefault(); e.stopPropagation(); el.classList.add('over'); });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', e => {
    if (!accepts(e)) return;
    e.preventDefault(); e.stopPropagation();
    el.classList.remove('over');
    const libId = e.dataTransfer.getData('text/x-library-id');
    if (libId && handlers.library) return handlers.library(libId);
    const files = [...e.dataTransfer.files];
    const packs = files.filter(f => isPackFile(f.name));
    if (packs.length) return importPack(packs[0]);
    if (files.length) handlers.files(files);
  });
}

// The event list: on a row, the files go to that sound; anywhere else, they
// are matched by file name.
listEl.addEventListener('dragover', e => {
  const types = e.dataTransfer.types;
  if (!types.includes('Files') && !types.includes('text/x-library-id')) return;
  e.preventDefault();
  e.stopPropagation();
  listEl.querySelectorAll('.ev.over').forEach(r => r.classList.remove('over'));
  const row = e.target.closest('.ev');
  if (row) row.classList.add('over');
  $('#events').classList.toggle('over', !row && types.includes('Files'));
});
listEl.addEventListener('dragleave', e => {
  if (!listEl.contains(e.relatedTarget)) { listEl.querySelectorAll('.ev.over').forEach(r => r.classList.remove('over')); $('#events').classList.remove('over'); }
});
listEl.addEventListener('drop', async e => {
  e.preventDefault();
  e.stopPropagation();
  listEl.querySelectorAll('.ev.over').forEach(r => r.classList.remove('over'));
  $('#events').classList.remove('over');
  const row = e.target.closest('.ev');
  const libId = e.dataTransfer.getData('text/x-library-id');
  if (libId) { if (row) { await addClipsTo(row.dataset.key, [libId]); select(row.dataset.key); } return; }
  const files = [...e.dataTransfer.files];
  const packs = files.filter(f => isPackFile(f.name));
  if (packs.length) return importPack(packs[0]);
  if (!files.length) return;
  if (row) { await addClipsTo(row.dataset.key, await addFiles(files)); select(row.dataset.key); }
  else bulkDrop(files);
});

// Anywhere else on the page: a pack is imported, audio files are matched.
document.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  const packs = files.filter(f => isPackFile(f.name));
  if (packs.length) importPack(packs[0]);
  else if (files.length) bulkDrop(files);
});

// Files matched to ids by name, shown for confirmation first.
async function bulkDrop(files) {
  const audio = files.filter(f => pack.isAudioName(f.name));
  const refused = files.filter(f => !pack.isAudioName(f.name)).map(f => f.name);
  if (!audio.length) { toast('No audio files there (ogg, mp3, wav, m4a, aac, opus, flac).'); return; }
  const ids = [...IDS, ...Object.keys(state.events).filter(k => !EVENTS.has(k) && !k.endsWith('*'))];
  const rows = audio.map(file => ({ file, match: pack.matchFileToId(file.name, ids) }));
  const optionList = () => [h('option', { value: '', text: '(skip)' }),
    ...CATEGORIES.map(cat => h('optgroup', { label: cat.name }, cat.events.map(ev => h('option', { value: ev.id, text: `${ev.name} (${ev.id})` }))))];
  const selects = rows.map(r => {
    const s = h('select', { 'aria-label': 'Sound for ' + r.file.name }, optionList());
    s.value = r.match ? r.match.id : '';
    return s;
  });
  const replace = h('input', { type: 'checkbox', checked: true });
  const keepRest = h('input', { type: 'checkbox' });
  const matched = rows.filter(r => r.match).length;
  const table = h('table', { class: 'match' },
    h('thead', {}, h('tr', {}, h('th', { text: 'File' }), h('th', { text: 'Sound' }))),
    h('tbody', {}, rows.map((r, i) => h('tr', { class: r.match ? '' : 'unmatched' },
      h('td', {}, h('span', { text: r.file.name }), h('span', { class: 'small muted', text: ' ' + fmtSize(r.file.size) })), h('td', {}, selects[i])))));
  const ok = await ask({
    title: `Match ${audio.length} file${audio.length > 1 ? 's' : ''} to sounds`,
    wide: true,
    body: [
      h('p', { text: `${matched} matched by file name. Check the list and change any that are wrong.` }),
      refused.length ? h('p', { class: 'note warn', text: `Left out, not audio the app plays: ${refused.join(', ')}` }) : null,
      h('div', { class: 'match-wrap' }, table),
      h('label', { class: 'check' }, replace, ' Replace the files a sound already has (otherwise add to them)'),
      h('label', { class: 'check' }, keepRest, ' Add skipped files to the library anyway'),
    ],
    buttons: [{ label: 'Apply', value: true, primary: true }],
  });
  if (!ok) return;
  const chosen = rows.map((r, i) => ({ ...r, id: selects[i].value, n: r.match && r.match.id === selects[i].value ? r.match.n : 0 }));
  const toAdd = chosen.filter(r => r.id || keepRest.checked);
  const libIds = await addFiles(toAdd.map(r => r.file));
  const byId = new Map();
  toAdd.forEach((r, i) => { if (r.id && libIds[i]) { if (!byId.has(r.id)) byId.set(r.id, []); byId.get(r.id).push({ lib: libIds[i], n: r.n, name: r.file.name }); } });
  for (const [id, list] of byId) {
    list.sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
    await addClipsTo(id, list.map(x => x.lib), { replace: replace.checked });
  }
  toast(`${byId.size} sound${byId.size === 1 ? '' : 's'} set from ${toAdd.filter(r => r.id).length} file(s).`);
  if (byId.size === 1) select([...byId.keys()][0]);
  else renderAll();
  revealSelected();
}

// ---------------------------------------------------------------- side panel
document.querySelectorAll('.tabs [data-tab]').forEach(btn => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
function showTab(name) {
  document.querySelectorAll('.tabs [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $('#tab-pack').hidden = name !== 'pack';
  $('#tab-library').hidden = name !== 'library';
}

const infoForm = $('#info');
function renderInfo() {
  for (const [k, v] of Object.entries(state.info)) if (infoForm.elements[k]) infoForm.elements[k].value = v ?? '';
  $('#pack-volume').value = state.volume;
  $('#pack-volume-n').value = (+state.volume).toFixed(2);
  checkId();
  const music = $('#music-note');
  music.replaceChildren();
  if (state.music) {
    music.append(h('div', { class: 'note' },
      h('b', { text: 'Music: ' }), `music.json and ${state.music.files.length} music file(s) came with the imported pack. This editor doesn't change music; they are exported as they are. `,
      h('button', { type: 'button', class: 'link', text: 'Remove the music', onclick: removeMusic })));
  }
}
function checkId() {
  const id = infoForm.elements.id.value;
  const bad = id && !pack.PACK_ID.test(id);
  infoForm.elements.id.classList.toggle('invalid', !!bad);
  $('#id-note').classList.toggle('bad', !!bad);
}
infoForm.addEventListener('input', e => {
  const el = e.target;
  if (!el.name) return;
  state.info[el.name] = el.name === 'version' ? (parseInt(el.value, 10) || 1) : el.value;
  if (el.name === 'id') checkId();
  changed();
});
$('#pack-volume').addEventListener('input', e => { state.volume = +e.target.value; $('#pack-volume-n').value = state.volume.toFixed(2); changed(); });
$('#pack-volume-n').addEventListener('change', e => { state.volume = num(e.target.value, 0, 4, state.volume); renderInfo(); changed(); });

async function removeMusic() {
  const ok = await ask({ title: 'Remove the music?', body: [h('p', { text: 'music.json and its files are left out of the pack. This cannot be undone.' })], buttons: [{ label: 'Remove', value: true, primary: true }] });
  if (!ok) return;
  for (const f of state.music.files) await store.del('music:' + f.name);
  state.music = null;
  changed();
  renderInfo();
}

function renderLibrary() {
  const el = $('#library');
  $('#lib-count').textContent = state.library.length ? String(state.library.length) : '';
  const total = state.library.reduce((n, item) => n + item.size, 0);
  $('#lib-total').textContent = state.library.length ? `${state.library.length} file(s), ${fmtSize(total)}` : '';
  if (!state.library.length) { el.replaceChildren(h('p', { class: 'muted small', text: 'No audio yet. Files you add to sounds are kept here.' })); return; }
  const rows = [...state.library].sort((a, b) => a.name.localeCompare(b.name)).map(item => {
    const users = usedBy(item.id);
    const warn = item.size > pack.BIG_EFFECT ? 'Over 2 MB: large for an effect' : item.undecodable ? "This browser can't decode it; it may still play in the app" : '';
    const row = h('div', { class: 'lib-row' + (warn ? ' has-warn' : ''), draggable: 'true', title: 'Drag onto a sound to add it' },
      h('button', { type: 'button', class: 'icon', text: '▶', 'aria-label': 'Play ' + item.name, onclick: () => previewClip(item.id) }),
      h('div', { class: 'lib-main' },
        h('div', { class: 'lib-name', text: item.name }),
        h('div', { class: 'small muted' }, `${fmtSize(item.size)} · ${fmtTime(item.duration)} · `,
          users.length ? h('span', { title: users.join(', '), text: `used by ${users.length}` }) : h('span', { class: 'unused', text: 'unused' })),
        warn ? h('div', { class: 'small warn-text', text: warn }) : null),
      h('button', { type: 'button', class: 'icon', text: '✕', 'aria-label': 'Delete ' + item.name, title: 'Delete from the library', onclick: async () => {
        if (users.length) {
          const ok = await ask({ title: `Delete ${item.name}?`, body: [h('p', { text: `It is used by ${users.map(k => eventInfo(k).name).join(', ')}. It will be removed from them too.` })], buttons: [{ label: 'Delete', value: true, primary: true }] });
          if (!ok) return;
        }
        removeFromLibrary([item.id]);
      } }));
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-library-id', item.id); e.dataTransfer.effectAllowed = 'copy'; });
    return row;
  });
  el.replaceChildren(...rows);
}
dropTarget($('#lib-drop'), { files: files => addFiles(files) });
$('#lib-add').addEventListener('click', () => $('#lib-file').click());
$('#lib-file').addEventListener('change', async e => { await addFiles([...e.target.files]); e.target.value = ''; });
$('#lib-unused').addEventListener('click', async () => {
  const unused = state.library.filter(item => !usedBy(item.id).length);
  if (!unused.length) { toast('Every file is in use.'); return; }
  const ok = await ask({ title: `Remove ${unused.length} unused file(s)?`, body: [h('p', { text: unused.map(i => i.name).join(', ') })], buttons: [{ label: 'Remove', value: true, primary: true }] });
  if (ok) removeFromLibrary(unused.map(i => i.id));
});

function renderAll() { renderList(); renderEditor(); renderInfo(); renderLibrary(); }

// ---------------------------------------------------------------- new / import / export
$('#new').addEventListener('click', async () => {
  if (hasWork()) {
    const ok = await ask({ title: 'Start a new pack?', body: [h('p', { text: 'The current pack and its audio library are deleted from this browser. Export it first if you want to keep it.' })], buttons: [{ label: 'Delete and start new', value: true, primary: true }] });
    if (!ok) return;
  }
  await resetTo(freshState());
  toast('New pack started.');
});

async function resetTo(next, files = new Map(), music = new Map()) {
  await store.clear();
  blobs.clear();
  seqCursor.clear();
  lastPick.clear();
  player.stop();
  state = next;
  for (const [id, blob] of files) { await store.set('blob:' + id, blob); blobs.set(id, blob); }
  for (const [name, blob] of music) await store.set('music:' + name, blob);
  await saveState();
  renderAll();
  for (const item of state.library) if (item.duration == null) measure(item);
}

$('#import').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importPack(f); });

// .asciisound, a .zip of the same layout, or a .theme (its sounds only).
async function importPack(file) {
  let zip;
  try { zip = await readZip(file); } catch (err) { ask({ title: "Can't open " + file.name, body: [h('p', { text: String(err.message || err) })], cancel: null }); return; }
  // The pack may sit in a folder inside the zip: use the shallowest sounds.json.
  const soundsPath = [...zip.keys()].filter(n => n === 'sounds.json' || n.endsWith('/sounds.json')).sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (!soundsPath) { ask({ title: 'No sounds in ' + file.name, body: [h('p', { text: 'There is no sounds.json in this file.' })], cancel: null }); return; }
  const root = soundsPath.slice(0, -'sounds.json'.length);
  const isTheme = /\.theme$/i.test(file.name) || (zip.has(root + 'theme.json') && !zip.has(root + 'pack.json'));
  const readJson = async name => { const e = zip.get(root + name); if (!e) return undefined; try { return JSON.parse(new TextDecoder().decode(await e.bytes()).replace(/^﻿/, '')); } catch { return null; } };
  const raw = await readJson('sounds.json');
  if (raw === null) { ask({ title: "Can't read " + file.name, body: [h('p', { text: 'Its sounds.json is not valid JSON.' })], cancel: null }); return; }
  const meta = await readJson(isTheme ? 'theme.json' : 'pack.json') || {};
  const label = meta.name || file.name;
  if (hasWork()) {
    const ok = await ask({ title: `Open ${label}?`, body: [h('p', { text: 'It replaces the pack you are working on, and its audio library. Export the current pack first if you want to keep it.' })], buttons: [{ label: 'Replace', value: true, primary: true }] });
    if (!ok) return;
  }
  const next = freshState();
  const files = new Map(), byName = new Map(), warnings = [];
  for (const [name, entry] of zip) {
    if (!name.startsWith(root + pack.SOUNDS_DIR)) continue;
    const rel = name.slice((root + pack.SOUNDS_DIR).length);
    if (!pack.isAudioName(rel)) continue;
    if (!pack.FILE_NAME.test(rel)) { warnings.push(`${rel}: the file name has characters the app does not allow; left out.`); continue; }
    const bytes = await entry.bytes();
    const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    files.set(id, new Blob([bytes], { type: MIME[pack.extOf(rel)] || '' }));
    next.library.push({ id, name: rel, size: bytes.length, type: pack.extOf(rel), duration: null });
    byName.set(rel, id);
  }
  const read = pack.readSoundsJson(raw, n => byName.get(n) || null);
  warnings.push(...read.warnings);
  next.events = read.events;
  next.volume = read.volume;
  if (isTheme) {
    next.info = { id: (meta.id ? meta.id + '-sounds' : ''), name: meta.name ? meta.name + ' sounds' : '', author: meta.author || '', version: 1, description: '', license: meta.license || '' };
  } else {
    next.info = { id: meta.id || '', name: meta.name || '', author: meta.author || '', version: Number.isInteger(meta.version) ? meta.version : 1, description: meta.description || '', license: meta.license || '' };
  }
  if (next.info.id && !pack.PACK_ID.test(next.info.id)) next.info.id = next.info.id.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  const music = new Map();
  if (!isTheme && zip.has(root + 'music.json')) {
    const text = new TextDecoder().decode(await zip.get(root + 'music.json').bytes());
    const list = [];
    for (const [name, entry] of zip) {
      if (!name.startsWith(root + pack.MUSIC_DIR)) continue;
      const rel = name.slice((root + pack.MUSIC_DIR).length);
      const bytes = await entry.bytes();
      music.set(rel, new Blob([bytes], { type: MIME[pack.extOf(rel)] || '' }));
      list.push({ name: rel, size: bytes.length });
    }
    next.music = { json: text, files: list };
  }
  const first = Object.keys(next.events).sort()[0];
  next.selected = first || 'ui_tick';
  await resetTo(next, files, music);
  revealSelected();
  const set = Object.values(next.events).filter(e => e.mode !== 'game').length;
  const summary = `${set} sound${set === 1 ? '' : 's'} and ${next.library.length} audio file${next.library.length === 1 ? '' : 's'} from ${file.name}` + (next.music ? `, plus music.json and ${next.music.files.length} music file(s), kept as they are` : '') + '.';
  if (warnings.length) {
    ask({ title: 'Imported, with notes', body: [h('p', { text: summary }), h('ul', { class: 'warn-list' }, warnings.slice(0, 40).map(w => h('li', { text: w }))), warnings.length > 40 ? h('p', { text: `…and ${warnings.length - 40} more.` }) : null], cancel: null });
  } else toast('Imported ' + summary);
}

$('#export').addEventListener('click', exportPack);
async function exportPack() {
  const problems = pack.checkPackInfo(state.info);
  if (problems.length) {
    showTab('pack');
    await ask({ title: 'Pack info needed', body: [h('ul', {}, problems.map(p => h('li', { text: p })))], cancel: null });
    infoForm.elements[state.info.id && pack.PACK_ID.test(state.info.id) ? 'name' : 'id'].focus();
    return;
  }
  const sounds = pack.soundsJson(state, nameOf);
  const keys = Object.keys(sounds.sounds);
  if (!keys.length && !state.music) {
    await ask({ title: 'Nothing to export yet', body: [h('p', { text: 'Choose a sound on the left and give it a file, or set it to Silent.' })], cancel: null });
    return;
  }
  const notes = [];
  const used = new Set();
  for (const value of Object.values(sounds.sounds)) {
    if (typeof value === 'string') used.add(value);
    else if (value) for (const f of value.files || [value.file]) used.add(f);
  }
  for (const [key, entry] of Object.entries(state.events)) {
    if (entry.mode === 'replace' && !entry.clips.length) notes.push(`${eventInfo(key).name} (${key}) is set to Replace but has no file; the game's sound stays.`);
    if (entry.mode !== 'game' && eventInfo(key).unreachable) notes.push(`${eventInfo(key).name} (${key}) can't be replaced by the app; the setting is kept but has no effect.`);
  }
  const entries = [
    { name: 'pack.json', data: JSON.stringify(pack.packJson(state.info), null, 2) + '\n', deflate: true },
    { name: 'sounds.json', data: JSON.stringify(sounds, null, 2) + '\n', deflate: true },
  ];
  let audioBytes = 0;
  for (const item of state.library) {
    if (!used.has(item.name)) continue;
    const blob = await blobOf(item.id);
    if (!blob) { notes.push(`${item.name} is missing from this browser's storage; left out.`); continue; }
    if (item.size > pack.BIG_EFFECT) notes.push(`${item.name} is ${fmtSize(item.size)}, large for an effect.`);
    audioBytes += blob.size;
    entries.push({ name: pack.SOUNDS_DIR + item.name, data: blob, deflate: false });
  }
  if (state.music) {
    entries.push({ name: 'music.json', data: state.music.json, deflate: true });
    for (const f of state.music.files) {
      const blob = await store.get('music:' + f.name);
      if (blob) entries.push({ name: pack.MUSIC_DIR + f.name, data: blob, deflate: false });
      else notes.push(`Music file ${f.name} is missing; left out.`);
    }
  }
  const unused = state.library.filter(item => !used.has(item.name)).length;
  if (unused) notes.push(`${unused} library file(s) are not used by any sound, so they are not in the pack.`);
  let zip;
  try { zip = await makeZip(entries); } catch (err) { ask({ title: 'Export failed', body: [h('p', { text: String(err.message || err) })], cancel: null }); return; }
  const fileName = state.info.id + '.asciisound';
  download(zip, fileName);
  const silent = Object.values(sounds.sounds).filter(v => v === false).length;
  ask({
    title: 'Saved ' + fileName,
    body: [
      h('p', { text: `${fmtSize(zip.size)}: ${keys.length - silent} sound${keys.length - silent === 1 ? '' : 's'} replaced, ${silent} silenced, ${used.size} audio file${used.size === 1 ? '' : 's'} (${fmtSize(audioBytes)}). Every other sound stays the game's own.` }),
      notes.length ? h('ul', { class: 'warn-list' }, notes.map(n => h('li', { text: n }))) : null,
      h('h3', { text: 'Install' }),
      h('p', { text: 'In Asciilands Desktop, drop the file onto the window, or use Mods > Install theme or sound pack. Then choose it under Mods > Sound pack.' }),
    ],
    cancel: null,
  });
}

// ---------------------------------------------------------------- start
async function start() {
  try {
    const saved = await store.get('state');
    if (saved && saved.v === 1) state = { ...freshState(), ...saved, info: { ...freshState().info, ...saved.info } };
  } catch (err) {
    savedEl.textContent = "This browser won't let the page save (private window?): work is lost on refresh.";
    savedEl.classList.add('bad');
  }
  if (!savedEl.textContent) savedEl.textContent = state.library.length || Object.keys(state.events).length ? 'Saved in this browser' : 'Work is saved in this browser';
  renderAll();
  revealSelected();
  for (const item of state.library) if (item.duration == null && !item.undecodable) measure(item);
  document.body.classList.add('ready');
}
start();
