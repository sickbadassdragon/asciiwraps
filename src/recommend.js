'use strict';
/* Recommended settings: the game's own video settings, chosen for this PC.

   recommend(input) is a pure function (no Electron, tested in plain node by
   scripts/recommend-tests.js). It takes
     { cores, memBytes, gpu: { integrated, vendorId, deviceString }, display: { width, height, scaleFactor } }
   where gpu.integrated is true, false or null (unknown), and the display
   size is in DIPs (Electron's display.size; physical() turns it back into
   pixels), and returns
     { values: { key: value }, reasons: { key: text }, summary, preset, hardware }.

   The rules (docs/app/game-changes.md, Recommended settings):
   - Preset: Low with an integrated GPU and (4 cores or fewer, or under 8 GB
     of memory); High only with a discrete GPU, 8 cores or more and 16 GB or
     more; Medium otherwise. A GPU of unknown type counts as discrete.
   - Glyph density is always 1 (Standard). The game's High preset raises it
     to 1.5, which multiplies the cells the engine draws on the CPU, so High
     is written the way the game itself writes "High with density changed by
     hand": quality=custom, qualityBase=high, qualityCustom={"density":"1"}.
   - Resolution Half when the screen is taller than 1600 physical pixels or
     the GPU is integrated, unless the cell is already the smallest (6 px,
     about ceil(physical height / 124)), where Half changes nothing.

   The keys and value formats are the game's own (browserlands/scene-effects.js
   QUALITY, render-resolution.js, game-menu.js), read from the live client on
   9 Dec 2026; nothing else is written.

   The game's second world style, Etched (since Dec 2026), keeps its own
   copy of the preset, water, light and density in one more key
   (browserlands.etched), made from the ones above the first time the style
   is worn. From then on the keys above change nothing in Etched, so
   withEtched(rec, before) adds that key to the recommendation when it is
   there. It is never made here: without it the game copies the others.

   classifyGpu(gpuInfo) turns app.getGPUInfo('complete') into the gpu input.

   The writer (readStorage, writeStorage) changes the game's localStorage on
   https://asciilands.io through a hidden window on the game's session that
   loads https://asciilands.io/robots.txt: the same origin, so the same
   storage the game reads, and not the game page, so it gets none of the
   app's page scripts, styles or patches (mods.isGamePage is /play only). It
   is only run when the player presses Apply or Undo in the launcher. */

const GIB = 1024 ** 3;
// An "8 GB" PC reports a little less (memory kept by the firmware and the
// GPU), so 7.5 GiB counts as 8 GB, and 15 GiB as 16 GB.
const MEM_8GB = 7.5 * GIB;
const MEM_16GB = 15 * GIB;
const SMALLEST_CELL = 6;
const ROWS_PER_SCREEN = 124;        // the cell is about ceil(physical height / 124) at density 1

// Every key recommend() may write, in table order, with a friendly name.
const KEYS = [
  ['browserlands.quality', 'Graphics preset'],
  ['browserlands.qualityBase', 'Preset the custom settings build on'],
  ['browserlands.qualityCustom', 'Custom changes to the preset'],
  ['browserlands.graphicsDetail', 'Glyph density'],
  ['browserlands.waterReflections', 'Water reflections'],
  ['browserlands.terrainSmoothLight', 'Smooth terrain lighting'],
  ['browserlands.canvasScale', 'Resolution'],
];
// Etched's own copy (withEtched); only when the game has made it.
const ETCHED_KEY = 'browserlands.etched';
const ETCHED = [ETCHED_KEY, 'The same settings for the Etched world style'];
const LABELS = Object.fromEntries([...KEYS, ETCHED]);

const PRESETS = {
  low: { waterReflections: '0', terrainSmoothLight: '0' },
  medium: { waterReflections: '1', terrainSmoothLight: '0' },
  high: { waterReflections: '1', terrainSmoothLight: '1' },
};

// The physical pixels behind a DIP size. The DIP size is rounded (3840 px
// at 175% is 2194.3 DIPs; Windows reports 2195), so the pixels lie within
// one DIP of dip * scale; of those, the one divisible by the largest power
// of two is taken (screens are 3840, 2160, 1440...).
function physical(dip, scale) {
  const d = Number(dip) || 0;
  const s = Number(scale) > 0 ? Number(scale) : 1;
  if (d <= 0) return 0;
  if (s === 1) return Math.round(d);
  const hi = Math.ceil((d + 1) * s - 1e-6) - 1;
  const lo = Math.max(1, Math.floor((d - 1) * s + 1e-6) + 1);
  let best = hi;
  let bestPow = -1;
  for (let p = hi; p >= lo; p--) {
    let pow = 0;
    while (pow < 16 && p % (2 ** (pow + 1)) === 0) pow++;
    if (pow > bestPow) { best = p; bestPow = pow; }
  }
  return best;
}

