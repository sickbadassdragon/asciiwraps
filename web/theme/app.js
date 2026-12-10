// Theme creator: the editor. Keeps the theme in IndexedDB, drives the
// preview, and imports and exports .theme files.
import { openStore, debounce } from '../shared/store.js';
import {
  parseCss, filterThemeNodes, mapNodeUrls, assetPathOf, splitForPreview, checkCss, usedAssets, remapValue, DEFAULT_PALETTE,
  colourUsage, usageLabel, usageScore, colourName,
} from './css.js';
import {
  COLOR_GROUPS, FONT_VARS, IMAGE_TYPES, FONT_TYPES, extOf, MIME, blankState, validateId, idFromName,
  familyFromFile, cleanFileName, generatedCss, customCss, exportTheme, importTheme, paletteJson,
} from './model.js';
import { SCREENS as STAND_INS } from './screens.js';
import { Preview, variableUsage } from './preview.js';

// ---------------------------------------------------------------- helpers
const $ = (s, root = document) => root.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}
const kb = n => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const clone = o => JSON.parse(JSON.stringify(o));

let toastTimer = 0;
function toast(text, bad = false) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'toast' + (bad ? ' bad' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 3500);
}

function confirmBox(title, text, yes = 'Yes') {
  const d = $('#dlg-confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-yes').textContent = yes;
  d.returnValue = '';
  d.showModal();
  return new Promise(resolve => d.addEventListener('close', () => resolve(d.returnValue === 'yes'), { once: true }));
}

// Colours: any CSS colour to { hex, a }.
const cctx = document.createElement('canvas').getContext('2d');
function parseColor(v) {
  if (!v) return null;
  cctx.fillStyle = '#010203'; cctx.fillStyle = v; const a = cctx.fillStyle;
  cctx.fillStyle = '#030201'; cctx.fillStyle = v; const b = cctx.fillStyle;
  if (a !== b) return null;
  if (a.startsWith('#')) return { hex: a, a: 1 };
  const m = /rgba?\(([^)]+)\)/.exec(a);
  if (!m) return null;
  const p = m[1].split(',').map(s => parseFloat(s));
  const hex = '#' + p.slice(0, 3).map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
  return { hex, a: p.length > 3 ? p[3] : 1 };
}
function compose(hex, a) {
  if (a >= 0.995) return hex;
  const n = i => parseInt(hex.slice(i, i + 2), 16);
  return `rgba(${n(1)}, ${n(3)}, ${n(5)}, ${+a.toFixed(2)})`;
}

// A colour picker with opacity and a text box. onChange('') clears it.
function colorControl(value, onChange, placeholder = '') {
  const fill = h('i');
  const pick = h('input', { type: 'color', 'aria-label': 'Colour' });
  const sw = h('label', { class: 'swatch', title: 'Pick a colour' }, fill, pick);
  const alpha = h('input', { type: 'range', min: '0', max: '100', 'aria-label': 'Opacity', title: 'Opacity' });
  const text = h('input', { class: 'text', placeholder: placeholder || 'game colour', spellcheck: 'false', 'aria-label': 'Colour value' });
  const show = v => {
    const shown = v || placeholder;
    fill.style.background = shown || 'transparent';
    const c = parseColor(shown);
    if (c) { pick.value = c.hex; alpha.value = Math.round(c.a * 100); }
    alpha.title = 'Opacity ' + alpha.value + '%';
    text.value = v || '';
    text.classList.remove('bad');
  };
  const fromPicker = () => {
    const v = compose(pick.value, alpha.value / 100);
    text.value = v;
    fill.style.background = v;
    alpha.title = 'Opacity ' + alpha.value + '%';
    onChange(v);
  };
  pick.addEventListener('input', fromPicker);
  alpha.addEventListener('input', fromPicker);
  text.addEventListener('input', () => {
    const v = text.value.trim();
    if (!v) { fill.style.background = placeholder || 'transparent'; onChange(''); return; }
    if (!CSS.supports('color', v)) { text.classList.add('bad'); return; }
    text.classList.remove('bad');
    fill.style.background = v;
    const c = parseColor(v);
    if (c) { pick.value = c.hex; alpha.value = Math.round(c.a * 100); }
    onChange(v);
  });
  show(value);
  const wrap = h('div', { class: 'color-ctl' }, sw, alpha, text);
  wrap.set = show;
  return wrap;
}

// ---------------------------------------------------------------- state
let state = blankState();
let files = new Map();                 // 'assets/theme/x.png' -> Blob
const urls = new Map();                // path -> blob: URL
const imageMeta = new Map();           // path -> { w, h }
let ui = { screen: 'hud', tab: 'colours', size: '2195x1164' };
let picked = null;                     // { sel, general, specific, el }
let defaults = {};
let store = null;
let last = { nodes: [], stripped: [] };
let paletteStash = null;
const editorFonts = new Map();         // family|path -> FontFace

const preview = new Preview($('#preview'), { onPick, onCancel: () => setPicking(false) });

function urlFor(path) {
  if (!urls.has(path) && files.has(path)) urls.set(path, URL.createObjectURL(files.get(path)));
  return urls.get(path) || '';
}
function dropUrl(path) {
  if (urls.has(path)) { URL.revokeObjectURL(urls.get(path)); urls.delete(path); }
}

async function measure(path) {
  const blob = files.get(path);
  if (!blob || !IMAGE_TYPES.includes(extOf(path))) return;
  try {
    const bmp = await createImageBitmap(blob);
    imageMeta.set(path, { w: bmp.width, h: bmp.height });
    bmp.close?.();
  } catch { imageMeta.set(path, { w: 0, h: 0, bad: true }); }
}

async function loadEditorFont(family, path) {
  const key = family + '|' + path;
  if (editorFonts.has(key) || !files.has(path)) return;
  try {
    const face = new FontFace(family, await files.get(path).arrayBuffer());
    editorFonts.set(key, face);
    await face.load();
    document.fonts.add(face);
  } catch { /* a font the browser cannot read still exports */ }
}

// ---------------------------------------------------------------- saving
function setSaved(text, bad = false) {
  const el = $('#save-state');
  el.textContent = text;
  el.classList.toggle('bad', bad);
}
const saveState = debounce(async () => {
  if (!store) return;
  try {
    await store.set('state', clone(state));
    setSaved('Saved in this browser');
  } catch (e) { setSaved('Not saved: ' + (e?.message || 'storage refused'), true); }
}, 500);
const saveUi = debounce(() => { store?.set('ui', clone(ui)).catch(() => {}); }, 300);

async function saveFile(path, blob) {
  if (!store) return;
  try { await store.set('file:' + path, blob); } catch (e) { setSaved('Not saved: ' + (e?.message || 'storage refused'), true); }
}
async function deleteFile(path) {
  files.delete(path);
  imageMeta.delete(path);
  dropUrl(path);
  try { await store?.del('file:' + path); } catch {}
}

// ---------------------------------------------------------------- applying
const applySoon = debounce(apply, 90);
const paletteSoon = debounce(() => preview.setPalette(paletteJson(state)), 200);

function changed({ palette = false } = {}) {
  setSaved('Saving…');
  saveState();
  applySoon();
  if (palette) paletteSoon();
}

