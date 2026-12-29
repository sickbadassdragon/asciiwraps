// Alchemy Notebook — lightweight ingredient & grind-bar zone guide for Asciilands (Asciiwraps).
// Format 2 script-only mod (main only): read-only DOM anchoring, zero game-code edits, zero automation.

'use strict';

const MOD_TAG = '[alchemy-notebook]';
const STORAGE_KEY = 'alchemyNotebookV1';
const MAX_ZONES = 5;
const NAME_MAX = 48;
const ZONE_NAME_MAX = 32;
const COLORS = [
  '#ff5c5c', // red
  '#4dabf7', // blue
  '#ffe066', // gold
  '#8ce99a', // green
  '#b197fc', // violet
  '#ffa94d', // orange
  '#f783ac', // pink
  '#f1f3f5', // white
];
const LABEL_MODES = ['above', 'below', 'off'];

// ---- game state (from official Asciiwraps API) ----
let gameState = asciiwraps.state.get();

// ---- helpers ----
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const round4 = n => Math.round(n * 10000) / 10000;
const newId = () => {
  try { return crypto.randomUUID(); }
  catch { return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
};
const cleanText = (s, max) => String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
const validColor = c => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) ? c.toLowerCase() : null;
const pctText = v => (clamp(v, 0, 1) * 100).toFixed(1) + '%';

// ---- read-only game DOM inspection (never modifies game DOM) ----
function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  if (typeof el.closest === 'function' && el.closest('[hidden]')) return false;
  if (typeof el.checkVisibility === 'function') {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  } else if (typeof getComputedStyle === 'function') {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hidden) return false;
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
      cur = cur.parentElement;
    }
  }
  const rect = el.getBoundingClientRect();
  if (!(rect.width > 10 && rect.height > 4)) return false;
  if (rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0 || rect.top >= innerHeight) return false;
  return true;
}

function isMenuOpen() {
  const gm = typeof document.getElementById === 'function' ? document.getElementById('game-menu') : null;
  if (gm) {
    if (gm.hidden) return false;
    if (document.body && document.body.classList && !document.body.classList.contains('game-menu-open')) return false;
  }
  if (gameState && typeof gameState.menuOpen === 'boolean' && !gameState.menuOpen) return false;
  if (gm) return true;
  if (gameState && typeof gameState.menuOpen === 'boolean') return gameState.menuOpen;
  return !!findGrindBar();
}

function findGrindBar() {
  if (!isMenuOpen()) return null;
  const selectors = [
    '.alch-mortar-screen .alch-fine-bar',
    '.alch-fine .alch-fine-bar',
    '.alch-fine-bar',
  ];
  for (const sel of selectors) {
    const nodes = typeof document.querySelectorAll === 'function'
      ? document.querySelectorAll(sel)
      : (() => { const n = document.querySelector(sel); return n ? [n] : []; })();
    for (const el of nodes) {
      if (!isElementVisible(el)) continue;
      return { el, rect: el.getBoundingClientRect() };
    }
  }
  return null;
}

function isAlchemyScreenVisible() {
  if (!isMenuOpen()) return false;
  const selectors = ['.alch-mortar-screen', '.alchemy-bench', '.alch-fine-bar'];
  for (const sel of selectors) {
    const nodes = typeof document.querySelectorAll === 'function'
      ? document.querySelectorAll(sel)
      : (() => { const n = document.querySelector(sel); return n ? [n] : []; })();
    for (const el of nodes) {
      if (isElementVisible(el)) return true;
    }
  }
  return false;
}

function readCurrentMortarIngredient() {
  if (!isMenuOpen()) return '';
  const el = document.querySelector('.alch-mortar-screen .alch-fine-head b, .alch-fine-head b');
  return el && isElementVisible(el) ? cleanText(el.textContent, NAME_MAX) : '';
}

// ---- data model & sanitization ----
function sanitizeZone(raw, fallbackIdx) {
  if (!raw || typeof raw !== 'object') return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const anchor = raw.anchor === 'screen' ? 'screen' : 'bar';
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : newId(),
    name: cleanText(raw.name, ZONE_NAME_MAX),
    anchor,
    x: round4(clamp(x, 0, 1)),
    y: round4(anchor === 'bar' ? clamp(y, -2, 3) : clamp(y, 0, 1)),
    color: validColor(raw.color) || COLORS[fallbackIdx % COLORS.length],
    enabled: raw.enabled !== false,
  };
}

function sanitizeIngredient(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanText(raw.name, NAME_MAX);
  if (!name) return null;
  const rawZones = Array.isArray(raw.zones) ? raw.zones : [];
  const zones = [];
  for (let i = 0; i < rawZones.length && zones.length < MAX_ZONES; i++) {
    const z = sanitizeZone(rawZones[i], zones.length);
    if (z) zones.push(z);
  }
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : newId(),
    name,
    zones,
  };
}

// Ids must stay unique: an imported backup can bring back an ingredient under the id of one
// that was renamed since. The first keeps its id, later ones get a new one.
function fixDuplicateIds(list) {
  const claim = (item, seen) => {
    while (seen.has(item.id)) item.id = newId();
    seen.add(item.id);
  };
  const ingIds = new Set();
  for (const ing of list) {
    claim(ing, ingIds);
    const zoneIds = new Set();
    for (const z of ing.zones) claim(z, zoneIds);
  }
}

let ingredients = [];
let activeId = null;         // single active ingredient whose markers show on screen
let expandedId = null;       // expanded ingredient row in notebook
let prefs = {
  min: false,
  pos: null,                 // { left, top }
  labelMode: 'above',        // 'above' | 'below' | 'off'
};

// transient UI state
let editIngId = null;        // when renaming an ingredient via top input
let confirmDelIng = null;
let confirmDelTimer = null;
let dlgTarget = null;        // { ingId, zoneId }
let pickState = null;        // { ingId, zoneId|null } (null = adding new zone)
let lastMarkerSig = '';

// ---- storage persistence (queued async saves via asciiwraps.storage) ----
let saveQueued = false;
let saving = false;

function buildPayload() {
  return {
    version: 1,
    ingredients,
    activeId,
    prefs,
  };
}

function persist() {
  saveQueued = true;
  if (saving) return;
  saving = true;
  (async () => {
    try {
      while (saveQueued) {
        saveQueued = false;
        await asciiwraps.storage.set(STORAGE_KEY, buildPayload());
      }
    } catch (err) {
      console.warn(MOD_TAG, 'save failed:', err && err.message ? err.message : err);
      say('save failed (storage full?)');
    } finally {
      saving = false;
    }
  })();
}

// ---- shadow-DOM UI panel & guide layer ----
const root = asciiwraps.ui.panel();
const host = root.host;
const ac = new AbortController();