const VENDORS = { 0x8086: 'Intel', 0x1002: 'AMD', 0x10de: 'NVIDIA', 0x5143: 'Qualcomm', 0x4d4f4351: 'Qualcomm' };
const gb = bytes => Math.round(bytes / GIB);

function recommend(input) {
  const cores = Math.max(1, Math.floor(Number(input && input.cores) || 1));
  const memBytes = Math.max(0, Number(input && input.memBytes) || 0);
  const gpu = (input && input.gpu) || {};
  const display = (input && input.display) || {};
  const integrated = gpu.integrated === true;
  const unknownGpu = gpu.integrated !== true && gpu.integrated !== false;
  const scale = Number(display.scaleFactor) > 0 ? Number(display.scaleFactor) : 1;
  const physWidth = physical(display.width, scale);
  const physHeight = physical(display.height, scale);

  const gpuName = String(gpu.deviceString || '').trim() || (VENDORS[gpu.vendorId] ? VENDORS[gpu.vendorId] + ' GPU' : 'Unknown GPU');
  const gpuKind = integrated ? 'integrated' : unknownGpu ? 'GPU type unknown' : 'discrete';
  const memText = `${gb(memBytes)} GB`;
  const hardware = `${cores} cores, ${memText}, ${gpuName} (${gpuKind}), ${physWidth}×${physHeight} at ${Math.round(scale * 100)}%`;

  // ---- preset
  let preset;
  let presetWhy;
  const unknownNote = unknownGpu ? ' (GPU type unknown, treated as discrete)' : '';
  if (integrated && (cores <= 4 || memBytes < MEM_8GB)) {
    preset = 'low';
    presetWhy = `Low: integrated GPU with ${cores <= 4 ? `only ${cores} cores` : `under 8 GB of memory (${memText})`}`;
  } else if (!integrated && cores >= 8 && memBytes >= MEM_16GB) {
    preset = 'high';
    presetWhy = `High: discrete GPU${unknownNote}, ${cores} cores and ${memText}; glyph density kept at Standard`;
  } else {
    preset = 'medium';
    const missing = integrated ? 'integrated GPU'
      : [cores < 8 && `${cores} cores (High needs 8)`, memBytes < MEM_16GB && `${memText} of memory (High needs 16)`].filter(Boolean).join(', ');
    presetWhy = `Medium: ${missing}${unknownNote}`;
  }

  const values = {};
  const reasons = {};
  const set = (key, value, why) => { values['browserlands.' + key] = value; reasons['browserlands.' + key] = why; };
  if (preset === 'high') {
    set('quality', 'custom', presetWhy);
    set('qualityBase', 'high', 'High: lights, shadows and water at High');
    set('qualityCustom', '{"density":"1"}', 'Keeps glyph density at Standard, which High would raise to Fine');
  } else {
    set('quality', preset, presetWhy);
    set('qualityBase', preset, `Matches the ${preset === 'low' ? 'Low' : 'Medium'} preset`);
    set('qualityCustom', '{}', 'No custom changes to the preset');
  }
  set('graphicsDetail', '1', 'Standard: higher densities multiply the cells the game draws on the CPU');
  const p = PRESETS[preset];
  const presetName = preset[0].toUpperCase() + preset.slice(1);
  set('waterReflections', p.waterReflections, `As the ${presetName} preset sets it`);
  set('terrainSmoothLight', p.terrainSmoothLight, `As the ${presetName} preset sets it`);

  // ---- resolution
  const cell = physHeight > 0 ? Math.ceil(physHeight / ROWS_PER_SCREEN) : 0;
  const smallest = physHeight > 0 && cell <= SMALLEST_CELL;
  const tall = physHeight > 1600;
  let half = false;
  let resWhy;
  if ((tall || integrated) && smallest) {
    resWhy = `Full: the cell is already the smallest (${SMALLEST_CELL} px), so Half would change nothing`;
  } else if (tall || integrated) {
    half = true;
    resWhy = `Half: ${[tall && `${physWidth}×${physHeight} screen`, integrated && 'integrated GPU'].filter(Boolean).join(', ')}`;
  } else {
    resWhy = physHeight > 0 ? `Full: ${physWidth}×${physHeight} screen with a ${unknownGpu ? 'GPU of unknown type' : 'discrete GPU'}` : 'Full: screen size unknown';
  }
  set('canvasScale', half ? 'half' : 'full', resWhy);

  const summary = `${presetName} preset, glyph density Standard, resolution ${half ? 'Half' : 'Full'}`;
  return { values, reasons, summary, preset, hardware };
}