function apply() {
  const css = customCss(state);
  const nodes = parseCss(css);
  const { nodes: kept, stripped } = filterThemeNodes(nodes);
  mapNodeUrls(kept, ref => {
    const p = assetPathOf(ref);
    if (!p) return null;
    return urlFor(p) || 'data:,';
  });
  preview.setTheme(splitForPreview(kept));
  last = { nodes, stripped };
  $('#theme-name').textContent = state.info.name || state.info.id || 'Untitled';
  if (!$('[data-panel="css"]').hidden) $('#gen-css').value = generatedCss(state);
  refreshChecks();
  refreshVarMarks();
}

// ---------------------------------------------------------------- tabs, screens, size
function showTab(name) {
  ui.tab = name;
  saveUi();
  document.querySelectorAll('.tabs [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  document.querySelectorAll('.panel').forEach(p => { p.hidden = p.dataset.panel !== name; });
  if (name === 'css') { $('#gen-css').value = generatedCss(state); $('#user-css').value = state.userCss; }
  if (name === 'check') refreshChecks();
  if (name === 'colours') buildGameColours();
}

// The screens: captures of the game's real interface (captures/index.json)
// when they are there, else the hand-made stand-ins from screens.js.
let screens = STAND_INS.map(s => ({ ...s, group: 'Stand-ins' }));
const CAPTURES = new URL('captures/', location.href).href;

async function loadCaptures() {
  try {
    const res = await fetch(CAPTURES + 'index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    const index = await res.json();
    if (!Array.isArray(index.screens) || !index.screens.length) throw new Error('no screens');
    preview.setCaptures(index, CAPTURES);
    const standIn = id => STAND_INS.find(s => s.id === id) || STAND_INS[0];
    // Two stand-ins show what the captures do not have: a dialog and the title screen.
    screens = [
      ...index.screens.map(s => ({ ...s, capture: true, fallback: standIn({ pack: 'pack', chest: 'chest', options: 'options', 'title-options': 'title' }[s.id] || 'hud') })),
      ...STAND_INS.filter(s => s.id === 'dialog' || s.id === 'title').map(s => ({ ...s, id: 'standin-' + s.id, name: s.name + ' (stand-in)', group: 'Stand-ins' })),
    ];
  } catch { /* no captures: the stand-ins */ }
}

function buildScreens() {
  const groups = new Map();
  for (const s of screens) {
    if (!groups.has(s.group)) groups.set(s.group, h('optgroup', { label: s.group }));
    groups.get(s.group).append(h('option', { value: s.id, text: s.name }));
  }
  const select = h('select', { id: 'screen-select', 'aria-label': 'Screen', onchange: e => showScreen(e.target.value) }, ...groups.values());
  $('#screens').replaceChildren(h('label', { class: 'size' }, 'Screen ', select),
    h('button', { type: 'button', class: 'small', title: 'Previous screen', 'aria-label': 'Previous screen', text: '‹', onclick: () => stepScreen(-1) }),
    h('button', { type: 'button', class: 'small', title: 'Next screen', 'aria-label': 'Next screen', text: '›', onclick: () => stepScreen(1) }));
}

function stepScreen(d) {
  const i = screens.findIndex(s => s.id === ui.screen);
  showScreen(screens[(i + d + screens.length) % screens.length].id);
}

async function showScreen(id) {
  const s = screens.find(x => x.id === id) || screens[0];
  ui.screen = s.id;
  saveUi();
  const select = $('#screen-select');
  if (select) select.value = s.id;
  $('#screen-tip').textContent = s.tip;
  const shown = await preview.setScreen(s);
  if (!shown) return;
  if (preview.current !== s) $('#screen-tip').textContent = s.tip + ' (The capture could not be loaded; this is the stand-in.)';
  if (picked) {
    picked.el = null;
    preview.mark(picked.sel);
    refreshMatchNote();
  }
  $('#gc-found').hidden = true;
  if (ui.tab === 'colours') buildGameColours();
}

function fitPreview() {
  const [w, hgt] = ui.size.split('x').map(Number);
  const box = $('#frame-box'), wrap = $('#frame-wrap');
  box.style.width = w + 'px';
  box.style.height = hgt + 'px';
  const r = wrap.getBoundingClientRect();
  const s = Math.min(r.width / w, r.height / hgt);
  box.style.transform = `translate(${Math.max(0, (r.width - w * s) / 2)}px, ${Math.max(0, (r.height - hgt * s) / 2)}px) scale(${s})`;
}

// ---------------------------------------------------------------- colours
const ALL_VARS = COLOR_GROUPS.flatMap(g => g.vars.map(v => v[0])).concat(FONT_VARS.map(v => v[0]));
const varRows = new Map();

// Which variables change anything on the captured screens (variableUsage);
// null until that is known. The rest are listed apart, folded.
let usedVars = null;

function buildColours() {
  const host = $('#colour-groups');
  varRows.clear();
  const unusedHost = h('details', { class: 'group unused' },
    h('summary', {}, 'Not used by the current game', h('span', { class: 'count' })),
    h('p', { class: 'note', text: 'Setting one of these changed nothing on any captured screen with the game\'s live styles. They are kept in case the game uses them again. To change these parts, swap their colours under Game colours.' }));
  unusedHost.count = unusedHost.querySelector('.count');
  let unused = 0;
  const groups = COLOR_GROUPS.map((g, gi) => {
    const count = h('span', { class: 'count' });
    const det = h('details', { class: 'group', open: gi < 2 }, h('summary', {}, g.name, count), g.note ? h('p', { class: 'note', text: g.note }) : null);
    det.count = count;
    for (const [name, label] of g.vars) {
      const off = usedVars && !usedVars.has(name);
      const reset = h('button', { type: 'button', class: 'small', title: 'Back to the game colour', text: 'Reset' });
      const ctl = colorControl(state.vars[name] || '', v => {
        if (v) state.vars[name] = v; else delete state.vars[name];
        changed();
      }, defaults[name] || '');
      reset.onclick = () => { delete state.vars[name]; ctl.set(''); changed(); };
      const note = h('span', { class: 'from-css' });
      const row = h('div', { class: 'var-row' + (off ? ' unused' : ''), 'data-var': name },
        h('div', { class: 'name' }, off ? g.name + ': ' + label : label, note, off ? h('span', { class: 'unused-tag', text: 'not used by the current game' }) : null, h('code', { text: name })),
        ctl, reset);
      row.ctl = ctl; row.note = note; row.reset = reset; row.group = off ? unusedHost : det;
      varRows.set(name, row);
      if (off) { unusedHost.append(row); unused++; } else det.append(row);
    }
    return det;
  }).filter(det => det.querySelector('.var-row'));
  host.replaceChildren(...groups, unused ? unusedHost : '');
  refreshVarMarks();
}

function refreshVarMarks() {
  const counts = new Map();
  for (const [name, row] of varRows) {
    const on = !!state.vars[name];
    row.classList.toggle('changed', on);
    row.reset.hidden = !on;
    const inCss = new RegExp(name.replace(/[-]/g, '\\-') + '\\s*:').test(state.userCss);
    row.note.textContent = inCss ? ' · also set in your CSS, which wins' : '';
    if (on) counts.set(row.group, (counts.get(row.group) || 0) + 1);
  }
  for (const row of varRows.values()) row.group.count.textContent = counts.get(row.group) ? counts.get(row.group) + ' changed' : '';
}

// ---------------------------------------------------------------- game colours
// The colours the game's stylesheets use, merged by red, green and blue
// (css.js colourUsage). A swap goes into palette.json's "colors"; the app
// applies it to the game's styles as they are at the time, so it keeps
// working when the game changes its CSS.
let usage = null;                        // Map key -> usage, from the game's sheets
const gcUi = { query: '', screen: true, all: false };
const GC_FIRST = 40;                     // rows shown before "Show all"

function gameUsage() {
  if (!usage && preview.canRecolour()) {
    usage = colourUsage(preview.gameNodes());
    for (const u of usage.values()) { u.label = usageLabel(u); u.score = usageScore(u); }
  }
  return usage;
}

// A colour typed or picked, written so the app reads it: #rrggbb, or rgba()
// when it has its own alpha (100 % opacity keeps the game's own).
function swapValue(v) {
  const c = parseColor(v);
  return c ? compose(c.hex, c.a) : '';
}

let colourRaf = 0;
function coloursChanged() {
  setSaved('Saving…');
  saveState();
  cancelAnimationFrame(colourRaf);
  colourRaf = requestAnimationFrame(() => preview.setPalette(paletteJson(state)));
  refreshGcSummary();
}

function gcRow(u, label = u.label) {
  const key = u.key;
  const reset = h('button', { type: 'button', class: 'small', title: 'Back to the game colour', text: 'Reset' });
  const row = h('div', { class: 'gc-row', 'data-key': key });
  const mark = () => { row.classList.toggle('changed', !!state.colors[key]); reset.hidden = !state.colors[key]; };
  const ctl = colorControl(state.colors[key] || '', v => {
    const next = v ? swapValue(v) : '';
    if (next) state.colors[key] = next; else delete state.colors[key];
    mark();
    coloursChanged();
  }, key);
  ctl.querySelector('input[type="range"]').title = 'Opacity: 100 % keeps the game\'s own';
  reset.onclick = () => { delete state.colors[key]; ctl.set(''); mark(); coloursChanged(); };
  const forms = [...u.forms].join('  ');
  row.append(
    h('i', { class: 'gc-swatch', style: `background:${key}`, title: 'The game colour ' + key }),
    h('div', { class: 'gc-info' },
      h('div', { class: 'gc-label', text: label, title: label === u.label ? '' : 'In the game\'s CSS: ' + u.label }),
      h('div', { class: 'gc-meta' }, h('code', { text: key, title: 'Written in the game\'s CSS as: ' + forms }), ` · ${u.rules} rule${u.rules === 1 ? '' : 's'} · ${colourName(u.rgb)}`)),
    ctl, reset);
  row.addEventListener('mouseenter', () => preview.markColour(key));
  row.addEventListener('mouseleave', () => preview.markColour(''));
  mark();
  return row;
}

function gcList() {
  const all = gameUsage();
  if (!all) return [];
  let list = [...all.values()];
  // On this screen: what shows most here first; else what the game's CSS uses most.
  let score = u => u.score;
  if (gcUi.screen) {
    const shown = preview.screenColours();
    list = list.filter(u => shown.has(u.key) || state.colors[u.key]);
    score = u => (shown.weight.get(u.key) || 0) * 1000 + u.score;
  }
  const q = gcUi.query.trim().toLowerCase();
  if (q) list = list.filter(u => u.key.includes(q) || u.label.includes(q) || colourName(u.rgb).includes(q) || [...u.forms].some(f => f.toLowerCase().includes(q)));
  return list.sort((a, b) => (!!state.colors[b.key] - !!state.colors[a.key]) || score(b) - score(a) || a.key.localeCompare(b.key));
}

function buildGameColours() {
  const host = $('#gc-list');
  if (!host) return;
  preview.markColour('');
  if (!gameUsage()) {
    host.replaceChildren(h('p', { class: 'hint', text: preview.status.mode === 'loading' ? 'Reading the game\'s styles…' : 'The game\'s styles could not be read here, so its colours cannot be listed. Colours already swapped are kept and exported.' }));
    refreshGcSummary();
    return;
  }
  const list = gcList();
  const shown = gcUi.all ? list : list.slice(0, GC_FIRST);
  // On this screen, each colour is described by what it is on here.
  const here = gcUi.screen ? preview.screenColours().subjects : null;
  const rows = shown.map(u => gcRow(u, here?.has(u.key) ? usageLabel(u, here.get(u.key)) : u.label));
  if (!list.length) rows.push(h('p', { class: 'empty', text: gcUi.query ? 'No game colour matches.' : 'No game colours found on this screen.' }));
  if (list.length > shown.length) rows.push(h('button', { type: 'button', class: 'small gc-more', text: `Show all ${list.length}`, onclick: () => { gcUi.all = true; buildGameColours(); } }));
  host.replaceChildren(...rows);
  refreshGcSummary(list.length);
}

function refreshGcSummary(count) {
  const el = $('#gc-summary');
  if (!el) return;
  if (count !== undefined) el.dataset.count = count;
  const swapped = Object.keys(state.colors).length;
  const n = +el.dataset.count || 0;
  el.textContent = (usage ? `${n} colour${n === 1 ? '' : 's'}${gcUi.screen ? ' on this screen' : ''}` : '') + (swapped ? ` · ${swapped} swapped` : '');
}

// Scrolls the list to a colour's row (showing it if a filter hides it).
function jumpToColour(key) {
  if (!gameUsage()?.has(key)) {
    toast(key + ' is not in the game\'s stylesheets (its scripts or pictures draw it), so a swap cannot reach it.', true);
    return;
  }
  let row = $(`#gc-list .gc-row[data-key="${key}"]`);
  if (!row) {
    gcUi.query = key;
    $('#gc-search').value = key;
    buildGameColours();
    row = $(`#gc-list .gc-row[data-key="${key}"]`);
  }
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row.classList.remove('flash');
  void row.offsetWidth;
  row.classList.add('flash');
}

// "Find colour": the game colours of a picked element and of the boxes around it.
function showFound(el) {
  const box = $('#gc-found');
  const { own, around } = preview.coloursOf(el);
  const all = gameUsage();
  const chip = ({ key, roles }) => {
    const known = all?.has(key);
    return h('button', { type: 'button', class: 'gc-chip' + (known ? '' : ' unknown') + (state.colors[key] ? ' changed' : ''),
      title: known ? 'Go to its row' : 'Not in the game\'s stylesheets: drawn by its scripts or pictures',
      onclick: () => jumpToColour(key), onmouseenter: () => preview.markColour(key), onmouseleave: () => preview.markColour('') },
    h('i', { style: `background:${key}` }), h('span', { text: key }), h('small', { text: roles.join(', ') }));
  };
  box.replaceChildren(
    h('div', { class: 'gc-found-head' }, h('span', {}, 'Colours of ', h('code', { text: preview.describe(el) })),
      h('button', { type: 'button', class: 'small', text: 'Close', onclick: () => { box.hidden = true; } })),
    own.length ? h('div', { class: 'gc-chips' }, ...own.map(chip)) : h('p', { class: 'empty', text: 'It shows no colour of its own.' }),
    around.length ? h('div', { class: 'gc-around', text: 'Around it' }) : '',
    around.length ? h('div', { class: 'gc-chips' }, ...around.map(chip)) : '');
  box.hidden = false;
}

// ---------------------------------------------------------------- which variables the game uses
// Each colour variable is set to a loud colour in a hidden copy of the
// preview, on every captured screen; the ones that change nothing are listed
// apart. Kept in this browser until the game's styles change.
const COLOUR_VARS = COLOR_GROUPS.flatMap(g => g.vars.map(v => v[0]));
const VAR_CHECK_VERSION = 1;

function sheetSignature() {
  let h1 = 0x811c9dc5;
  const add = text => { for (let i = 0; i < text.length; i++) { h1 ^= text.charCodeAt(i); h1 = Math.imul(h1, 16777619); } };
  add(String(VAR_CHECK_VERSION) + COLOUR_VARS.join(','));
  for (const s of preview.sheets) add(s.kind === 'style' ? s.text : s.href);
  for (const s of screens) if (s.capture) add(s.file);
  return (h1 >>> 0).toString(16);
}

async function checkVariables() {
  const note = $('#var-check');
  const captured = screens.filter(s => s.capture);
  if (!captured.length || !preview.canRecolour()) { note.textContent = ''; return; }
  const sig = sheetSignature();
  try {
    const saved = await store?.get('var-usage');
    if (saved && saved.sig === sig) { usedVars = new Set(saved.used); buildColours(); note.textContent = ''; return; }
  } catch {}
  note.textContent = 'Checking which variables the game uses…';
  try {
    const themeFor = vars => splitForPreview(filterThemeNodes(parseCss(customCss({ ...blankState(), vars }))).nodes);
    const used = await variableUsage(preview, captured, COLOUR_VARS, themeFor, (done, total) => { note.textContent = `Checking which variables the game uses… ${done} of ${total} screens`; });
    usedVars = used;
    store?.set('var-usage', { sig, used: [...used] }).catch(() => {});
    note.textContent = '';
    buildColours();
  } catch (e) {
    note.textContent = 'Could not check which variables the game uses: ' + (e?.message || e);
  }
}

// ---------------------------------------------------------------- fonts
const SYSTEM_FONTS = ['Georgia', 'Times New Roman', 'Verdana', 'Trebuchet MS', 'Consolas', 'Courier New', 'system-ui', 'serif', 'sans-serif', 'monospace'];
const fontPaths = () => [...files.keys()].filter(p => p.startsWith('assets/modfonts/') && FONT_TYPES.includes(extOf(p))).sort();

function buildFonts() {
  const list = $('#font-list');
  const paths = fontPaths();
  if (!paths.length) list.replaceChildren(h('div', { class: 'empty', text: 'No fonts yet. Upload some, or drop font files anywhere on this page.' }));
  else list.replaceChildren(...paths.map(path => {
    const file = path.slice('assets/modfonts/'.length);
    const entry = state.fonts.find(f => f.file === file);
    const sample = h('div', { class: 'sample', text: 'The quick fox jumps · 0123' });
    const remove = h('button', { type: 'button', class: 'small danger', text: 'Delete', onclick: async () => {
      if (!await confirmBox('Delete font?', `Delete ${file} from this theme?`, 'Delete')) return;
      await deleteFile(path);
      if (entry) {
        state.fonts = state.fonts.filter(f => f !== entry);
        for (const [k, v] of Object.entries(state.fontVars)) if (v === entry.family) delete state.fontVars[k];
      }
      buildFonts(); changed();
    } });
    let body;
    if (entry) {
      sample.style.fontFamily = `"${entry.family}", sans-serif`;
      loadEditorFont(entry.family, path);
      const fam = h('input', { value: entry.family, spellcheck: 'false', 'aria-label': 'Font name' });
      fam.addEventListener('change', () => {
        const old = entry.family, next = fam.value.trim().replace(/["\\]/g, '') || familyFromFile(file);
        entry.family = next; fam.value = next;
        for (const [k, v] of Object.entries(state.fontVars)) if (v === old) state.fontVars[k] = next;
        for (const el of state.elements) if (el.props?.fontFamily === old) el.props.fontFamily = next;
        buildFonts(); changed();
      });
      body = h('label', {}, 'Name', fam);
    } else {
      body = h('div', { class: 'meta' }, 'No @font-face from the creator. ',
        h('button', { type: 'button', class: 'small', text: 'Add one', onclick: () => { state.fonts.push({ file, family: uniqueFamily(familyFromFile(file)) }); buildFonts(); changed(); } }));
    }
    return h('div', { class: 'file-item' },
      h('div', {}, h('div', { text: file }), h('div', { class: 'meta', text: kb(files.get(path).size) })), remove, body, sample);
  }));
  const tooMany = paths.length > 4 ? h('div', { class: 'warn-text', text: `${paths.length} font files. More than 4 slows the game's first paint; keep the ones you use.` }) : null;
  if (tooMany) list.append(tooMany);

  const families = state.fonts.map(f => f.family);
  $('#font-vars').replaceChildren(...FONT_VARS.map(([name, label]) => {
    const sel = h('select', { 'aria-label': label },
      h('option', { value: '', text: 'Game default' }),
      families.length ? h('optgroup', { label: 'Your fonts' }, ...families.map(f => h('option', { value: f, text: f }))) : null,
      h('optgroup', { label: 'On the player\'s computer' }, ...SYSTEM_FONTS.map(f => h('option', { value: f, text: f }))));
    sel.value = state.fontVars[name] || '';
    if (state.fontVars[name] && sel.value !== state.fontVars[name]) sel.append(h('option', { value: state.fontVars[name], text: state.fontVars[name] })), sel.value = state.fontVars[name];
    const row = h('div', { class: 'font-var' + (state.fontVars[name] ? ' changed' : '') }, h('div', { class: 'name' }, label, h('code', { text: name })), sel);
    sel.addEventListener('change', () => {
      if (sel.value) state.fontVars[name] = sel.value; else delete state.fontVars[name];
      row.classList.toggle('changed', !!sel.value);
      changed();
    });
    return row;
  }));
}

function uniqueFamily(name) {
  let n = name, i = 2;
  while (state.fonts.some(f => f.family === n)) n = name + ' ' + i++;
  return n;
}
function uniquePath(dir, name) {
  let p = dir + name, i = 2;
  const ext = extOf(name), base = ext ? name.slice(0, -ext.length - 1) : name;
  while (files.has(p)) p = dir + base + '-' + i++ + (ext ? '.' + ext : '');
  return p;
}

async function addFont(file) {
  const ext = extOf(file.name);
  if (!FONT_TYPES.includes(ext)) return false;
  const path = uniquePath('assets/modfonts/', cleanFileName(file.name));
  const blob = new Blob([await file.arrayBuffer()], { type: MIME[ext] });
  files.set(path, blob);
  await saveFile(path, blob);
  const name = path.slice('assets/modfonts/'.length);
  state.fonts.push({ file: name, family: uniqueFamily(familyFromFile(name)) });
  return true;
}

// ---------------------------------------------------------------- images
const imagePaths = () => [...files.keys()].filter(p => p.startsWith('assets/theme/') && IMAGE_TYPES.includes(extOf(p))).sort();

async function addImage(file) {
  const ext = extOf(file.name);
  if (!IMAGE_TYPES.includes(ext)) return false;
  const path = uniquePath('assets/theme/', cleanFileName(file.name));
  const blob = new Blob([await file.arrayBuffer()], { type: MIME[ext] });
  files.set(path, blob);
  await saveFile(path, blob);
  await measure(path);
  return true;
}

function imageWarnings(path) {
  const m = imageMeta.get(path) || {}, size = files.get(path)?.size || 0, out = [];
  if (m.w > 2048 || m.h > 2048) out.push(`${m.w} × ${m.h} px: over 2048 px uses a lot of graphics memory.`);
  if (size > 1048576) out.push(`${kb(size)}: over 1 MB slows loading.`);
  if (m.bad) out.push('The browser could not read this image.');
  return out;
}

function buildImages() {
  const paths = imagePaths();
  const grid = $('#image-list');
  if (!paths.length) grid.replaceChildren(h('div', { class: 'empty', text: 'No images yet. Upload some, or drop them anywhere on this page.' }));
  else grid.replaceChildren(...paths.map(path => {
    const name = path.slice('assets/theme/'.length);
    const m = imageMeta.get(path) || {};
    const warn = imageWarnings(path);
    const use = (what) => {
      if (!picked) { toast('Pick an element in the preview first.'); showTab('element'); return; }
      if (what === 'bg') setProp('bgImage', { file: path, size: 'cover', repeat: 'no-repeat', position: 'center', ...(getProp('bgImage') || {}), file: path });
      else {
        const slice = Math.max(1, Math.round(Math.min(m.w || 48, m.h || 48) / 3));
        setProp('borderImage', { slice, width: Math.min(slice, 24), repeat: 'stretch', fill: true, ...(getProp('borderImage') || {}), file: path });
      }
      buildElementEditor();
      showTab('element');
    };
    return h('div', { class: 'image-card' },
      h('div', { class: 'thumb' }, h('img', { src: urlFor(path), alt: '' })),
      h('div', { class: 'nm', title: name, text: name }),
      h('div', { class: 'meta', text: (m.w ? `${m.w} × ${m.h} · ` : '') + kb(files.get(path).size) }),
      ...warn.map(w => h('div', { class: 'warn-text', text: w })),
      h('div', { class: 'btns' },
        h('button', { type: 'button', text: 'Background', title: 'Background of the picked element', onclick: () => use('bg') }),
        h('button', { type: 'button', text: 'Frame', title: 'Nine-slice frame (border-image) of the picked element', onclick: () => use('frame') }),
        h('button', { type: 'button', text: 'Copy url()', onclick: () => copy(`url("theme/${name}")`) }),
        h('button', { type: 'button', class: 'danger', text: 'Delete', onclick: async () => {
          if (!await confirmBox('Delete image?', `Delete ${name} from this theme?`, 'Delete')) return;
          await deleteFile(path);
          buildImages(); changed();
          if (picked) buildElementEditor();
        } })));
  }));
  // Other files kept from an import (sounds, game file replacements).
  const others = [...files.keys()].filter(p => !imagePaths().includes(p) && !fontPaths().includes(p)).sort();
  const extra = Object.keys(state.extra).sort();
  $('#other-files').replaceChildren(...(others.length || extra.length ? [h('h3', { text: 'Other files in the theme' }),
    h('p', { class: 'hint', text: 'Kept from an import and exported as they are.' }),
    h('div', { class: 'file-list' }, ...others.map(p => h('div', { class: 'file-item' }, h('div', {}, h('div', { text: p }), h('div', { class: 'meta', text: kb(files.get(p).size) })),
      h('button', { type: 'button', class: 'small danger', text: 'Delete', onclick: async () => { await deleteFile(p); buildImages(); changed(); } }))),
    ...extra.map(p => h('div', { class: 'file-item' }, h('div', {}, h('div', { text: p }), h('div', { class: 'meta', text: 'text' })),
      h('button', { type: 'button', class: 'small danger', text: 'Delete', onclick: () => { delete state.extra[p]; buildImages(); changed(); } }))))] : []));
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { toast('Could not copy here. Select the text instead.', true); }
}

// ---------------------------------------------------------------- element picking and editing
// mode: 'element' (edit what is picked) or 'colour' (Find colour).
let pickMode = 'element';
function setPicking(on, mode = 'element') {
  pickMode = mode;
  preview.setPicking(on);
  const element = on && mode === 'element', colour = on && mode === 'colour';
  $('#btn-pick').setAttribute('aria-pressed', String(element));
  $('#btn-pick').textContent = element ? 'Click an element… (Esc)' : 'Pick element';
  $('#btn-find-colour').setAttribute('aria-pressed', String(colour));
  $('#btn-find-colour').textContent = colour ? 'Click something… (Esc)' : 'Find colour';
}

function onPick(el) {
  if (pickMode === 'colour') {
    setPicking(false);
    showTab('colours');
    showFound(el);
    return;
  }
  setPicking(false);
  const { general, specific } = preview.selectorsFor(el);
  const existing = state.elements.find(e => e.sel === specific) ? specific : general;
  picked = { sel: existing, general, specific, el };
  preview.mark(picked.sel);
  showTab('element');
  buildElementEditor();
  buildElementList();
}

const entryFor = sel => state.elements.find(e => e.sel === sel);
function getProp(key) {
  const e = picked && entryFor(picked.sel);
  return e ? e.props[key] : undefined;
}
function prune(props) {
  for (const [k, v] of Object.entries(props)) {
    if (v === '' || v === undefined || v === null || v === false) delete props[k];
    else if (typeof v === 'object') {
      if ((k === 'bgImage' || k === 'borderImage') && !v.file) delete props[k];
      else if ((k === 'shadow' || k === 'glow') && !v.color) delete props[k];
    }
  }
  return props;
}
function setProp(key, value) {
  if (!picked) return;
  let e = entryFor(picked.sel);
  if (!e) { e = { sel: picked.sel, props: {} }; state.elements.push(e); }
  e.props[key] = value;
  prune(e.props);
  if (!Object.keys(e.props).length) state.elements = state.elements.filter(x => x !== e);
  changed();
  buildElementList();
}
function setSub(key, sub, value) {
  const cur = { ...(getProp(key) || {}) };
  cur[sub] = value;
  setProp(key, cur);
}

function moveSelector(next) {
  next = next.trim();
  if (!picked || !next || next === picked.sel) return;
  const e = entryFor(picked.sel);
  if (e && !entryFor(next)) e.sel = next;
  picked.sel = next;
  preview.mark(next);
  changed();
  buildElementEditor();
  buildElementList();
}

function refreshMatchNote() {
  const note = $('#sel-note');
  if (!note || !picked) return;
  const n = preview.count(picked.sel);
  note.textContent = n < 0 ? 'Not a valid selector.' : n === 0 ? 'Matches nothing on this screen (it may be on another).' : `Matches ${n} element${n === 1 ? '' : 's'} on this screen.`;
  note.classList.toggle('bad', n < 0);
}

function fontOptions() {
  return [['', 'Unchanged'], ...state.fonts.map(f => [f.family, f.family]),
    ['var(--menu-font)', 'Game: menu font'], ['var(--g-pixel)', 'Game: pixel font'], ['var(--ui-font-display)', 'Game: display font'],
    ...SYSTEM_FONTS.map(f => [f, f])];
}

function buildElementEditor() {
  const host = $('#element-editor');
  if (!picked) {
    host.replaceChildren(h('p', { class: 'hint', text: 'Click "Pick element", then click something in the preview. Hovering shows what you will get.' }),
      h('button', { type: 'button', class: 'primary', text: 'Pick element', onclick: () => setPicking(true) }));
    return;
  }
  const selInput = h('input', { value: picked.sel, spellcheck: 'false', 'aria-label': 'Selector' });
  selInput.addEventListener('change', () => moveSelector(selInput.value));
  selInput.addEventListener('keydown', e => { if (e.key === 'Enter') moveSelector(selInput.value); });
  const scopeBtn = (label, sel, title) => h('button', { type: 'button', class: 'small', title, text: label, 'aria-pressed': String(picked.sel === sel), onclick: () => moveSelector(sel) });
  const parent = picked.el?.parentElement;
  const head = h('div', { class: 'picked' },
    h('div', { class: 'sel' }, selInput, h('button', { type: 'button', class: 'small', text: 'Pick again', onclick: () => setPicking(true) })),
    h('p', { class: 'sel-note', id: 'sel-note' }),
    h('div', { class: 'scope' },
      picked.general !== picked.specific ? scopeBtn('All like it', picked.general, picked.general) : null,
      picked.general !== picked.specific ? scopeBtn('Just this one', picked.specific, picked.specific) : null,
      parent && parent !== parent.ownerDocument.body ? h('button', { type: 'button', class: 'small', text: 'Parent', title: 'Edit the element around it', onclick: () => onPick(parent) }) : null,
      entryFor(picked.sel) ? h('button', { type: 'button', class: 'small danger', text: 'Clear edits', onclick: () => {
        state.elements = state.elements.filter(e => e.sel !== picked.sel); changed(); buildElementEditor(); buildElementList();
      } }) : null));

  const field = (label, ...ctl) => h('div', { class: 'field' }, h('span', { text: label }), h('div', { class: 'ctl' }, ...ctl));
  const color = (key, sub) => colorControl(sub ? getProp(key)?.[sub] || '' : getProp(key) || '', v => (sub ? setSub(key, sub, v) : setProp(key, v)));
  const num = (key, sub, attrs = {}) => {
    const cur = sub ? getProp(key)?.[sub] : getProp(key);
    const i = h('input', { type: 'number', value: cur ?? '', ...attrs });
    i.addEventListener('input', () => { const v = i.value === '' ? '' : Number(i.value); sub ? setSub(key, sub, v) : setProp(key, v); });
    return i;
  };
  const select = (key, sub, options, def = '') => {
    const cur = (sub ? getProp(key)?.[sub] : getProp(key)) ?? def;
    const s = h('select', {}, ...options.map(([v, t]) => h('option', { value: v, text: t })));
    s.value = cur;
    if (s.value !== String(cur)) { s.append(h('option', { value: cur, text: cur })); s.value = cur; }
    s.addEventListener('change', () => (sub ? setSub(key, sub, s.value) : setProp(key, s.value)));
    return s;
  };
  const range = (key, min, max, step, def, fmt = v => v) => {
    const cur = getProp(key) ?? def;
    const out = h('span', { class: 'out', text: fmt(cur) });
    const r = h('input', { type: 'range', min, max, step, value: cur });
    r.addEventListener('input', () => { out.textContent = fmt(r.value); setProp(key, +r.value === def ? '' : +r.value); });
    return [r, out];
  };
  const check = (key, sub, label) => {
    const cur = sub ? getProp(key)?.[sub] : getProp(key);
    const c = h('input', { type: 'checkbox', checked: !!cur });
    c.addEventListener('change', () => (sub ? setSub(key, sub, c.checked) : setProp(key, c.checked)));
    return h('label', { class: 'check', style: 'margin:0' }, c, label);
  };
  const images = [['', 'None'], ...imagePaths().map(p => [p, p.slice('assets/theme/'.length)])];
  const noImages = images.length === 1 ? h('span', { class: 'muted', text: 'Upload images first.' }) : null;

  host.replaceChildren(head,
    h('div', { class: 'fieldset' }, h('h4', { text: 'Text' }),
      field('Colour', color('color')),
      field('Font', select('fontFamily', null, fontOptions())),
      field('Size (px)', num('fontSize', null, { min: 6, max: 96 })),
      field('Glow', color('glow', 'color')),
      field('Glow blur', num('glow', 'blur', { min: 0, max: 40 }))),
    h('div', { class: 'fieldset' }, h('h4', { text: 'Background' }),
      field('Colour', color('bg')),
      field('Image', select('bgImage', 'file', images), noImages),
      field('Size', select('bgImage', 'size', [['cover', 'Cover'], ['contain', 'Contain'], ['auto', 'Actual size'], ['100% 100%', 'Stretch']], 'cover')),
      field('Repeat', select('bgImage', 'repeat', [['no-repeat', 'No'], ['repeat', 'Tile'], ['repeat-x', 'Across'], ['repeat-y', 'Down'], ['round', 'Tile, fitted']], 'no-repeat')),
      field('Position', select('bgImage', 'position', [['center', 'Centre'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['top left', 'Top left'], ['top right', 'Top right'], ['bottom left', 'Bottom left'], ['bottom right', 'Bottom right']], 'center'))),
    h('div', { class: 'fieldset' }, h('h4', { text: 'Frame (nine-slice image)' }),
      field('Image', select('borderImage', 'file', images), noImages),
      field('Slice (px)', num('borderImage', 'slice', { min: 0, max: 512 })),
      field('Width (px)', num('borderImage', 'width', { min: 0, max: 128 })),
      field('Edges', select('borderImage', 'repeat', [['stretch', 'Stretch'], ['repeat', 'Tile'], ['round', 'Tile, fitted'], ['space', 'Tile, spaced']], 'stretch')),
      field('', check('borderImage', 'fill', 'Fill the middle'))),
    h('div', { class: 'fieldset' }, h('h4', { text: 'Border' }),
      field('Colour', color('borderColor')),
      field('Width (px)', num('borderWidth', null, { min: 0, max: 40 })),
      field('Rounding (px)', num('borderRadius', null, { min: 0, max: 200 }))),
    h('div', { class: 'fieldset' }, h('h4', { text: 'Effects' }),
      field('Opacity', ...range('opacity', 0, 1, 0.05, 1, v => Math.round(v * 100) + '%')),
      field('Shadow colour', color('shadow', 'color')),
      field('Shadow', num('shadow', 'x', { title: 'Across (px)', placeholder: 'x' }), num('shadow', 'y', { title: 'Down (px)', placeholder: 'y' }),
        num('shadow', 'blur', { title: 'Blur (px)', placeholder: 'blur', min: 0 }), num('shadow', 'spread', { title: 'Spread (px)', placeholder: 'spread' })),
      field('', check('shadow', 'inset', 'Inside the box'))),
    h('div', { class: 'fieldset' }, h('h4', { text: 'Place' }),
      field('', check('hide', null, 'Hide it')),
      field('Move (px)', num('dx', null, { title: 'Right', placeholder: 'right' }), num('dy', null, { title: 'Down', placeholder: 'down' })),
      field('Scale', ...range('scale', 0.25, 2.5, 0.05, 1, v => Math.round(v * 100) + '%'))));
  refreshMatchNote();
}

function buildElementList() {
  const host = $('#element-list');
  if (!state.elements.length) { host.replaceChildren(h('div', { class: 'empty', text: 'None yet.' })); return; }
  host.replaceChildren(...state.elements.map(e => {
    const n = preview.count(e.sel);
    return h('div', { class: 'item' + (picked?.sel === e.sel ? ' current' : '') },
      h('code', { title: e.sel, text: e.sel }), h('span', { class: 'muted', style: 'font-size:12px', text: n > 0 ? '×' + n : '' }),
      h('button', { type: 'button', class: 'small', text: 'Edit', onclick: () => {
        let el = null;
        try { el = preview.doc.querySelector(e.sel); } catch {}
        picked = { sel: e.sel, general: e.sel, specific: e.sel, el };
        preview.mark(e.sel); buildElementEditor(); buildElementList();
      } }),
      h('button', { type: 'button', class: 'small danger', text: 'Remove', onclick: () => {
        state.elements = state.elements.filter(x => x !== e);
        changed(); buildElementList(); if (picked?.sel === e.sel) buildElementEditor();
      } }));
  }));
}

// ---------------------------------------------------------------- palette
const PALETTE_FIELDS = [
  ['panelHue', 'Panel hue', 0, 360, 1, v => v + '°'],
  ['panelSaturation', 'Panel saturation', 0, 3, 0.05, v => '×' + (+v).toFixed(2)],
  ['panelMinSaturation', 'Least saturation', 0, 1, 0.01, v => (+v).toFixed(2)],
  ['panelLightness', 'Panel lightness', 0.3, 2, 0.01, v => '×' + (+v).toFixed(2)],
  ['brightHue', 'Bright green becomes', 0, 360, 1, v => v + '°'],
];
const SAMPLE_COLOURS = ['#0f1a12', '#1b2a20', '#2c4130', '#33452f', '#9aa78f', '#9fcf7a', '#e0c27a'];

function buildPalette() {
  $('#palette-on').checked = !!state.palette;
  const host = $('#palette-fields');
  if (!state.palette) { host.replaceChildren(); return; }
  const p = state.palette;
  const swatches = h('div', { class: 'palette-swatches', title: 'Some of the game\'s colours, before (top) and after' });
  const paintSwatches = () => {
    const full = { ...DEFAULT_PALETTE, ...p };
    swatches.replaceChildren(...SAMPLE_COLOURS.map(c => h('div', {}, h('i', { style: `display:block;background:${c}` }), h('i', { style: `display:block;margin-top:2px;background:${full.enabled === false ? c : remapValue(c, full)}` }))));
  };
  const enabled = h('input', { type: 'checkbox', checked: p.enabled !== false });
  enabled.addEventListener('change', () => { p.enabled = enabled.checked; paintSwatches(); changed({ palette: true }); });
  host.replaceChildren(
    h('label', { class: 'check' }, enabled, 'enabled (off keeps the game\'s own colours)'),
    ...PALETTE_FIELDS.map(([key, label, min, max, step, fmt]) => {
      const val = p[key] ?? DEFAULT_PALETTE[key];
      const out = h('output', { text: fmt(val) });
      const r = h('input', { type: 'range', min, max, step, value: val, 'aria-label': label });
      r.addEventListener('input', () => { p[key] = +r.value; out.textContent = fmt(r.value); paintSwatches(); changed({ palette: true }); });
      const row = h('div', { class: 'slider-row' }, h('span', { text: label }), r, out);
      return /Hue|becomes/.test(label) ? h('div', {}, row, h('div', { class: 'slider-row', style: 'padding:0' }, h('span'), h('div', { class: 'hue-bar' }), h('span'))) : row;
    }),
    swatches,
    h('p', { class: 'hint', text: preview.canRecolour() ? 'The preview recolours the game\'s live styles the way the app does. Small differences are possible.' : 'The game\'s styles could not be read here, so the preview cannot show the recolour. The app still applies it.' }));
  paintSwatches();
}

// ---------------------------------------------------------------- info
function buildInfo() {
  const form = $('#info-form');
  for (const el of form.elements) if (el.name) el.value = state.info[el.name] ?? '';
  refreshId();
}
function refreshId() {
  const err = validateId(state.info.id);
  const input = $('#info-form').elements.id;
  input.classList.toggle('bad', !!err);
  const note = $('#id-note');
  note.classList.toggle('bad', !!err);
  if (err) note.textContent = err;
  else note.replaceChildren('The file will be ', h('b', { text: state.info.id + '.theme' }), '. Letters, digits, . _ and -.');
  $('#install-file').textContent = (state.info.id || 'my-theme') + '.theme';
}

// ---------------------------------------------------------------- checks
function refreshChecks() {
  const items = checkCss(last.nodes, last.stripped);
  for (const path of imagePaths()) for (const w of imageWarnings(path)) items.push({ level: 'warn', text: `${path.slice(13)}: ${w}`, where: '' });
  const fonts = fontPaths();
  if (fonts.length > 4) items.push({ level: 'warn', text: `${fonts.length} font files. More than 4 slows the game's first paint.`, where: '' });
  const used = usedAssets(last.nodes);
  for (const p of used) if (!files.has(p)) items.push({ level: 'warn', text: `custom.css names ${p.replace(/^assets\//, '')}, but the theme has no such file.`, where: '' });
  for (const p of imagePaths()) if (!used.has(p)) items.push({ level: 'note', text: `${p.slice(13)} is not used by custom.css. Delete it if you do not need it.`, where: '' });
  const idErr = validateId(state.info.id);
  if (idErr) items.unshift({ level: 'warn', text: 'Theme id: ' + idErr, where: '' });
  const warns = items.filter(i => i.level === 'warn').length;
  const badge = $('#check-badge');
  badge.hidden = !warns;
  badge.textContent = warns;
  if ($('[data-panel="check"]').hidden) return;
  const list = $('#check-list');
  if (!items.length) list.replaceChildren(h('li', { class: 'ok', text: 'Nothing to report. The theme should cost the game nothing noticeable.' }));
  else list.replaceChildren(...items.map(i => h('li', { class: i.level }, i.text, i.where ? h('code', { text: i.where }) : null)));
}

// ---------------------------------------------------------------- whole-theme actions
function rebuildAll() {
  buildColours();
  buildGameColours();
  buildFonts();
  buildImages();
  buildPalette();
  buildInfo();
  picked = null;
  preview.mark('');
  buildElementEditor();
  buildElementList();
  $('#user-css').value = state.userCss;
  apply();
  paletteSoon();
}

function isBlank() {
  const b = blankState();
  return !files.size && JSON.stringify({ ...state, idTouched: false }) === JSON.stringify({ ...b, idTouched: false });
}

async function replaceTheme(next, nextFiles) {
  for (const p of [...urls.keys()]) dropUrl(p);
  imageMeta.clear();
  state = { ...blankState(), ...next };
  files = nextFiles;
  if (store) {
    try {
      await store.clear();
      await store.set('state', clone(state));
      for (const [p, b] of files) await store.set('file:' + p, b);
      await store.set('ui', clone(ui));
      setSaved('Saved in this browser');
    } catch (e) { setSaved('Not saved: ' + (e?.message || 'storage refused'), true); }
  }
  await Promise.all(imagePaths().map(measure));
  rebuildAll();
}

async function importFrom(source, label) {
  if (!isBlank() && !await confirmBox('Replace the current theme?', `Importing ${label} replaces what you have here. Export it first if you want to keep it.`, 'Import')) return;
  try {
    const { state: next, files: nextFiles, notes } = await importTheme(source);
    await replaceTheme(next, nextFiles);
    toast(`Imported ${label}.` + (notes.length ? ' ' + notes.join(' ') : ''));
  } catch (e) {
    toast(`Could not import ${label}: ${e?.message || e}`, true);
  }
}

async function exportNow() {
  const err = validateId(state.info.id);
  if (err) { showTab('info'); toast('Fix the theme id first: ' + err, true); return; }
  try {
    const blob = await exportTheme(state, files);
    const a = h('a', { href: URL.createObjectURL(blob), download: state.info.id + '.theme' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    toast(`Saved ${state.info.id}.theme. Drop it onto the Asciilands Desktop window to install it.`);
  } catch (e) { toast('Could not export: ' + (e?.message || e), true); }
}

// ---------------------------------------------------------------- drag and drop
async function readDir(entry, prefix = '') {
  const out = [];
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) {
      if (e.isDirectory) out.push(...await readDir(e, prefix + e.name + '/'));
      else out.push({ path: prefix + e.name, file: await new Promise((res, rej) => e.file(res, rej)) });
    }
  }
  return out;
}

async function addFiles(list) {
  let images = 0, fonts = 0;
  const skipped = [];
  const empty = [];
  for (const f of list) {
    if (!f.size) { empty.push(f.name); continue; }
    if (await addImage(f)) images++;
    else if (await addFont(f)) fonts++;
    else skipped.push(f.name);
  }
  if (images) buildImages();
  if (fonts) buildFonts();
  if (images || fonts) changed();
  const parts = [];
  if (images) parts.push(`${images} image${images > 1 ? 's' : ''} added to assets/theme/`);
  if (fonts) parts.push(`${fonts} font${fonts > 1 ? 's' : ''} added to assets/modfonts/`);
  if (skipped.length) parts.push('skipped ' + skipped.slice(0, 3).join(', ') + (skipped.length > 3 ? '…' : '') + ' (not an image, font or .theme)');
  if (empty.length) parts.push('skipped ' + empty.slice(0, 3).join(', ') + ' (empty file)');
  if (parts.length) toast(parts.join('; ') + '.', !images && !fonts);
}

async function handleDrop(dt) {
  const entries = [...(dt.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  const dirs = entries.filter(e => e.isDirectory);
  if (dirs.length) {
    const dir = dirs[0];
    const list = await readDir(dir);
    const looksLikeTheme = list.some(f => /^(theme\.json|custom\.css)$/.test(f.path));
    if (looksLikeTheme) return importFrom(list, `the folder "${dir.name}"`);
    return addFiles(list.map(f => f.file));
  }
  const dropped = [...dt.files];
  const pack = dropped.find(f => /\.(theme|zip)$/i.test(f.name));
  if (pack) return importFrom(pack, pack.name);
  return addFiles(dropped);
}

function installDrop(target) {
  const overlay = $('#drop-overlay');
  let hideTimer = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  target.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    overlay.hidden = false;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { overlay.hidden = true; }, 160);
  });
  target.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    overlay.hidden = true;
    handleDrop(e.dataTransfer);
  });
}

// ---------------------------------------------------------------- start
function wire() {
  document.querySelectorAll('.tabs [data-tab]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#btn-pick').addEventListener('click', () => setPicking(!(preview.picking && pickMode === 'element')));
  $('#btn-find-colour').addEventListener('click', () => setPicking(!(preview.picking && pickMode === 'colour'), 'colour'));
  $('#gc-search').addEventListener('input', e => { gcUi.query = e.target.value; gcUi.all = false; buildGameColours(); });
  $('#gc-screen').addEventListener('change', e => { gcUi.screen = e.target.checked; gcUi.all = false; buildGameColours(); });
  $('#preview-size').addEventListener('change', e => { ui.size = e.target.value; saveUi(); fitPreview(); });
  new ResizeObserver(fitPreview).observe($('#frame-wrap'));
  $('#btn-install').addEventListener('click', () => $('#dlg-install').showModal());
  $('#btn-export').addEventListener('click', exportNow);
  $('#btn-import').addEventListener('click', () => $('#file-import').click());
  $('#file-import').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFrom(f, f.name); });
  $('#btn-new').addEventListener('click', async () => {
    if (!await confirmBox('Start a new theme?', 'This clears the theme you have here, its files included. Export it first if you want to keep it.', 'Start new')) return;
    await replaceTheme(blankState(), new Map());
    toast('New theme started.');
  });
  $('#btn-add-font').addEventListener('click', () => $('#file-font').click());
  $('#file-font').addEventListener('change', e => { const l = [...e.target.files]; e.target.value = ''; addFiles(l); });
  $('#btn-add-image').addEventListener('click', () => $('#file-image').click());
  $('#file-image').addEventListener('change', e => { const l = [...e.target.files]; e.target.value = ''; addFiles(l); });
  $('#btn-copy-css').addEventListener('click', () => copy(customCss(state)));
  const userCss = $('#user-css');
  userCss.addEventListener('input', () => { state.userCss = userCss.value; changed(); });
  userCss.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    e.preventDefault();
    userCss.setRangeText('  ', userCss.selectionStart, userCss.selectionEnd, 'end');
    state.userCss = userCss.value; changed();
  });
  $('#palette-on').addEventListener('change', e => {
    if (e.target.checked) state.palette = paletteStash || { ...DEFAULT_PALETTE };
    else { paletteStash = state.palette; state.palette = null; }
    buildPalette();
    changed({ palette: true });
  });
  $('#info-form').addEventListener('input', e => {
    const name = e.target.name;
    if (!name) return;
    state.info[name] = e.target.value;
    if (name === 'id') state.idTouched = true;
    if (name === 'name' && !state.idTouched) {
      state.info.id = idFromName(e.target.value);
      $('#info-form').elements.id.value = state.info.id;
    }
    refreshId();
    changed();
  });
  $('#info-form').addEventListener('submit', e => e.preventDefault());
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && preview.picking) setPicking(false); });
  installDrop(window);
}