root.innerHTML = `
<style>
  * { box-sizing: border-box; }
  .markers {
    position: fixed;
    inset: 0;
    pointer-events: none;
    user-select: none;
    z-index: 2147482900;
  }
  .mk-bar {
    position: fixed;
    width: 2px;
    transform: translate(-50%, -50%);
    pointer-events: none;
    box-shadow: 0 0 0 1px rgba(8, 14, 10, 0.92), 0 0 5px rgba(0, 0, 0, 0.75);
  }
  .mk-bar::before, .mk-bar::after {
    content: '';
    position: absolute;
    left: -2px;
    width: 6px;
    height: 1px;
    background: inherit;
    box-shadow: 0 0 0 1px rgba(8, 14, 10, 0.85);
  }
  .mk-bar::before { top: 0; }
  .mk-bar::after { bottom: 0; }
  .mk-lbl {
    position: fixed;
    transform: translateX(-50%);
    pointer-events: none;
    font: 10px/1.2 monospace;
    padding: 1px 4px;
    white-space: nowrap;
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    background: rgba(10, 20, 14, 0.9);
    border: 1px solid currentColor;
    text-shadow: 0 1px 2px #000;
  }

  .pick-layer {
    position: fixed;
    inset: 0;
    display: none;
    cursor: crosshair;
    background: rgba(6, 12, 8, 0.14);
    z-index: 2147483005;
    user-select: none;
  }
  .pick-banner {
    position: fixed;
    top: 14px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(10, 20, 14, 0.96);
    border: 1px solid #9fe0ff;
    color: #e0c070;
    font: 12px monospace;
    padding: 5px 10px;
    pointer-events: none;
    white-space: nowrap;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.65);
  }
  .pick-banner b { color: #9fe0ff; font-weight: normal; }
  .pick-bar-frame {
    position: fixed;
    display: none;
    border: 1px dashed #9fe0ff;
    background: rgba(159, 224, 255, 0.06);
    pointer-events: none;
  }
  .pick-ghost {
    position: fixed;
    display: none;
    width: 2px;
    transform: translate(-50%, -50%);
    pointer-events: none;
    box-shadow: 0 0 0 1px rgba(8, 14, 10, 0.95);
  }
  .pick-readout {
    position: fixed;
    display: none;
    transform: translate(-50%, -100%);
    background: rgba(10, 20, 14, 0.95);
    border: 1px solid #e0c070;
    color: #9fe0ff;
    font: 10px monospace;
    padding: 1px 5px;
    pointer-events: none;
    white-space: nowrap;
  }

  .box, .dlg {
    background: rgba(10, 20, 14, 0.95);
    border: 1px solid #e0c070;
    color: #e0c070;
    font: 12px monospace;
  }
  .box {
    position: fixed;
    left: 20px;
    top: 120px;
    width: 280px;
    z-index: 2147482950;
  }
  .box.min { width: 210px; }
  .box.min > :not(.bar) { display: none !important; }
  .box.min .bar { border-bottom: 0; }

  .bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-bottom: 1px solid #e0c070;
    cursor: move;
    user-select: none;
    font-size: 13px;
  }
  .title {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .minbtn {
    cursor: pointer;
    opacity: 0.7;
    padding: 0 5px;
    font-size: 14px;
    line-height: 14px;
  }
  .minbtn:hover { opacity: 1; }

  .addrow {
    display: flex;
    gap: 6px;
    padding: 6px 8px;
  }
  div.field { display: block; min-width: 0; }
  .addrow div.field { flex: 1; height: 26px; }

  button {
    background: rgba(0, 0, 0, 0.4);
    color: #e0c070;
    border: 1px solid #e0c070;
    font: 12px monospace;
    padding: 3px 8px;
    cursor: pointer;
    white-space: nowrap;
  }
  button:hover:not(:disabled) { background: rgba(224, 192, 112, 0.16); }
  button:disabled { opacity: 0.4; cursor: default; }

  .hintbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding: 0 8px 5px;
    font-size: 10px;
    opacity: 0.65;
  }

  .list {
    max-height: 54vh;
    overflow: auto;
    border-top: 1px solid rgba(224, 192, 112, 0.3);
  }
  .empty {
    padding: 10px 8px;
    opacity: 0.6;
    font-size: 11px;
    line-height: 1.4;
  }

  .ing { border-bottom: 1px solid rgba(224, 192, 112, 0.22); }
  .ing-head {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 5px 8px;
    cursor: pointer;
    user-select: none;
  }
  .ing-head:hover { background: rgba(224, 192, 112, 0.08); }
  .ing.active > .ing-head { background: rgba(159, 224, 255, 0.14); }
  .ing-dot {
    flex: none;
    width: 14px;
    text-align: center;
    font-size: 12px;
    color: #e0c070;
    opacity: 0.55;
  }
  .ing.active .ing-dot { color: #9fe0ff; opacity: 1; }
  .ing-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ing.active .ing-name { color: #9fe0ff; }
  .ing-cnt {
    flex: none;
    font-size: 10px;
    opacity: 0.65;
  }
  .ing-car {
    flex: none;
    width: 12px;
    text-align: center;
    opacity: 0.7;
  }

  .ing-body {
    padding: 4px 8px 6px 14px;
    background: rgba(0, 0, 0, 0.25);
    border-top: 1px solid rgba(224, 192, 112, 0.15);
  }
  .ing-acts {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 5px;
  }
  .ing-acts .btn-sm {
    font-size: 11px;
    padding: 2px 6px;
  }
  .ing-links {
    display: flex;
    gap: 8px;
    font-size: 10px;
    opacity: 0.75;
  }

  .zrow {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 3px 2px;
    border-top: 1px solid rgba(224, 192, 112, 0.12);
    font-size: 11px;
  }
  .zrow.off { opacity: 0.45; }
  .zrow .zeye {
    flex: none;
    width: 18px;
    height: 18px;
    padding: 0;
    font-size: 11px;
    line-height: 16px;
    text-align: center;
  }
  .zswatch {
    flex: none;
    width: 4px;
    height: 14px;
    border: 1px solid rgba(0, 0, 0, 0.7);
  }
  .zname {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .zname:hover { text-decoration: underline; }
  .zpos {
    flex: none;
    font-size: 10px;
    opacity: 0.65;
  }

  .lk {
    cursor: pointer;
    text-decoration: underline;
    font-weight: normal;
  }
  .lk:hover { color: #9fe0ff; }

  .imp {
    display: none;
    padding: 6px 8px;
    border-top: 1px solid rgba(224, 192, 112, 0.3);
  }
  .sub { font-size: 10px; opacity: 0.65; }
  .foot {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 3px 8px;
    padding: 4px 8px 5px;
    font-size: 10px;
    border-top: 1px solid rgba(224, 192, 112, 0.25);
    opacity: 0.75;
  }
  .foot-links { display: flex; gap: 6px; }

  .dlg {
    position: fixed;
    display: none;
    width: 286px;
    padding: 10px;
    z-index: 2147482980;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.7);
  }
  .dlg-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 4px;
  }
  .dlg .lbl { font-size: 10px; opacity: 0.65; margin: 6px 0 3px; }
  .dlg .field.zn-slot { width: 100%; height: 28px; }
  .dlg .pick {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .dlg .pick button.sw {
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
  }
  .dlg .pick button.sw.on {
    outline: 2px solid #fff;
    outline-offset: 1px;
  }
  .nudge-row {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  .nudge-row button {
    flex: 1;
    padding: 3px 4px;
    font-size: 11px;
  }
  .coord-row {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-top: 5px;
  }
  .coord-row .field.zx-slot { flex: 1; height: 24px; }
  .coord-row button { font-size: 11px; padding: 3px 7px; }
  .dlg-acts {
    display: flex;
    gap: 6px;
    margin-top: 9px;
  }
  .dlg-acts button { flex: 1; padding: 4px 6px; font-size: 11px; }
</style>

<div class="markers" aria-hidden="true"></div>

<div class="pick-layer">
  <div class="pick-banner"></div>
  <div class="pick-bar-frame"></div>
  <div class="pick-ghost"></div>
  <div class="pick-readout"></div>
</div>

<div class="box">
  <div class="bar">
    <span class="title">Alchemy notebook (0)</span>
    <span class="minbtn"></span>
  </div>
  <div class="addrow">
    <div class="field ing-slot"></div>
    <button class="addbtn" type="button">Add</button>
  </div>
  <div class="hintbar">
    <span class="hint-txt">Click an ingredient to show guides</span>
    <b class="lk clear-act" style="display:none" title="Hide active ingredient guides">clear</b>
  </div>
  <div class="list"></div>
  <div class="imp">
    <div class="sub impnote" style="margin-bottom:5px"></div>
    <div style="display:flex;gap:6px">
      <div class="field ib-slot" style="flex:1;height:26px"></div>
      <button class="ig" type="button">Import</button>
      <button class="ic" type="button">Close</button>
    </div>
  </div>
  <div class="foot">
    <span class="status">ready</span>
    <span class="foot-links">
      <b class="lk lblmode" title="Cycle on-screen zone label position">labels: above</b>
      <span>&middot;</span>
      <b class="lk ex" title="Copy notebook JSON backup">export</b>
      <span>&middot;</span>
      <b class="lk im" title="Import notebook JSON backup">import</b>
    </span>
  </div>
</div>

<div class="dlg">
  <div class="dlg-head">
    <span class="dlg-title">Edit zone</span>
    <span class="sub dlg-meta"></span>
  </div>
  <div class="lbl">Zone name</div>
  <div class="field zn-slot"></div>
  <div class="lbl">Color</div>
  <div class="pick cp"></div>
  <div class="lbl">Fine-tune position (px)</div>
  <div class="nudge-row">
    <button type="button" data-dx="-5">&laquo; -5</button>
    <button type="button" data-dx="-1">&lsaquo; -1</button>
    <button type="button" data-dx="1">+1 &rsaquo;</button>
    <button type="button" data-dx="5">+5 &raquo;</button>
  </div>
  <div class="coord-row">
    <span class="sub">X%:</span>
    <div class="field zx-slot"></div>
    <button type="button" class="zapply">Set</button>
    <button type="button" class="zrepick" title="Click on the grind bar to reposition">Repick</button>
  </div>
  <div class="dlg-acts">
    <button type="button" class="dsave">Save</button>
    <button type="button" class="drem">Remove</button>
    <button type="button" class="dclose">Close</button>
  </div>
</div>
`;