// The recommendation with Etched's own copy of the settings, when the game
// has saved one: the same preset, water, light and density, in the order
// the game writes them (so an equal one reads as unchanged). The player's
// World glyphs choice in it is kept.
function withEtched(rec, before) {
  let saved = null;
  try { saved = JSON.parse((before && before[ETCHED_KEY]) || 'null'); } catch {}
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return rec;
  const value = key => rec.values['browserlands.' + key];
  const etched = {
    quality: value('quality'), base: value('qualityBase'), custom: JSON.parse(value('qualityCustom')),
    reflections: value('waterReflections') === '1', smooth: value('terrainSmoothLight') === '1',
    density: value('graphicsDetail'), glyphs: saved.glyphs,
  };
  return {
    ...rec,
    values: { ...rec.values, [ETCHED_KEY]: JSON.stringify(etched) },
    reasons: { ...rec.reasons, [ETCHED_KEY]: 'Etched keeps its own copy of the settings above' },
  };
}

// ---------------------------------------------------------------- GPU type
// The active device from app.getGPUInfo('complete') (gpuDevice[].active).
// Intel is integrated. AMD is integrated only when its name says so (an APU's
// "Radeon(TM) Graphics", "Radeon Vega 8 Graphics", "Radeon 780M Graphics",
// without "RX") and no discrete GPU is present besides. Qualcomm is
// integrated, NVIDIA discrete. Anything else: unknown (null).
const AMD_INTEGRATED = /radeon\s*(\(tm\)\s*)?(vega\s*\d*\s*)?graphics|vega\s*\d+\s*graphics|radeon\s*(\(tm\)\s*)?\d{3,4}m\b/i;
function classifyGpu(info) {
  const devices = Array.isArray(info && info.gpuDevice) ? info.gpuDevice : [];
  const active = devices.find(d => d && d.active) || devices[0] || null;
  if (!active) return { integrated: null, vendorId: 0, deviceString: '' };
  const vendorId = Number(active.vendorId) || 0;
  const deviceString = String(active.deviceString || active.driverVendor || '').trim();
  const others = devices.filter(d => d && d !== active);
  const otherDiscrete = others.some(d => {
    const v = Number(d.vendorId) || 0;
    const name = String(d.deviceString || '');
    return v === 0x10de || (v === 0x1002 && (!AMD_INTEGRATED.test(name) || /\bRX\b/i.test(name)));
  });
  let integrated = null;
  if (vendorId === 0x8086) integrated = true;
  else if (vendorId === 0x5143 || vendorId === 0x4d4f4351) integrated = true;
  else if (vendorId === 0x10de) integrated = false;
  else if (vendorId === 0x1002) {
    integrated = !!deviceString && AMD_INTEGRATED.test(deviceString) && !/\bRX\b/i.test(deviceString) && !otherDiscrete;
    if (!deviceString) integrated = null;
  }
  return { integrated, vendorId, deviceString };
}

// ---------------------------------------------------------------- the table
// rows for the launcher: [{ key, label, before, after, why, changes }]
function rows(rec, before) {
  return [...KEYS, ETCHED].filter(([key]) => Object.hasOwn(rec.values, key)).map(([key, label]) => {
    const b = Object.hasOwn(before, key) ? before[key] : null;
    const after = rec.values[key];
    return { key, label, before: b, after, why: rec.reasons[key], changes: b !== after };
  });
}