async function start() {
  wire();
  await loadCaptures();
  buildScreens();
  try {
    store = openStore('asciiwraps-theme-creator');
    const saved = await store.get('state');
    if (saved) state = { ...blankState(), ...saved, info: { ...blankState().info, ...saved.info } };
    const savedUi = await store.get('ui');
    if (savedUi) ui = { ...ui, ...savedUi };
    for (const k of await store.keys()) if (typeof k === 'string' && k.startsWith('file:')) files.set(k.slice(5), await store.get(k));
    setSaved(saved ? 'Saved in this browser' : 'Not saved yet');
  } catch (e) {
    store = null;
    setSaved('Not saved: this browser blocks storage here', true);
  }
  await Promise.all(imagePaths().map(measure));
  $('#preview-size').value = ui.size;
  fitPreview();
  await preview.ready();
  installDrop(preview.doc);
  await showScreen(ui.screen);
  showTab(ui.tab === 'element' ? 'colours' : ui.tab);
  rebuildAll();

  const status = $('#css-status');
  status.textContent = 'Loading the game\'s styles…';
  const s = await preview.loadGame();
  status.classList.toggle('ok', s.mode === 'live');
  status.textContent = {
    live: '· Styled with the game\'s live stylesheets.',
    fallback: '· The game page could not be read; styled with its main stylesheets.',
    links: '· Some of the game\'s styles were linked, not read: the palette preview skips them.',
    none: '· The game\'s styles could not be loaded (offline?). The preview is unstyled; export still works.',
  }[s.mode];
  defaults = preview.defaults(ALL_VARS);
  buildColours();
  buildGameColours();
  buildPalette();
  apply();
  paletteSoon();
  preview.redraw();
  checkVariables();
}

start();