const $ = sel => root.querySelector(sel);
const markersEl = $('.markers');
const pickLayer = $('.pick-layer');
const pickBanner = $('.pick-banner');
const pickBarFrame = $('.pick-bar-frame');
const pickGhost = $('.pick-ghost');
const pickReadout = $('.pick-readout');
const box = $('.box');
const bar = $('.bar');
const titleEl = $('.title');
const minBtn = $('.minbtn');
const addBtn = $('.addbtn');
const clearActEl = $('.clear-act');
const listEl = $('.list');
const statusEl = $('.status');
const lblModeEl = $('.lblmode');
const impEl = $('.imp');
const dlgEl = $('.dlg');
const dlgMeta = $('.dlg-meta');
const cpEl = $('.cp');

// ---- overlay <input> fields (placed on documentElement so game hotkeys ignore typing) ----
const overlays = [];
(() => {
  const st = document.createElement('style');
  st.textContent =
    'input[data-alch-nb-input]::placeholder{color:#e0c070;opacity:.5}' +
    'input[data-alch-nb-input]::selection{background:rgba(224,192,112,.35)}';
  (document.head || document.documentElement).appendChild(st);
})();

function makeInput(slot, placeholder, fontSize, pad, maxLen) {
  const input = document.createElement('input');
  input.type = 'text';
  input.setAttribute('data-alch-nb-input', '1');
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.placeholder = placeholder;
  if (maxLen) input.maxLength = maxLen;
  input.style.cssText =
    'position:fixed;display:none;box-sizing:border-box;margin:0;outline:none;' +
    'background:rgba(0,0,0,.6);color:#e0c070;border:1px solid #e0c070;border-radius:0;' +
    'font:' + fontSize + 'px monospace;padding:' + pad + ';z-index:2147483001;';
  document.documentElement.appendChild(input);
  for (const t of ['keydown', 'keyup', 'keypress']) {
    input.addEventListener(t, e => e.stopPropagation());
  }
  overlays.push({ slot, input });
  return input;
}

const ingInput = makeInput($('.ing-slot'), 'Ingredient name', 12, '4px 6px', NAME_MAX);
const zNameInput = makeInput($('.zn-slot'), 'Zone name (optional)', 12, '4px 6px', ZONE_NAME_MAX);
const zXInput = makeInput($('.zx-slot'), '0.0 - 100.0', 11, '2px 5px', 8);
const impInput = makeInput($('.ib-slot'), 'paste backup JSON here', 12, '4px 6px', 200000);

let followUntil = 0;
const followInputs = () => { followUntil = performance.now() + 500; };
for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click', 'wheel', 'keydown']) {
  host.addEventListener(t, followInputs, { capture: true, passive: true });
}
window.addEventListener('resize', followInputs, { signal: ac.signal });