// A value as the game's menu names it, for the table.
const NAMES = {
  'browserlands.quality': { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra', custom: 'Custom' },
  'browserlands.qualityBase': { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' },
  'browserlands.graphicsDetail': { 1: 'Standard', '1.5': 'Fine', 2: 'Finest' },
  'browserlands.waterReflections': { 1: 'On', 0: 'Off' },
  'browserlands.terrainSmoothLight': { 1: 'On', 0: 'Off' },
  'browserlands.canvasScale': { half: 'Half', full: 'Full' },
};
const DENSITY = { 1: 'Standard', '1.5': 'Fine', 2: 'Finest' };
function describe(key, value) {
  if (value === null || value === undefined) return 'Not set (game default)';
  const names = NAMES[key];
  if (names && Object.hasOwn(names, value)) return names[value];
  if (key === 'browserlands.qualityCustom') {
    try {
      const o = JSON.parse(value);
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        const keys = Object.keys(o);
        if (!keys.length) return 'None';
        if (keys.length === 1 && keys[0] === 'density' && Object.hasOwn(DENSITY, o.density)) return `Glyph density ${DENSITY[o.density]}`;
      }
    } catch {}
  }
  if (key === ETCHED_KEY) {
    try {
      const o = JSON.parse(value);
      const preset = NAMES['browserlands.quality'];
      const base = preset[o.base] || preset.medium;
      if (Object.hasOwn(preset, o.quality)) {
        return [o.quality === 'custom' ? `Custom on ${base}` : preset[o.quality],
          DENSITY[o.density] && `glyph density ${DENSITY[o.density]}`,
          `water reflections ${o.reflections ? 'On' : 'Off'}`, `smooth lighting ${o.smooth ? 'On' : 'Off'}`].filter(Boolean).join(', ');
      }
    } catch {}
  }
  const text = String(value);
  return text.length > 60 ? text.slice(0, 57) + '...' : text;
}

// ---------------------------------------------------------------- writer
const ORIGIN = 'https://asciilands.io';
const STORAGE_URL = ORIGIN + '/robots.txt';
const LOAD_TIMEOUT_MS = 20000;
let queue = Promise.resolve();

// Runs fn(webContents) in a hidden window on the game's session at
// https://asciilands.io/robots.txt, then closes it. One at a time.
function withGameStorage(fn) {
  const run = queue.then(async () => {
    const { BrowserWindow } = require('electron');
    const win = new BrowserWindow({
      show: false,
      width: 400, height: 300,
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true,
        images: false, webgl: false, spellcheck: false, devTools: false,
      },
    });
    const contents = win.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('asciilands.io did not answer in time.')), LOAD_TIMEOUT_MS);
        contents.once('did-fail-load', (_e, code, description, _url, isMainFrame) => {
          if (isMainFrame === false) return;
          clearTimeout(timer);
          reject(new Error(`Could not reach asciilands.io: ${description} (${code}).`));
        });
        contents.once('did-finish-load', () => { clearTimeout(timer); resolve(); });
        contents.loadURL(STORAGE_URL).catch(() => {});
      });
      let origin = '';
      try { origin = new URL(contents.getURL()).origin; } catch {}
      if (origin !== ORIGIN) throw new Error(`asciilands.io sent the page elsewhere (${origin || 'nowhere'}); nothing was changed.`);
      return await fn(contents);
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  });
  queue = run.catch(() => {});
  return run;
}

const READ_JS = keys => `(() => { const out = {}; for (const k of ${JSON.stringify(keys)}) out[k] = localStorage.getItem(k); return out; })()`;
const WRITE_JS = changes => `(() => { const c = ${JSON.stringify(changes)};
  for (const [k, v] of Object.entries(c)) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); }
  const out = {}; for (const k of Object.keys(c)) out[k] = localStorage.getItem(k); return out; })()`;

const allKeys = () => [...KEYS.map(([key]) => key), ETCHED_KEY];
const knownKey = key => Object.hasOwn(LABELS, key);

// { key: value or null } for every key recommend() uses.
function readStorage() {
  return withGameStorage(contents => contents.executeJavaScript(READ_JS(allKeys())));
}

// changes: { key: value, or null to remove }. Only known keys. Reads the
// values before, writes, reads back; returns { before, after }.
function writeStorage(changes) {
  const clean = {};
  for (const [key, value] of Object.entries(changes || {})) {
    if (!knownKey(key)) throw new Error('Not a setting this app writes: ' + key);
    if (value !== null && typeof value !== 'string') throw new Error('Bad value for ' + key);
    clean[key] = value;
  }
  return withGameStorage(async contents => {
    const before = await contents.executeJavaScript(READ_JS(Object.keys(clean)));
    const after = await contents.executeJavaScript(WRITE_JS(clean));
    const wrong = Object.keys(clean).find(key => after[key] !== clean[key]);
    if (wrong) {
      // Put everything back as it was, so a half-written change is never left.
      await contents.executeJavaScript(WRITE_JS(before)).catch(() => {});
      throw new Error(`${LABELS[wrong]} did not keep its new value; nothing was changed.`);
    }
    return { before, after };
  });
}

module.exports = { recommend, withEtched, classifyGpu, physical, rows, describe, readStorage, writeStorage, KEYS, LABELS, STORAGE_URL };