function syncInputs() {
  const hideAll = !!pickState;
  const dlgRect = dlgTarget ? dlgEl.getBoundingClientRect() : null;
  for (const o of overlays) {
    const r = o.slot.getBoundingClientRect();
    const st = o.input.style;
    const covered = dlgRect && !dlgEl.contains(o.slot) &&
      r.left < dlgRect.right && r.right > dlgRect.left &&
      r.top < dlgRect.bottom && r.bottom > dlgRect.top;
    if (!hideAll && r.width > 0 && r.height > 0 && !covered) {
      st.display = 'block';
      st.left = r.left + 'px';
      st.top = r.top + 'px';
      st.width = r.width + 'px';
      st.height = r.height + 'px';
    } else if (st.display !== 'none') {
      st.display = 'none';
    }
  }
}

// Keep clicks/keys on panel and dialog from leaking into the game
for (const el of [box, dlgEl]) {
  for (const t of ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu', 'wheel', 'keydown', 'keyup', 'keypress']) {
    el.addEventListener(t, e => e.stopPropagation());
  }
}

// ---- status line ----
let statusTimer = null;
function defaultStatus() {
  const active = ingredients.find(i => i.id === activeId);
  if (!active) return 'Alt+A toggles panel';
  const onCount = active.zones.filter(z => z.enabled).length;
  return active.name + ': ' + onCount + '/' + active.zones.length + ' shown';
}
function refreshStatus() {
  if (!statusTimer) statusEl.textContent = defaultStatus();
}
function say(msg) {
  followInputs();
  statusEl.textContent = msg;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { statusTimer = null; refreshStatus(); }, 3200);
}

// ---- minimize / drag / keepOnScreen ----
function setMin(v, silent) {
  prefs.min = !!v;
  box.classList.toggle('min', prefs.min);
  minBtn.textContent = prefs.min ? '+' : '\u2013';
  minBtn.title = prefs.min ? 'Expand panel (Alt+A)' : 'Collapse panel (Alt+A)';
  if (prefs.min) {
    closeDialog();
    hideImpBox();
  }
  followInputs();
  syncInputs();
  if (!silent) persist();
}

function applyPanelPos() {
  if (prefs.pos && typeof prefs.pos.left === 'string' && typeof prefs.pos.top === 'string') {
    box.style.left = prefs.pos.left;
    box.style.top = prefs.pos.top;
    box.style.right = 'auto';
  }
}

function keepOnScreen() {
  const r = box.getBoundingClientRect();
  if (!(r.width > 0)) return;
  const off = r.right < 60 || r.left > innerWidth - 60 || r.bottom < 30 || r.top > innerHeight - 30 || r.top < 0;
  if (!off) return;
  box.style.left = '20px';
  box.style.top = '120px';
  box.style.right = 'auto';
  prefs.pos = { left: box.style.left, top: box.style.top };
  followInputs();
  persist();
}

let drag = null;
const endDrag = () => {
  if (!drag) return;
  drag = null;
  prefs.pos = { left: box.style.left, top: box.style.top };
  persist();
};
bar.addEventListener('mousedown', e => {
  if (e.button !== 0 || e.target === minBtn) return;
  drag = { x: e.clientX - box.offsetLeft, y: e.clientY - box.offsetTop };
  e.preventDefault();
});
window.addEventListener('mousemove', e => {
  if (!drag) return;
  if (!(e.buttons & 1)) { endDrag(); return; }
  box.style.left = clamp(e.clientX - drag.x, -box.offsetWidth + 60, innerWidth - 60) + 'px';
  box.style.top = clamp(e.clientY - drag.y, 0, innerHeight - 30) + 'px';
  box.style.right = 'auto';
  followInputs();
  syncInputs();
}, { capture: true, signal: ac.signal });
window.addEventListener('mouseup', endDrag, { capture: true, signal: ac.signal });
window.addEventListener('blur', endDrag, { signal: ac.signal });

minBtn.addEventListener('click', () => setMin(!prefs.min));
titleEl.addEventListener('dblclick', () => setMin(!prefs.min));

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (pickState) {
      e.preventDefault();
      e.stopPropagation();
      cancelPick();
      return;
    }
    if (dlgTarget) {
      e.preventDefault();
      e.stopPropagation();
      closeDialog();
      return;
    }
  }
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyA') {
    e.preventDefault();
    setMin(!prefs.min);
  }
}, { capture: true, signal: ac.signal });

// ---- label mode toggle ----
function refreshLabelModeUI() {
  lblModeEl.textContent = 'labels: ' + prefs.labelMode;
}
lblModeEl.addEventListener('click', () => {
  const idx = LABEL_MODES.indexOf(prefs.labelMode);
  prefs.labelMode = LABEL_MODES[(idx + 1) % LABEL_MODES.length];
  refreshLabelModeUI();
  lastMarkerSig = '';
  syncMarkers(true);
  persist();
});

// ---- notebook rendering ----
function getIngredient(id) {
  return ingredients.find(i => i.id === id) || null;
}

function getZone(ingId, zoneId) {
  const ing = getIngredient(ingId);
  return ing ? ing.zones.find(z => z.id === zoneId) || null : null;
}

function renderList() {
  followInputs();
  listEl.textContent = '';

  const sorted = ingredients.slice().sort((a, b) => a.name.localeCompare(b.name));
  titleEl.textContent = 'Alchemy notebook (' + ingredients.length + ')';
  addBtn.textContent = editIngId ? 'Rename' : 'Add';
  clearActEl.style.display = activeId ? '' : 'none';

  if (!sorted.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No ingredients yet. Type a name above (or leave blank on the Grind screen to use the current herb) and press Add.';
    listEl.appendChild(empty);
    refreshStatus();
    return;
  }

  for (const ing of sorted) {
    const isAct = ing.id === activeId;
    const isExp = ing.id === expandedId;

    const card = document.createElement('div');
    card.className = 'ing' + (isAct ? ' active' : '');

    const head = document.createElement('div');
    head.className = 'ing-head';
    head.title = isAct ? 'Click to hide guides' : 'Click to activate guides';

    const dot = document.createElement('span');
    dot.className = 'ing-dot';
    dot.textContent = isAct ? '\u25CF' : '\u25CB';

    const nameEl = document.createElement('span');
    nameEl.className = 'ing-name';
    nameEl.textContent = ing.name;

    const cntEl = document.createElement('span');
    cntEl.className = 'ing-cnt';
    cntEl.textContent = '(' + ing.zones.length + '/' + MAX_ZONES + ')';

    const carEl = document.createElement('span');
    carEl.className = 'ing-car';
    carEl.textContent = isExp ? '\u25BE' : '\u25B8';
    carEl.title = isExp ? 'Collapse zones' : 'Expand zones';
    carEl.addEventListener('click', e => {
      e.stopPropagation();
      expandedId = isExp ? null : ing.id;
      renderList();
    });

    head.append(dot, nameEl, cntEl, carEl);
    head.addEventListener('click', () => {
      if (activeId === ing.id) {
        activeId = null;
      } else {
        activeId = ing.id;
        expandedId = ing.id;
      }
      lastMarkerSig = '';
      renderList();
      syncMarkers(true);
      persist();
    });
    card.appendChild(head);

    if (isExp) {
      const body = document.createElement('div');
      body.className = 'ing-body';

      const acts = document.createElement('div');
      acts.className = 'ing-acts';

      const pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.className = 'btn-sm';
      pickBtn.textContent = ing.zones.length >= MAX_ZONES ? 'Max 5 zones' : '+ Pick zone';
      pickBtn.disabled = ing.zones.length >= MAX_ZONES;
      pickBtn.addEventListener('click', () => startPick(ing.id, null));

      const links = document.createElement('div');
      links.className = 'ing-links';

      const renLk = document.createElement('b');
      renLk.className = 'lk';
      renLk.textContent = 'rename';
      renLk.addEventListener('click', () => {
        editIngId = ing.id;
        ingInput.value = ing.name;
        renderList();
        syncInputs();
        setTimeout(() => { ingInput.focus(); ingInput.select(); }, 0);
      });

      const delLk = document.createElement('b');
      delLk.className = 'lk';
      delLk.textContent = confirmDelIng === ing.id ? 'sure?' : 'delete';
      delLk.addEventListener('click', () => {
        if (confirmDelIng !== ing.id) {
          confirmDelIng = ing.id;
          clearTimeout(confirmDelTimer);
          confirmDelTimer = setTimeout(() => { confirmDelIng = null; renderList(); }, 3000);
          renderList();
          return;
        }
        confirmDelIng = null;
        if (dlgTarget && dlgTarget.ingId === ing.id) closeDialog();
        if (editIngId === ing.id) { editIngId = null; ingInput.value = ''; }
        if (activeId === ing.id) activeId = null;
        if (expandedId === ing.id) expandedId = null;
        ingredients = ingredients.filter(x => x.id !== ing.id);
        lastMarkerSig = '';
        renderList();
        syncMarkers(true);
        persist();
        say('deleted "' + ing.name + '"');
      });

      links.append(renLk, delLk);
      acts.append(pickBtn, links);
      body.appendChild(acts);

      if (!ing.zones.length) {
        const zEmpty = document.createElement('div');
        zEmpty.className = 'sub';
        zEmpty.textContent = 'No zones yet. Press "+ Pick zone" and click on the grind bar.';
        body.appendChild(zEmpty);
      } else {
        ing.zones.forEach((z, idx) => {
          const zrow = document.createElement('div');
          zrow.className = 'zrow' + (z.enabled ? '' : ' off');

          const eye = document.createElement('button');
          eye.type = 'button';
          eye.className = 'zeye';
          eye.textContent = z.enabled ? '\u25CF' : '\u25CB';
          eye.title = z.enabled ? 'Hide this zone' : 'Show this zone';
          eye.addEventListener('click', () => {
            z.enabled = !z.enabled;
            lastMarkerSig = '';
            renderList();
            syncMarkers(true);
            persist();
          });

          const sw = document.createElement('span');
          sw.className = 'zswatch';
          sw.style.background = z.color;

          const zn = document.createElement('span');
          zn.className = 'zname';
          zn.textContent = z.name || ('Zone ' + (idx + 1));
          zn.title = 'Click to edit zone';
          zn.addEventListener('click', e => openDialog(ing.id, z.id, e.clientX, e.clientY));

          const zp = document.createElement('span');
          zp.className = 'zpos';
          zp.textContent = (z.anchor === 'bar' ? '' : 'scr ') + pctText(z.x);
          zp.title = z.anchor === 'bar' ? 'Anchored to grind bar' : 'Anchored to screen (repick on grind bar to lock)';

          const ed = document.createElement('b');
          ed.className = 'lk';
          ed.style.fontSize = '10px';
          ed.textContent = 'edit';
          ed.addEventListener('click', e => openDialog(ing.id, z.id, e.clientX, e.clientY));

          zrow.append(eye, sw, zn, zp, ed);
          body.appendChild(zrow);
        });
      }

      card.appendChild(body);
    }

    listEl.appendChild(card);
  }

  refreshStatus();
  syncInputs();
}

// ---- add / rename ingredient ----
function submitIngredient() {
  let name = cleanText(ingInput.value, NAME_MAX);
  if (!name && !editIngId) {
    name = readCurrentMortarIngredient();
  }
  if (!name) {
    say('enter an ingredient name first');
    return;
  }

  if (editIngId) {
    const ing = getIngredient(editIngId);
    if (ing) {
      ing.name = name;
      say('renamed to "' + name + '"');
    }
    editIngId = null;
  } else {
    const existing = ingredients.find(i => i.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      activeId = existing.id;
      expandedId = existing.id;
      ingInput.value = '';
      ingInput.blur();
      lastMarkerSig = '';
      renderList();
      syncMarkers(true);
      persist();
      say('selected existing "' + existing.name + '"');
      return;
    }
    const ing = { id: newId(), name, zones: [] };
    ingredients.push(ing);
    activeId = ing.id;
    expandedId = ing.id;
    say('added "' + name + '"');
  }

  ingInput.value = '';
  ingInput.blur();
  lastMarkerSig = '';
  renderList();
  syncMarkers(true);
  persist();
}

addBtn.addEventListener('click', submitIngredient);
ingInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') submitIngredient();
  else if (e.key === 'Escape') {
    editIngId = null;
    ingInput.value = '';
    ingInput.blur();
    renderList();
  }
});

clearActEl.addEventListener('click', () => {
  activeId = null;
  lastMarkerSig = '';
  renderList();
  syncMarkers(true);
  persist();
});

// ---- click-to-pick mode ----
function startPick(ingId, zoneId) {
  const ing = getIngredient(ingId);
  if (!ing) return;
  if (!zoneId && ing.zones.length >= MAX_ZONES) {
    say('max ' + MAX_ZONES + ' zones per ingredient');
    return;
  }
  closeDialog();
  hideImpBox();
  activeId = ing.id;
  expandedId = ing.id;
  pickState = { ingId: ing.id, zoneId: zoneId || null };

  pickBanner.textContent = '';
  const verb = zoneId ? 'Repick zone for ' : 'Pick zone ' + (ing.zones.length + 1) + '/' + MAX_ZONES + ' for ';
  const b = document.createElement('b');
  b.textContent = ing.name;
  pickBanner.append(verb, b, ' \u2014 Click to place \u00B7 Right-click to cancel');

  const barInfo = findGrindBar();
  if (barInfo) {
    const r = barInfo.rect;
    pickBarFrame.style.display = 'block';
    pickBarFrame.style.left = (r.left - 2) + 'px';
    pickBarFrame.style.top = (r.top - 2) + 'px';
    pickBarFrame.style.width = (r.width + 4) + 'px';
    pickBarFrame.style.height = (r.height + 4) + 'px';
  } else {
    pickBarFrame.style.display = 'none';
  }

  pickGhost.style.display = 'none';
  pickReadout.style.display = 'none';
  host.style.zIndex = '2147483005';
  pickLayer.style.display = 'block';
  syncInputs();
  renderList();
  syncMarkers(true);
}

function cancelPick() {
  if (!pickState) return;
  pickState = null;
  host.style.zIndex = '2147483000';
  pickLayer.style.display = 'none';
  pickGhost.style.display = 'none';
  pickReadout.style.display = 'none';
  pickBarFrame.style.display = 'none';
  followInputs();
  syncInputs();
  say('pick cancelled');
}

function pickCoordsFromClient(clientX, clientY) {
  const barInfo = findGrindBar();
  if (barInfo) {
    const r = barInfo.rect;
    const nearBar = clientX >= r.left - 24 && clientX <= r.right + 24 &&
      clientY >= r.top - 80 && clientY <= r.bottom + 80;
    if (nearBar) {
      const rx = round4(clamp((clientX - r.left) / r.width, 0, 1));
      const inBarY = clientY >= r.top - 10 && clientY <= r.bottom + 10;
      const ry = inBarY ? 0.5 : round4(clamp((clientY - r.top) / r.height, -2, 3));
      return {
        anchor: 'bar',
        x: rx,
        y: ry,
        screenX: r.left + rx * r.width,
        screenY: r.top + ry * r.height,
        barHeight: Math.max(18, Math.round(r.height + 6)),
      };
    }
  }
  const vx = round4(clamp(clientX / Math.max(1, innerWidth), 0, 1));
  const vy = round4(clamp(clientY / Math.max(1, innerHeight), 0, 1));
  return {
    anchor: 'screen',
    x: vx,
    y: vy,
    screenX: clientX,
    screenY: clientY,
    barHeight: 26,
  };
}

pickLayer.addEventListener('mousemove', e => {
  if (!pickState) return;
  const ing = getIngredient(pickState.ingId);
  const existing = pickState.zoneId ? getZone(pickState.ingId, pickState.zoneId) : null;
  const color = existing ? existing.color : COLORS[(ing ? ing.zones.length : 0) % COLORS.length];
  const pt = pickCoordsFromClient(e.clientX, e.clientY);

  pickGhost.style.display = 'block';
  pickGhost.style.left = pt.screenX + 'px';
  pickGhost.style.top = pt.screenY + 'px';
  pickGhost.style.height = pt.barHeight + 'px';
  pickGhost.style.background = color;

  pickReadout.style.display = 'block';
  pickReadout.style.left = pt.screenX + 'px';
  pickReadout.style.top = (pt.screenY - pt.barHeight / 2 - 6) + 'px';
  pickReadout.textContent = (pt.anchor === 'bar' ? 'Bar ' : 'Screen ') + pctText(pt.x);
});

pickLayer.addEventListener('contextmenu', e => {
  e.preventDefault();
  e.stopPropagation();
  cancelPick();
});

pickLayer.addEventListener('mousedown', e => {
  e.preventDefault();
  e.stopPropagation();
  if (!pickState) return;
  if (e.button === 2) { cancelPick(); return; }
  if (e.button !== 0) return;

  const { ingId, zoneId } = pickState;
  const ing = getIngredient(ingId);
  const pt = pickCoordsFromClient(e.clientX, e.clientY);

  pickState = null;
  host.style.zIndex = '2147483000';
  pickLayer.style.display = 'none';
  pickGhost.style.display = 'none';
  pickReadout.style.display = 'none';
  pickBarFrame.style.display = 'none';

  if (!ing) { syncInputs(); return; }

  let targetZone = null;
  if (zoneId) {
    targetZone = getZone(ingId, zoneId);
    if (targetZone) {
      targetZone.anchor = pt.anchor;
      targetZone.x = pt.x;
      targetZone.y = pt.y;
      targetZone.enabled = true;
    }
  } else if (ing.zones.length < MAX_ZONES) {
    const idx = ing.zones.length;
    targetZone = {
      id: newId(),
      name: 'Zone ' + (idx + 1),
      anchor: pt.anchor,
      x: pt.x,
      y: pt.y,
      color: COLORS[idx % COLORS.length],
      enabled: true,
    };
    ing.zones.push(targetZone);
  }

  lastMarkerSig = '';
  renderList();
  syncMarkers(true);
  persist();

  if (targetZone) {
    say(pt.anchor === 'bar'
      ? 'placed at ' + pctText(targetZone.x) + ' on grind bar'
      : 'placed on screen (open Grind to lock to bar)');
    openDialog(ing.id, targetZone.id, e.clientX, e.clientY);
  }
});

// ---- zone editor dialog ----
for (const c of COLORS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'sw';
  b.style.background = c;
  b.dataset.c = c;
  b.title = c;
  cpEl.appendChild(b);
}

cpEl.addEventListener('click', e => {
  const b = e.target.closest('button.sw');
  if (!b || !dlgTarget) return;
  const z = getZone(dlgTarget.ingId, dlgTarget.zoneId);
  if (!z) return;
  z.color = b.dataset.c;
  refreshDialogUI();
  lastMarkerSig = '';
  renderList();
  syncMarkers(true);
  persist();
});

dlgEl.querySelectorAll('.nudge-row button').forEach(btn => {
  btn.addEventListener('click', () => {
    if (!dlgTarget) return;
    const z = getZone(dlgTarget.ingId, dlgTarget.zoneId);
    if (!z) return;
    const dxPx = Number(btn.dataset.dx) || 0;
    const barInfo = z.anchor === 'bar' ? findGrindBar() : null;
    const refW = barInfo ? barInfo.rect.width : (z.anchor === 'bar' ? 500 : Math.max(1, innerWidth));
    z.x = round4(clamp(z.x + dxPx / refW, 0, 1));
    refreshDialogUI();
    lastMarkerSig = '';
    renderList();
    syncMarkers(true);
    persist();
  });
});

function applyManualX() {
  if (!dlgTarget) return;
  const z = getZone(dlgTarget.ingId, dlgTarget.zoneId);
  if (!z) return;
  const raw = parseFloat(String(zXInput.value).replace('%', '').trim());
  if (!Number.isFinite(raw)) {
    say('enter a number between 0 and 100');
    return;
  }
  z.x = round4(clamp(raw / 100, 0, 1));
  refreshDialogUI();
  lastMarkerSig = '';
  renderList();
  syncMarkers(true);
  persist();
}

$('.zapply').addEventListener('click', applyManualX);
zXInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') applyManualX();
  else if (e.key === 'Escape') closeDialog();
});

$('.zrepick').addEventListener('click', () => {
  if (!dlgTarget) return;
  startPick(dlgTarget.ingId, dlgTarget.zoneId);
});

function refreshDialogUI() {
  if (!dlgTarget) return;
  const z = getZone(dlgTarget.ingId, dlgTarget.zoneId);
  if (!z) { closeDialog(); return; }
  dlgMeta.textContent = (z.anchor === 'bar' ? 'bar ' : 'screen ') + pctText(z.x);
  zXInput.value = (z.x * 100).toFixed(1);
  cpEl.querySelectorAll('button.sw').forEach(b => {
    b.classList.toggle('on', b.dataset.c === z.color);
  });
}

function openDialog(ingId, zoneId, cx, cy) {
  const ing = getIngredient(ingId);
  const z = getZone(ingId, zoneId);
  if (!ing || !z) return;
  dlgTarget = { ingId, zoneId };
  zNameInput.value = z.name;
  refreshDialogUI();
  dlgEl.style.display = 'block';

  // Position dialog so it avoids covering the grind bar when open
  const barInfo = findGrindBar();
  let left = clamp((cx || 320) + 12, 8, Math.max(8, innerWidth - 296));
  let top = clamp((cy || 160) + 12, 8, Math.max(8, innerHeight - 280));
  if (barInfo) {
    const r = barInfo.rect;
    const overlapsBar = left < r.right + 8 && (left + 286) > r.left - 8 &&
      top < r.bottom + 24 && (top + 260) > r.top - 24;
    if (overlapsBar) {
      top = clamp(r.bottom + 28, 8, Math.max(8, innerHeight - 280));
    }
  }
  dlgEl.style.left = left + 'px';
  dlgEl.style.top = top + 'px';

  followInputs();
  syncInputs();
  setTimeout(() => { zNameInput.focus(); zNameInput.select(); }, 0);
}

function saveDialog() {
  if (!dlgTarget) return;
  const z = getZone(dlgTarget.ingId, dlgTarget.zoneId);
  if (z) {
    z.name = cleanText(zNameInput.value, ZONE_NAME_MAX);
    const parsedX = parseFloat(String(zXInput.value).replace('%', '').trim());
    if (Number.isFinite(parsedX)) {
      z.x = round4(clamp(parsedX / 100, 0, 1));
    }
    lastMarkerSig = '';
    renderList();
    syncMarkers(true);
    persist();
  }
  closeDialog();
}

function closeDialog() {
  if (!dlgTarget) return;
  dlgTarget = null;
  dlgEl.style.display = 'none';
  zNameInput.blur();
  zXInput.blur();
  followInputs();
  syncInputs();
}

$('.dsave').addEventListener('click', saveDialog);
$('.dclose').addEventListener('click', closeDialog);
$('.drem').addEventListener('click', () => {
  if (!dlgTarget) return;
  const ing = getIngredient(dlgTarget.ingId);
  if (ing) {
    ing.zones = ing.zones.filter(z => z.id !== dlgTarget.zoneId);
    lastMarkerSig = '';
    renderList();
    syncMarkers(true);
    persist();
    say('zone removed');
  }
  closeDialog();
});

zNameInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') saveDialog();
  else if (e.key === 'Escape') closeDialog();
});

window.addEventListener('mousedown', e => {
  if (!dlgTarget) return;
  const path = e.composedPath();
  if (!path.includes(host) && !overlays.some(o => path.includes(o.input))) {
    closeDialog();
  }
}, { capture: true, signal: ac.signal });

// ---- export / import backup ----
function showImpBox(note, text) {
  impEl.style.display = 'block';
  $('.impnote').textContent = note;
  impInput.value = text || '';
  $('.ig').style.display = text ? 'none' : '';
  followInputs();
  syncInputs();
  setTimeout(() => { impInput.focus(); if (text) impInput.select(); }, 0);
}
function hideImpBox() {
  impEl.style.display = 'none';
  impInput.value = '';
  impInput.blur();
  followInputs();
  syncInputs();
}
$('.ic').addEventListener('click', hideImpBox);

function doImport(text) {
  let parsed;
  try { parsed = JSON.parse(String(text || '').trim()); }
  catch { say('invalid backup JSON'); return false; }

  const list = Array.isArray(parsed)
    ? parsed
    : (parsed && Array.isArray(parsed.ingredients) ? parsed.ingredients : null);
  if (!list) { say('no ingredients found in backup'); return false; }

  let added = 0;
  let merged = 0;
  for (const rawIng of list) {
    const clean = sanitizeIngredient(rawIng);
    if (!clean) continue;
    const existing = ingredients.find(i => i.name.toLowerCase() === clean.name.toLowerCase());
    if (!existing) {
      ingredients.push(clean);
      added++;
    } else if (existing.zones.length < MAX_ZONES && clean.zones.length) {
      for (const z of clean.zones) {
        if (existing.zones.length >= MAX_ZONES) break;
        const dup = existing.zones.some(ez => ez.anchor === z.anchor && Math.abs(ez.x - z.x) < 0.002 && ez.name === z.name);
        if (!dup) { existing.zones.push(z); merged++; }
      }
    }
  }
  fixDuplicateIds(ingredients);
  lastMarkerSig = '';
  renderList();
  syncMarkers(true);
  persist();
  say('imported ' + added + ' ingredients' + (merged ? ' (+' + merged + ' zones)' : ''));
  return true;
}

$('.ig').addEventListener('click', () => { if (doImport(impInput.value)) hideImpBox(); });
impInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && $('.ig').style.display !== 'none') $('.ig').click();
  else if (e.key === 'Escape') hideImpBox();
});
impInput.addEventListener('paste', () => {
  setTimeout(() => { if ($('.ig').style.display !== 'none' && impInput.value.trim()) $('.ig').click(); }, 0);
});

$('.ex').addEventListener('click', async () => {
  const text = JSON.stringify({ version: 1, ingredients });
  try {
    await navigator.clipboard.writeText(text);
    say('copied ' + ingredients.length + ' ingredients');
    hideImpBox();
  } catch {
    showImpBox('Press Ctrl+C to copy your ' + ingredients.length + ' ingredients:', text);
  }
});

$('.im').addEventListener('click', async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (t && doImport(t)) return;
  } catch {}
  showImpBox('Click the box and press Ctrl+V to paste backup JSON:', '');
});

// ---- render active ingredient's vertical bar markers ----
function clearMarkers() {
  if ((markersEl.childNodes && markersEl.childNodes.length) || (markersEl.children && markersEl.children.length) || lastMarkerSig !== 'empty') {
    markersEl.textContent = '';
    lastMarkerSig = 'empty';
  }
}

function syncMarkers(force) {
  const ing = activeId ? getIngredient(activeId) : null;
  const menuOpen = isMenuOpen();
  if (!menuOpen && pickState) cancelPick();
  if (!ing || !menuOpen) {
    clearMarkers();
    return;
  }

  const enabledZones = ing.zones.filter(z => z.enabled);
  if (!enabledZones.length) {
    clearMarkers();
    return;
  }

  const barInfo = findGrindBar();
  const barRect = barInfo ? barInfo.rect : null;
  const hasScreenZones = enabledZones.some(z => z.anchor !== 'bar');
  const alchemyOpen = !!barRect || (hasScreenZones && isAlchemyScreenVisible());

  if (!barRect && !alchemyOpen) {
    clearMarkers();
    return;
  }

  const rectSig = barRect
    ? [barRect.left.toFixed(1), barRect.top.toFixed(1), barRect.width.toFixed(1), barRect.height.toFixed(1)].join(',')
    : 'nobar';
  const sig = [
    ing.id,
    prefs.labelMode,
    innerWidth + 'x' + innerHeight,
    rectSig,
    alchemyOpen ? '1' : '0',
    enabledZones.map(z => z.id + ':' + z.anchor + ':' + z.x + ':' + z.y + ':' + z.color + ':' + z.name).join('|'),
  ].join('~');

  if (!force && sig === lastMarkerSig) return;
  lastMarkerSig = sig;
  markersEl.textContent = '';

  const placedLabels = [];

  for (const z of enabledZones) {
    let px, py, height;
    if (z.anchor === 'bar') {
      if (!barRect) continue;
      px = barRect.left + z.x * barRect.width;
      py = barRect.top + z.y * barRect.height;
      height = Math.max(18, Math.round(barRect.height + 6));
    } else {
      if (!alchemyOpen) continue;
      px = z.x * innerWidth;
      py = z.y * innerHeight;
      height = 26;
    }

    const barDiv = document.createElement('div');
    barDiv.className = 'mk-bar';
    barDiv.style.left = px.toFixed(1) + 'px';
    barDiv.style.top = py.toFixed(1) + 'px';
    barDiv.style.height = height + 'px';
    barDiv.style.background = z.color;
    markersEl.appendChild(barDiv);

    if (prefs.labelMode !== 'off' && z.name) {
      placedLabels.push({ px, py, height, color: z.color, name: z.name });
    }
  }

  // Sort labels left-to-right and stagger vertically if two are very close
  placedLabels.sort((a, b) => a.px - b.px);
  const rowRight = [-Infinity, -Infinity];
  for (const item of placedLabels) {
    const halfEst = Math.min(60, Math.max(20, item.name.length * 3.5 + 8));
    let row = 0;
    if (item.px - halfEst < rowRight[0] + 4) row = 1;
    rowRight[row] = Math.max(rowRight[row], item.px + halfEst);

    const lbl = document.createElement('div');
    lbl.className = 'mk-lbl';
    lbl.textContent = item.name;
    lbl.style.color = item.color;
    lbl.style.left = item.px.toFixed(1) + 'px';

    if (prefs.labelMode === 'above') {
      const topY = item.py - item.height / 2 - 19 - row * 17;
      lbl.style.top = Math.max(4, topY).toFixed(1) + 'px';
    } else {
      const topY = item.py + item.height / 2 + 5 + row * 17;
      lbl.style.top = Math.min(innerHeight - 18, topY).toFixed(1) + 'px';
    }
    markersEl.appendChild(lbl);
  }
}

// ---- subscriptions & lightweight animation loop ----
asciiwraps.state.subscribe(s => {
  gameState = s;
  syncMarkers(false);
});

// React immediately when #game-menu hides, body.game-menu-open changes, or menu pages switch
window.addEventListener('browserlands-menu-page', () => syncMarkers(false), { signal: ac.signal });

let observedMenu = null;
let observedBody = false;
const menuObserver = typeof MutationObserver === 'function'
  ? new MutationObserver(() => syncMarkers(false))
  : null;

function ensureMenuObserver() {
  if (!menuObserver) return;
  if (document.body && !observedBody) {
    observedBody = true;
    try { menuObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] }); } catch {}
  }
  const gm = typeof document.getElementById === 'function' ? document.getElementById('game-menu') : null;
  if (gm && gm !== observedMenu) {
    observedMenu = gm;
    try { menuObserver.observe(gm, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] }); } catch {}
  }
}
ensureMenuObserver();

function frame() {
  try {
    if (performance.now() < followUntil) syncInputs();
    if (activeId || lastMarkerSig !== 'empty' || (markersEl.children && markersEl.children.length)) {
      syncMarkers(false);
    }
  } catch {}
  requestAnimationFrame(frame);
}

setInterval(() => {
  try {
    ensureMenuObserver();
    keepOnScreen();
    syncInputs();
    syncMarkers(false);
  } catch {}
}, 800);

// ---- boot: load saved data from asciiwraps.storage ----
setMin(prefs.min, true);
refreshLabelModeUI();
renderList();

asciiwraps.storage.get(STORAGE_KEY).then(saved => {
  if (saved && typeof saved === 'object') {
    if (Array.isArray(saved.ingredients)) {
      ingredients = saved.ingredients.map(sanitizeIngredient).filter(Boolean);
      fixDuplicateIds(ingredients);
    }
    if (typeof saved.activeId === 'string' && ingredients.some(i => i.id === saved.activeId)) {
      activeId = saved.activeId;
      expandedId = activeId;
    }
    if (saved.prefs && typeof saved.prefs === 'object') {
      prefs.min = !!saved.prefs.min;
      if (saved.prefs.pos && typeof saved.prefs.pos.left === 'string' && typeof saved.prefs.pos.top === 'string') {
        prefs.pos = { left: saved.prefs.pos.left, top: saved.prefs.pos.top };
      }
      if (LABEL_MODES.includes(saved.prefs.labelMode)) {
        prefs.labelMode = saved.prefs.labelMode;
      }
    }
  }
  applyPanelPos();
  keepOnScreen();
  setMin(prefs.min, true);
  refreshLabelModeUI();
  lastMarkerSig = '';
  renderList();
  syncMarkers(true);
}).catch(err => {
  console.warn(MOD_TAG, 'load failed:', err && err.message ? err.message : err);
  say('could not load saved data');
});

requestAnimationFrame(frame);
console.log(MOD_TAG, 'loaded');
