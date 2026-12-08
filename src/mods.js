'use strict';
/* How the game looks and sounds: a player stylesheet, a recolour of the
   game's own styles, replacement images, fonts and sound files, a theme's
   own sound effects and music (theme-audio.js), and the position readout
   (position-reader.js and position-readout.js), a display of the player's
   own region and position in one line under the minimap.
   Theme audio chooses audio and nothing else: it sees which sound the game is
   about to play and which region, town or fight the player is in (the game's
   own read-only music state), and plays the theme's file for it. Nothing here
   sends input to the game, acts for the player, writes the game's settings or
   storage, or reads anything else. The file watcher exists so an edit shows
   up without restarting.

   Files come from two folders read as one (themes.js): themes\ beside the
   app, one folder per theme, and the editable mods\ folder, whose files take
   the place of a theme's at the same relative path. The active theme is laid
   under the player's own custom.css, palette and assets.

   Page scripts (frame-rate limit, game performance patches, instant panels,
   and any registered by optional extras) go through one small registry: each is put
   into every new game page and can be switched on and off live. */
const { app, net, protocol, session } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const recolor = require('./recolor.js');
const recolorService = require('./recolor-service.js');
const themes = require('./themes.js');
const audioConfig = require('./theme-audio-config.js');
const paths = require('./paths.js');
const gamePatches = require('./game-patches.js');

const ASSET_ROOT = 'https://asciilands.io/play/';
const TYPES = {
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/ogg', '.flac': 'audio/flac',
};
const SAFE_PATH = /^[A-Za-z0-9._\-/]+$/;
// The callback form reads files inside the app's archive in every Electron version.
const readFile = file => new Promise((ok, fail) => fs.readFile(file, (err, data) => (err ? fail(err) : ok(data))));
const sha1 = text => crypto.createHash('sha1').update(text).digest('hex');

const DEFAULT_THEME = 'deepwoken';      // used when installed and nothing was chosen yet
const modsDir = paths.modsDir;
const themesDir = paths.themesDir;
const cssFile = path.join(modsDir, 'custom.css');
// The mods folder's README, kept in the app as the copy to restore it from.
const templateDir = path.join(__dirname, '..', 'mods');
const store = { themes: themesDir, over: modsDir };
const keepAsset = rel => SAFE_PATH.test(rel) && !!TYPES[path.extname(rel).toLowerCase()];

let enabled = true;
let activeTheme = null;             // theme id, or null for Original
let themeList = [];                 // [{ id, name, ... }] sorted by name
let overrides = new Map();          // override path -> file that answers it
let onThemeChange = null;           // main.js: rebuild the menu, offer a reload
let gameContents = null;            // the main game page: the only one that gets asset overrides
const pages = new Map();            // webContents -> { sheets, queue, ... }
const served = new Map();           // override path -> times served (diagnostics)
let themeAudio = true;              // Mods > Theme sounds and music
let audioPack = null;               // what theme-audio.js gets, or null: no theme audio
const audioState = { injections: 0, pushes: 0, stops: 0, warnings: [] };   // diagnostics
const cssState = { applies: 0, inserts: 0, skipped: 0, bytes: 0 };         // diagnostics
const assetListeners = [];          // extras: told about each game file that loads

function isGamePage(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)asciilands\.(io|com)$/.test(u.hostname) && u.pathname.startsWith('/play');
  } catch { return false; }
}

// Game URL -> path under /play/, only for file types that are safe to swap.
function assetPath(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const full = u.origin + u.pathname;
  if (!full.startsWith(ASSET_ROOT)) return null;
  let rel;
  try { rel = decodeURIComponent(full.slice(ASSET_ROOT.length)); } catch { return null; }
  if (!SAFE_PATH.test(rel) || rel.split('/').includes('..')) return null;
  return TYPES[path.extname(rel).toLowerCase()] ? rel : null;
}

// Only paths from the listing below are answered, so nothing outside the
// assets folders can be reached through a crafted URL.
function overrideFile(url) {
  const rel = assetPath(url);
  const file = rel && overrides.get(rel);
  if (file) return { rel, file };
  if (rel && overrides.has(MUSIC_SILENCE) && isGameMusic(rel)) return { rel, file: SILENT };
  return null;
}

const layerDirs = () => themes.layers(activeTheme);

// ---------------------------------------------------------------- stylesheet
// Each layer's stylesheet (theme, then player) goes in once as a page-level
// sheet, boosted the same way the recolour copies are, so plain rules
// compete with the game's on equal terms. Only its !important declarations
// also go in as a user-level sheet, where they beat every rule the game has,
// including its own !important ones (recolor.splitForOrigins).
// A sheet whose text has not changed is left in place; when one changes, it
// and the ones after it are put back in order.
const splitCache = new Map();       // css text hash -> { author, user }
function splitSheet(css) {
  const key = sha1(css);
  let out = splitCache.get(key);
  if (!out) {
    out = recolor.splitForOrigins(css);
    if (splitCache.size > 16) splitCache.clear();
    splitCache.set(key, out);
  }
  return out;
}

function wantedSheets() {
  const out = [];
  if (!enabled) return out;
  for (const dir of layerDirs()) {
    let css = '';
    const file = themes.resolve(store, dir + 'custom.css');
    try { if (file) css = fs.readFileSync(file, 'utf8'); } catch {}
    if (!css.trim()) continue;
    const { author, user } = splitSheet(css);
    if (author.trim()) out.push({ text: author, origin: 'author' });
    if (user.trim()) out.push({ text: user, origin: 'user' });
  }
  return out;
}

function applyCss(contents) {
  const page = pages.get(contents);
  if (!page) return Promise.resolve();
  page.queue = page.queue.then(async () => {
    if (contents.isDestroyed()) return;
    cssState.applies++;
    const want = isGamePage(contents.getURL()) ? wantedSheets() : [];
    const have = page.sheets;
    let same = 0;
    while (same < have.length && same < want.length
      && have[same].text === want[same].text && have[same].origin === want[same].origin) same++;
    if (same === have.length && same === want.length) { cssState.skipped++; return; }
    for (const old of have.splice(same)) await contents.removeInsertedCSS(old.key).catch(() => {});
    for (const sheet of want.slice(same)) {
      const key = await contents.insertCSS(sheet.text, { cssOrigin: sheet.origin });
      have.push({ ...sheet, key });
      cssState.inserts++;
      cssState.bytes += sheet.text.length;
    }
  }).catch(() => {});
  return page.queue;
}

// ---------------------------------------------------------------- page scripts
// A registry of scripts put into the game page: the frame-rate limit, the
// game performance patches and any registered by optional extras.
//   { id, main?, isolated?, world?, stopMain?, stopIsolated?, css?, enabled() }
// main runs in the page's own world, isolated in its own world (world id).
// They run at every new page and again when update(id) is called while on;
// once switched off, the stop code runs (if it ever ran) and its css goes.
const injections = new Map();
let nextWorld = 1300;
const allocateWorld = () => nextWorld++;

function addInjection(spec) {
  if (!spec || !spec.id) throw new Error('an injection needs an id');
  const entry = { world: spec.world || null, ...spec };
  if (entry.isolated && !entry.world) entry.world = allocateWorld();
  injections.set(entry.id, entry);
  for (const contents of pages.keys()) applyInjection(contents, entry);
  return { update: () => updateInjection(entry.id), world: entry.world };
}

function injectionOn(entry) {
  try { return !!(enabled || entry.always) && !!entry.enabled(); } catch { return false; }
}

function applyInjection(contents, entry) {
  const page = pages.get(contents);
  if (!page || contents.isDestroyed() || !isGamePage(contents.getURL())) return Promise.resolve();
  if (entry.gameOnly !== false && contents !== gameContents) return Promise.resolve();
  const state = page.injected.get(entry.id) || { ran: false, cssKey: null };
  page.injected.set(entry.id, state);
  const on = injectionOn(entry);
  const jobs = [];
  if (on) {
    state.ran = true;
    const code = typeof entry.main === 'function' ? entry.main() : entry.main;
    const iso = typeof entry.isolated === 'function' ? entry.isolated() : entry.isolated;
    if (code) jobs.push(contents.executeJavaScript(code));
    if (iso) jobs.push(contents.executeJavaScriptInIsolatedWorld(entry.world, [{ code: iso }]));
    if (entry.css && !state.cssKey) {
      jobs.push(contents.insertCSS(typeof entry.css === 'function' ? entry.css() : entry.css, { cssOrigin: entry.cssOrigin || 'author' })
        .then(key => { state.cssKey = key; }));
    }
  } else if (state.ran) {
    state.ran = false;
    if (entry.stopMain) jobs.push(contents.executeJavaScript(entry.stopMain));
    if (entry.stopIsolated) jobs.push(contents.executeJavaScriptInIsolatedWorld(entry.world, [{ code: entry.stopIsolated }]));
  }
  if (!on && state.cssKey) {
    const key = state.cssKey;
    state.cssKey = null;
    jobs.push(contents.removeInsertedCSS(key).catch(() => {}));
  }
  return Promise.all(jobs).catch(err => console.error('mods: page script', entry.id, 'failed:', err.message));
}

function updateInjection(id) {
  const entry = injections.get(id);
  if (!entry) return Promise.resolve();
  return Promise.all([...pages.keys()].map(contents => applyInjection(contents, entry)));
}

const updateAllInjections = () => Promise.all([...injections.keys()].map(updateInjection));

// ---------------------------------------------------------------- position readout
// Mods > Position readout (on by default). position-reader.js runs in the
// page's own world (the position only exists in the game's code) and copies
// the player's own region id and position onto <html>, read-only, a few times
// a second while the region panel is shown. position-readout.js, in its own
// isolated world, draws the line under the minimap from that. Nothing is
// injected while it is off; switched off, both are told to stop and remove
// what they added.
const readScript = name => {
  try { return fs.readFileSync(path.join(__dirname, name), 'utf8'); }
  catch (err) { console.error('mods: file missing:', name, err.message); return ''; }
};
let positionReadout = false;
addInjection({
  id: 'position-readout',
  gameOnly: false,
  world: 1209,
  main: readScript('position-reader.js'),
  isolated: readScript('position-readout.js'),
  stopMain: 'window.__positionReader?.stop(); true',
  stopIsolated: 'globalThis.__positionReadout?.stop(); true',
  enabled: () => positionReadout,
});

function setPositionReadout(value) {
  positionReadout = !!value;
  return updateInjection('position-readout');
}

// ---------------------------------------------------------------- frame-rate limit
// Performance > Frame rate limit. With a number, page/frame-cap.js paces the
// game's own render loop to at most that many frames a second; V-Sync stays
// on. "default" and "unlimited" put nothing into the page (unlimited is done
// with Chromium switches in main.js instead).
let frameCap = null;                // a number, or null: no limit in the page
const frameCapCode = readScript(path.join('page', 'frame-cap.js'));
addInjection({
  id: 'frame-cap',
  always: true,
  main: () => frameCapCode + `\n;window.__frameCap && window.__frameCap.set(${JSON.stringify(frameCap)})`,
  stopMain: 'window.__frameCap && window.__frameCap.set(null); true',
  enabled: () => !!frameCap && !!frameCapCode,
});
function setFrameCap(value) {
  const n = Number(value);
  frameCap = Number.isFinite(n) && n > 0 ? n : null;
  return updateInjection('frame-cap');
}

// ---------------------------------------------------------------- game patches
// Performance > Game performance patches and Performance > Open panels
// instantly (game-patches.js; each patch there names its switch). Script text
// is patched through the same request interception that serves theme files;
// the page halves (page/hud-dedup.js, page/instant-panels.js) go in through
// the registry.
const patchGroups = { gamePatches: true, instantPanels: true };
const groupOn = group => !!patchGroups[group];
const anyPatchesOn = () => Object.values(patchGroups).some(Boolean);
const patchState = { scripts: {} };   // diagnostics: per patch, found / applied
const patchNotes = new Set();         // each console note once
const hudDedupCode = readScript(path.join('page', 'hud-dedup.js'));
const containCode = readScript(path.join('page', 'contain.js'));
// The patched scripts check window.__asciilandsPerfOff: switched off, they
// run the game's own code at once, without waiting for a reload.
const CONTAIN_CSS = `
html.asciilands-contain-hud #hud-root .hud-floating-layer, html.asciilands-contain-hud #hud-root .hud-harvest-layer { contain: strict; }
html.asciilands-contain-hud #hud-root .hud-floating-label, html.asciilands-contain-hud #hud-root .hud-harvest-popup { contain: layout style; }
html.asciilands-contain-tags #player-tags { contain: strict; }
html.asciilands-contain-tags #player-tags .player-tag { contain: layout style; }
`;
addInjection({
  id: 'game-patches',
  always: true,
  main: () => 'try { delete window.__asciilandsPerfOff; } catch {}\n;' + hudDedupCode + '\n;' + containCode,
  css: CONTAIN_CSS,
  stopMain: 'window.__asciilandsPerfOff = { all: true }; window.__hudDedup && window.__hudDedup.stop(); window.__asciilandsContain && window.__asciilandsContain.stop(); true',
  enabled: () => patchGroups.gamePatches && !!hudDedupCode,
});
function setGamePatches(value) {
  patchGroups.gamePatches = !!value;
  syncOverrides();
  return updateInjection('game-patches');
}

// Open panels instantly: page/instant-panels.js shows the game's menu window
// with a loading line while a chest, station or stall waits for the server.
// Switched off, it stops at once (the hooks in the game's script then do
// nothing); switched on, it needs the patched script, so a reload.
const instantPanelsCode = readScript(path.join('page', 'instant-panels.js'));
addInjection({
  id: 'instant-panels',
  always: true,
  main: () => instantPanelsCode,
  stopMain: 'window.__asciilandsPanelOpen && window.__asciilandsPanelOpen.stop(); true',
  enabled: () => patchGroups.instantPanels && !!instantPanelsCode,
});
function setInstantPanels(value) {
  patchGroups.instantPanels = !!value;
  syncOverrides();
  return updateInjection('instant-panels');
}
// Whether the game script now running got a patch (false when unknown).
const patchApplied = id => !!(patchState.scripts[id] && patchState.scripts[id].applied);

function track(contents) {
  pages.set(contents, { sheets: [], queue: Promise.resolve(), audioInjected: false, injected: new Map() });
  contents.on('dom-ready', () => {
    const page = pages.get(contents);
    if (page) {
      page.sheets = [];             // a new document starts without the old stylesheets
      page.audioInjected = false;   // and without theme-audio.js
      page.injected = new Map();    // and without any page script
    }
    applyCss(contents);
    applyAudio(contents);
    for (const entry of injections.values()) applyInjection(contents, entry);
  });
  contents.once('destroyed', () => pages.delete(contents));
}

// ---------------------------------------------------------------- palette recolour
// With a palette.json present (the player's own, else the theme's), the
// page's own stylesheets are read, their greens are moved to the palette's
// hue, and the result is laid over the page.
// It is rebuilt from whatever CSS the game serves, so it follows game updates;
// recolor-service.js keeps the result on disk and builds off the main thread.
// The only thing read from the page is its list of stylesheets.
//
// The game adds and changes small <style> elements from script now and then.
// Those never cause a full rebuild: only the new ones are recoloured, with the
// context of the last full build, and laid on top as a second small sheet.
let palette = null;                 // null: recolour off
let paletteText = '';
const sheetText = new Map();        // stylesheet URL -> Promise<css text>
const recolorState = {
  key: null, extraKey: null, linkSig: '', inline: new Map(), extra: new Set(), context: null,
  sheets: 0, bytes: 0, extraBytes: 0, full: 0, partial: 0, unchanged: 0, lastMs: 0,
};
let recolorTimer = null;
let recolorRun = Promise.resolve();

const ISOLATED_WORLD = 1207;
const LIST_SHEETS = `[...document.styleSheets].map(sheet => {
  const node = sheet.ownerNode;
  if (!node || sheet.disabled) return null;
  const media = node.media || '';
  return node.tagName === 'LINK' ? { href: node.href, media } : { text: node.textContent || '', media };
}).filter(Boolean)`;

function loadPalette() {
  let text = '';
  const paletteFile = themes.paletteFile(store, layerDirs());
  try { if (paletteFile) text = fs.readFileSync(paletteFile, 'utf8'); } catch {}
  if (text === paletteText) return false;
  paletteText = text;
  palette = null;
  if (text.trim()) {
    try { palette = recolor.normalizePalette(JSON.parse(text.replace(/^﻿/, ''))); }
    catch (err) { console.error('mods: palette.json is not valid JSON:', err.message); }
  }
  if (palette && !palette.enabled) palette = null;
  return true;
}

function fetchSheet(url) {
  if (!sheetText.has(url)) {
    sheetText.set(url, net.fetch(url)
      .then(response => (response.ok ? response.text() : ''))
      .catch(err => { console.error('mods: could not read', url, err.message); sheetText.delete(url); return ''; }));
  }
  return sheetText.get(url);
}

async function dropRecolor(contents) {
  const keys = [recolorState.key, recolorState.extraKey].filter(Boolean);
  Object.assign(recolorState, { key: null, extraKey: null, linkSig: '', inline: new Map(), extra: new Set(), context: null });
  for (const key of keys) await contents.removeInsertedCSS(key).catch(() => {});
}

async function rebuildRecolor() {
  const contents = gameContents;
  if (!contents || contents.isDestroyed()) return;
  if (!enabled || !palette || !isGamePage(contents.getURL())) return dropRecolor(contents);
  const started = Date.now();

  const listed = await contents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: LIST_SHEETS }]);
  const pageUrl = contents.getURL();
  const sheets = [];
  for (const entry of listed || []) {
    if (entry.href) {
      if (!isGamePage(entry.href)) continue;
      sheets.push({ css: await fetchSheet(entry.href), base: entry.href, media: entry.media, link: true });
    } else if (entry.text) {
      sheets.push({ css: entry.text, base: pageUrl, media: entry.media, link: false, hash: sha1(entry.media + '\0' + entry.text) });
    }
  }
  if (contents.isDestroyed() || contents.getURL() !== pageUrl) return;
  const paletteKey = JSON.stringify(palette);
  const linkSig = paletteKey + '\n' + sheets.filter(s => s.link).map(s => s.base + ':' + s.media + ':' + sha1(s.css)).join('|');
  const inline = sheets.filter(s => !s.link);
  const plain = list => list.map(({ css, base, media }) => ({ css, base, media }));

  if (recolorState.linkSig === linkSig) {
    // Same game stylesheets and palette as the last full build: only inline
    // sheets differ. An inline sheet that had recoloured rules and is now
    // gone would leave copies applying where the game's own rule no longer
    // does, so that one case builds afresh.
    const present = new Set(inline.map(s => s.hash));
    const lost = [...recolorState.inline].some(([hash, size]) => size > 0 && !present.has(hash));
    if (!lost) {
      const extraWanted = inline.filter(s => !recolorState.inline.has(s.hash));
      if (extraWanted.map(s => s.hash).join('|') === [...recolorState.extra].join('|')) { recolorState.unchanged++; return; }
      const result = extraWanted.length
        ? await recolorService.buildMore(plain(extraWanted), palette, recolorState.context)
        : { css: '' };
      if (contents.isDestroyed() || contents.getURL() !== pageUrl) return;
      const old = recolorState.extraKey;
      recolorState.extraKey = result.css ? await contents.insertCSS(result.css, { cssOrigin: 'author' }) : null;
      recolorState.extra = new Set(extraWanted.map(s => s.hash));
      recolorState.extraBytes = result.css.length;
      recolorState.partial++;
      recolorState.lastMs = Date.now() - started;
      if (old) await contents.removeInsertedCSS(old).catch(() => {});
      return;
    }
  }

  // Full build (cached on disk, built off the main thread).
  const result = await recolorService.build(plain(sheets), palette);
  if (contents.isDestroyed() || contents.getURL() !== pageUrl) return;
  const oldKeys = [recolorState.key, recolorState.extraKey].filter(Boolean);
  recolorState.key = result.css ? await contents.insertCSS(result.css, { cssOrigin: 'author' }) : null;
  recolorState.extraKey = null;
  recolorState.linkSig = linkSig;
  recolorState.context = { variables: result.variables, families: result.families };
  recolorState.inline = new Map();
  sheets.forEach((s, i) => { if (!s.link) recolorState.inline.set(s.hash, (result.sizes && result.sizes[i]) || 0); });
  recolorState.extra = new Set();
  recolorState.sheets = sheets.length;
  recolorState.bytes = result.css.length;
  recolorState.extraBytes = 0;
  recolorState.full++;
  recolorState.lastMs = Date.now() - started;
  for (const key of oldKeys) await contents.removeInsertedCSS(key).catch(() => {});
}

function scheduleRecolor(delay = 250) {
  clearTimeout(recolorTimer);
  recolorTimer = setTimeout(() => {
    recolorRun = recolorRun.then(rebuildRecolor).catch(err => console.error('mods: recolour failed:', err.message));
  }, delay);
}

function watchStylesheets(contents) {
  contents.on('did-start-navigation', (event, _url, isInPlace, isMainFrame) => {
    const mainFrame = event.isMainFrame ?? isMainFrame;
    const sameDocument = event.isSameDocument ?? isInPlace;
    if (!mainFrame || sameDocument) return;
    // The new document starts without the copies.
    Object.assign(recolorState, { key: null, extraKey: null, linkSig: '', inline: new Map(), extra: new Set(), context: null });
  });
  contents.on('dom-ready', () => scheduleRecolor(0));
  contents.on('did-finish-load', () => scheduleRecolor(0));
}

// A stylesheet arriving later (the game loads some on demand) means the copy
// is out of date.
function noteStylesheet(details) {
  if (details.resourceType !== 'stylesheet' || details.statusCode !== 200) return;
  if (!gameContents || details.webContentsId !== gameContents.id) return;
  scheduleRecolor(400);
}

// ---------------------------------------------------------------- theme sounds and music
// A theme's sounds.json / music.json (theme-audio-config.js checks them) go
// to theme-audio.js, which runs in the page's own world because the game's
// sound functions and music state live there. It is injected only while a
// theme with audio is active and Mods > Theme sounds and music is ticked; with
// none, nothing is injected and no extra request is made.
//
// While the theme has music.json, every request for the game's own music
// (media/music/*) is answered with a second of silence, so its music logic
// runs as usual but is not heard, and no setting of the game is touched. Its
// stingers (sting-*.ogg) are left alone: each shows a picture for as long as
// it plays. A theme's own file at the exact path still wins.
const MUSIC_SILENCE = 'media/music/*';   // the override entry that switches it on
const SILENT = Symbol('silent clip');
const isGameMusic = rel => rel.startsWith('media/music/') && !/^media\/music\/sting-/.test(rel);
// One second of 16-bit mono silence as WAV: it decodes for both the game's
// <audio> tracks and its decoded title loop (bytes of another format at an
// .ogg address play fine).
const silentClip = (() => {
  const rate = 8000;
  const data = rate * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + data, 4); wav.write('WAVE', 8);
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(data, 40);
  return wav;
})();

const warned = new Set();
function audioWarn(message) {
  const text = 'mods: theme ' + activeTheme + ': ' + message;
  if (warned.has(text)) return;
  warned.add(text);
  audioState.warnings.push(text);
  console.warn(text);
}

// The page's copy: the checked settings, the files that exist (so the page
// never asks the game's server for one that does not), and a revision that
// changes whenever a json file or a referenced audio file changes.
function buildAudioPack() {
  if (!enabled || !themeAudio || !activeTheme) return null;
  const prefix = `themes/${activeTheme}/`;
  const config = audioConfig.load(name => themes.resolve(store, prefix + name), audioWarn);
  if (!config) return null;
  const present = prefix => [...overrides.keys()].filter(rel => rel.startsWith(prefix)).map(rel => rel.slice(prefix.length));
  const files = { sounds: present('theme/sounds/'), music: present('theme/music/') };
  const wanted = audioConfig.referencedFiles(config);
  const rev = {};
  for (const folder of ['sounds', 'music']) {
    const stamp = crypto.createHash('sha1').update(activeTheme + '\n' + JSON.stringify(config[folder]));
    for (const name of wanted[folder]) {
      const file = overrides.get(`theme/${folder}/${name}`);
      let stat = null;
      try { if (file) stat = fs.statSync(file); } catch {}
      stamp.update(`${name}:${stat ? stat.size + ':' + stat.mtimeMs : 'missing'}`);
    }
    rev[folder] = stamp.digest('hex').slice(0, 12);
  }
  return { rev, theme: activeTheme, sounds: config.sounds, music: config.music, files, base: themeAudioBase };
}

// ---------------------------------------------------------------- theme audio files
// A theme's own sounds and music (theme/sounds/*, theme/music/*) are only
// ever asked for by theme-audio.js. Answering them through the request
// interception means reading the whole file and handing it over as one
// base64 block, on the app's main thread, for every request: a music track
// is several megabytes, and the media player asks for it more than once.
// Instead they come from a scheme of the app's own, read from disk in
// streamed chunks and byte ranges. Only files the theme lists are answered,
// for the game page's origin only. theme-audio.js falls back to the
// interception (theme/... under the game's address) if this ever fails.
const THEME_SCHEME = 'asciiwraps-theme';
let themeAudioBase = '';            // '' until the scheme is ready: theme-audio.js uses relative paths
function registerSchemes() {
  protocol.registerSchemesAsPrivileged([{
    scheme: THEME_SCHEME,
    // corsEnabled + an Access-Control-Allow-Origin answer, so Web Audio may
    // read it; bypassCSP because the game's page limits where fetch() may go.
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: true },
  }]);
}
const audioStats = { requests: 0, ranges: 0, bytes: 0, refused: 0 };
function serveThemeAudio() {
  try {
    session.defaultSession.protocol.handle(THEME_SCHEME, request => {
      const refuse = status => { audioStats.refused++; return new Response(null, { status, headers: { 'Access-Control-Allow-Origin': '*' } }); };
      let u;
      try { u = new URL(request.url); } catch { return refuse(400); }
      let rel;
      try { rel = decodeURIComponent(u.hostname + u.pathname); } catch { return refuse(400); }
      if (!enabled || !/^theme\/(sounds|music)\//.test(rel) || !SAFE_PATH.test(rel) || rel.split('/').includes('..')) return refuse(404);
      const origin = request.headers.get('origin');
      if (origin && !isGamePage(origin + '/play')) return refuse(403);
      const file = overrides.get(rel);
      if (!file || file === SILENT) return refuse(404);
      let size;
      try { size = fs.statSync(file).size; } catch { return refuse(404); }
      audioStats.requests++;
      const headers = {
        'Content-Type': TYPES[path.extname(rel).toLowerCase()] || 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      };
      let start = 0, end = size - 1, status = 200;
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
      if (range && (range[1] || range[2])) {
        if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(size - 1, Number(range[2])); }
        else start = Math.max(0, size - Number(range[2]));
        if (start > end || start >= size) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
        audioStats.ranges++;
      }
      headers['Content-Length'] = String(end - start + 1);
      audioStats.bytes += end - start + 1;
      if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
      return new Response(Readable.toWeb(fs.createReadStream(file, { start, end, highWaterMark: 256 * 1024 })), { status, headers });
    });
    themeAudioBase = THEME_SCHEME + '://theme/';
  } catch (err) {
    themeAudioBase = '';
    console.error('mods: theme audio files go through the request interception:', err.message);
  }
}

const themeAudioCode = readScript('theme-audio.js');

// The main game page only: it is the one whose requests are answered from
// the theme's folder. Injected once per page load, then only updated.
function applyAudio(contents) {
  if (!contents || contents !== gameContents || contents.isDestroyed() || !isGamePage(contents.getURL())) return Promise.resolve();
  const page = pages.get(contents);
  if (!page) return Promise.resolve();
  page.queue = page.queue.then(async () => {
    if (contents.isDestroyed()) return;
    if (audioPack && themeAudioCode) {
      const first = !page.audioInjected;
      page.audioInjected = true;
      if (first) audioState.injections++;
      audioState.pushes++;
      await contents.executeJavaScript((first ? themeAudioCode + '\n;' : '') + `window.__themeAudio && window.__themeAudio.set(${JSON.stringify(audioPack)})`);
    } else if (page.audioInjected) {
      audioState.stops++;
      await contents.executeJavaScript('window.__themeAudio && window.__themeAudio.stop(); true');
    }
  }).catch(err => console.error('mods: theme audio failed:', err.message));
  return page.queue;
}

// ---------------------------------------------------------------- image and font overrides
// The page still requests the official URL and gets the local file as the
// answer, so the game treats it exactly like its own file. Only the files that
// exist in the assets folders (theme and player) are intercepted, plus, with
// game patches on (performance patches or instant panels), the one script
// they patch. With none, nothing is attached.
function collectOverrides() {
  overrides = enabled ? themes.assetMap(store, layerDirs(), keepAsset) : new Map();
  audioPack = buildAudioPack();
  if (audioPack && audioPack.music) overrides.set(MUSIC_SILENCE, SILENT);
}

let syncedPatterns = '';
async function syncOverrides() {
  const contents = gameContents;
  if (!contents || contents.isDestroyed()) return;
  const dbg = contents.debugger;
  const patterns = [...overrides.keys()].map(rel => ({ urlPattern: ASSET_ROOT + rel + '*', requestStage: 'Request' }));
  for (const p of gamePatches.scriptPatterns(ASSET_ROOT, groupOn)) patterns.push({ urlPattern: p, requestStage: 'Response' });
  const sig = JSON.stringify(patterns);
  try {
    if (!patterns.length) {
      syncedPatterns = '';
      if (dbg.isAttached()) dbg.detach();
      return;
    }
    if (!dbg.isAttached()) { dbg.attach('1.3'); syncedPatterns = ''; }
    if (sig === syncedPatterns) return;
    await dbg.sendCommand('Fetch.enable', { patterns });
    syncedPatterns = sig;
  } catch (err) {
    syncedPatterns = '';
    console.error('mods: could not set up file overrides:', err.message);
  }
}

// A paused response for a script the patches change: its text, patched, is
// the answer. Anything unexpected lets the original through untouched.
async function patchResponse(contents, params) {
  const pass = () => contents.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  if (!anyPatchesOn() || params.responseStatusCode !== 200) return pass();
  const patches = gamePatches.forUrl(params.request.url, groupOn);
  if (!patches.length) return pass();
  try {
    const { body, base64Encoded } = await contents.debugger.sendCommand('Fetch.getResponseBody', { requestId: params.requestId });
    const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
    const out = gamePatches.applyAll(patches, text);
    const at = new Date().toISOString();
    for (const r of out.results) {
      patchState.scripts[r.id] = { found: r.found, applied: r.applied, at };
      if (!patchNotes.has(r.note)) { patchNotes.add(r.note); console.log('game patches:', r.note); }
    }
    if (!out.applied) return pass();
    const headers = (params.responseHeaders || [])
      .filter(h => !/^(content-length|content-encoding|transfer-encoding)$/i.test(h.name));
    await contents.debugger.sendCommand('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: headers,
      body: Buffer.from(out.text, 'utf8').toString('base64'),
    });
  } catch (err) {
    console.error('game patches: left', params.request.url, 'unpatched:', err.message);
    pass();
  }
}

// The base64 text of a file the interception answers with, kept while the
// file is unchanged (size and time), so a file asked for again is not read
// and encoded again on the main thread. At most 64 MB of text in all.
const encoded = new Map();          // file -> { size, mtimeMs, text }
let encodedBytes = 0;
const ENCODED_MAX = 64 * 1024 * 1024;
async function encodedBody(file) {
  if (file === SILENT) return silentClip.toString('base64');
  const stat = await fs.promises.stat(file);
  const hit = encoded.get(file);
  if (hit && hit.size === stat.size && hit.mtimeMs === stat.mtimeMs) {
    encoded.delete(file); encoded.set(file, hit);   // most recently used last
    return hit.text;
  }
  const text = (await readFile(file)).toString('base64');
  if (hit) { encoded.delete(file); encodedBytes -= hit.text.length; }
  if (text.length <= ENCODED_MAX / 4) {
    encoded.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, text });
    encodedBytes += text.length;
    for (const [key, old] of encoded) {
      if (encodedBytes <= ENCODED_MAX) break;
      encoded.delete(key); encodedBytes -= old.text.length;
    }
  }
  return text;
}

function attach(contents) {
  gameContents = contents;
  contents.debugger.on('message', (_event, method, params) => {
    if (method !== 'Fetch.requestPaused') return;
    if (params.responseStatusCode !== undefined || params.responseErrorReason !== undefined) {
      patchResponse(contents, params);
      return;
    }
    const hit = enabled ? overrideFile(params.request.url) : null;
    const pass = () => contents.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
    if (!hit) return pass();
    encodedBody(hit.file).then(body => {
      served.set(hit.rel, (served.get(hit.rel) || 0) + 1);
      return contents.debugger.sendCommand('Fetch.fulfillRequest', {
        requestId: params.requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'Content-Type', value: TYPES[path.extname(hit.rel).toLowerCase()] },
          { name: 'Cache-Control', value: 'no-store' },
        ],
        body,
      });
    }).catch(pass);
  });
  contents.debugger.on('detach', () => { syncedPatterns = ''; });
  // A new page loads the game's script again: what was patched is unknown
  // until it has (patchApplied).
  contents.on('did-start-navigation', (event, _url, isInPlace, isMainFrame) => {
    if ((event.isMainFrame ?? isMainFrame) && !(event.isSameDocument ?? isInPlace)) patchState.scripts = {};
  });
  // Opening developer tools (where they exist) can take the connection over.
  // Take it back when they close.
  contents.on('devtools-closed', () => { syncedPatterns = ''; syncOverrides(); });
  contents.session.webRequest.onCompleted({ urls: [ASSET_ROOT + '*'] }, details => {
    noteStylesheet(details);
    if (assetListeners.length && details.statusCode === 200 && details.webContentsId === contents.id) {
      const rel = assetPath(details.url);
      if (rel) for (const fn of assetListeners) { try { fn(rel, details); } catch {} }
    }
  });
  watchStylesheets(contents);
  syncOverrides();
}

// ---------------------------------------------------------------- lifecycle
// The editable folder, made on first use with a short guide and an empty
// stylesheet if it is not there (it normally comes with the app).
function ensureModsDir() {
  const fresh = !fs.existsSync(modsDir);
  fs.mkdirSync(modsDir, { recursive: true });
  const seed = (name, data) => {
    const target = path.join(modsDir, name);
    if (fs.existsSync(target)) return;
    try { fs.writeFileSync(target, data()); } catch (err) { console.error('mods: could not write', name, err.message); }
  };
  seed('README.txt', () => fs.readFileSync(path.join(templateDir, 'README.txt')));
  if (fresh) seed('custom.css', () => '');
  watchFolders();
  return modsDir;
}

function readThemes() {
  themeList = themes.listThemes(store);
  activeTheme = themes.readActive(store, DEFAULT_THEME);
}

const themeKey = () => (activeTheme || '') + '|' + themeList.map(t => t.id + '=' + t.name).join('|');

// Runs after a relevant change in either folder, including active-theme.json
// being edited by hand. One at a time, so two quick edits cannot interleave.
let refreshRun = Promise.resolve();
const refreshState = { runs: 0, events: 0, ignored: 0, unchanged: 0 };   // diagnostics
function refresh() {
  refreshRun = refreshRun.then(async () => {
    refreshState.runs++;
    const before = { theme: activeTheme, key: themeKey(), overrides, audio: JSON.stringify(audioPack) };
    readThemes();
    collectOverrides();
    // Overrides first: a theme's @font-face asks for its font as soon as the
    // stylesheet is in, and the request must already be answered locally.
    await syncOverrides();
    for (const contents of pages.keys()) applyCss(contents);
    if (JSON.stringify(audioPack) !== before.audio) applyAudio(gameContents);
    loadPalette();
    scheduleRecolor();
    // The game's title music is decoded once per page load, so silencing it
    // (or giving it back) needs a reload; the next world track changes anyway.
    const musicSwitched = before.overrides.has(MUSIC_SILENCE) !== overrides.has(MUSIC_SILENCE);
    if (onThemeChange && (themeKey() !== before.key || musicSwitched)) {
      const switched = activeTheme !== before.theme;
      onThemeChange({
        switched,
        music: musicSwitched,
        needsReload: musicSwitched || (switched && themes.imagesDiffer(before.overrides, overrides)),
      });
    }
  }).catch(err => console.error('mods: refresh failed:', err.message));
  return refreshRun;
}

// Written to the file rather than kept in settings, so the choice can also be
// made by editing active-theme.json; the watcher sees both the same way.
// Original is saved as "original", so it is kept apart from "never chosen"
// (which means the default theme).
function setTheme(id) {
  try { ensureModsDir(); themes.writeActive(modsDir, id); }
  catch (err) { console.error('mods: could not save the theme choice:', err.message); }
  lastPrint = currentPrint();
  return refresh();
}

// ---------------------------------------------------------------- live reload
// Both folders are watched. An event only counts when it names a file that
// can change the look or sound (themes.isRelevant), and then only when the
// size or modified time of some relevant file really changed: reading a file
// (a last-access update), saving it unchanged or writing a README does
// nothing.
const watchers = new Map();         // folder -> fs.FSWatcher
const parentWatchers = new Map();   // folder -> watcher of its parent, until it appears
let reloadTimer = null;
const watched = () => [{ dir: modsDir, themes: false }, { dir: themesDir, themes: true }];
const currentPrint = () => themes.fingerprint(watched(), keepAsset);
let lastPrint = '';

function changed() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    const print = currentPrint();
    if (print === lastPrint) { refreshState.unchanged++; return; }
    lastPrint = print;
    refresh();
  }, 200);
}

function watchFolder(dir, inThemes) {
  if (watchers.has(dir)) return;
  if (fs.existsSync(dir)) {
    try {
      const watcher = fs.watch(dir, { recursive: true }, (_type, name) => {
        refreshState.events++;
        if (name && !themes.isRelevant(String(name), keepAsset, inThemes, null)) { refreshState.ignored++; return; }
        changed();
      });
      watcher.on('error', () => { watcher.close(); watchers.delete(dir); });
      watchers.set(dir, watcher);
      const parent = parentWatchers.get(dir);
      if (parent) {                 // it has just appeared: read what is in it
        parent.close();
        parentWatchers.delete(dir);
        changed();
      }
    } catch (err) {
      console.error('mods: live reload unavailable for', dir + ':', err.message);
    }
    return;
  }
  if (parentWatchers.has(dir)) return;
  try {
    const parent = fs.watch(path.dirname(dir), (_type, name) => {
      if (name && String(name).toLowerCase() === path.basename(dir).toLowerCase() && fs.existsSync(dir)) watchFolder(dir, inThemes);
    });
    parent.on('error', () => { parent.close(); parentWatchers.delete(dir); });
    parentWatchers.set(dir, parent);
  } catch {}
}

function watchFolders() {
  for (const { dir, themes: inThemes } of watched()) watchFolder(dir, inThemes);
}

function init(startEnabled, options = {}) {
  enabled = !!startEnabled;
  themeAudio = options.themeAudio !== false;
  patchGroups.gamePatches = options.gamePatches !== false;
  patchGroups.instantPanels = options.instantPanels !== false;
  positionReadout = !!options.positionReadout;
  if (options.frameCap !== undefined) setFrameCap(options.frameCap);
  recolorService.setCacheDir(path.join(app.getPath('userData'), 'recolor-cache'));
  readThemes();
  collectOverrides();
  loadPalette();
  lastPrint = currentPrint();
  watchFolders();
}

function setEnabled(value) {
  enabled = !!value;
  return Promise.all([refresh(), updateAllInjections()]);
}

// Mods > Theme sounds and music: a theme's look without its audio when off.
function setThemeAudio(value) {
  themeAudio = !!value;
  return refresh();
}

const themeState = () => ({ active: activeTheme, list: themeList });
const setThemeListener = fn => { onThemeChange = fn; };
const onAsset = fn => { if (typeof fn === 'function') assetListeners.push(fn); };
const diagnostics = () => ({
  recolor: { ...recolorState, inline: recolorState.inline.size, extra: recolorState.extra.size, context: !!recolorState.context, service: recolorService.stats },
  css: cssState, refresh: refreshState, audio: audioState, patches: patchState, served: Object.fromEntries(served),
  audioFiles: { ...audioStats, base: themeAudioBase }, encodedCache: { files: encoded.size, bytes: encodedBytes },
});

module.exports = {
  registerSchemes, serveThemeAudio,
  init, track, attach, setEnabled, served, modsDir, themesDir, cssFile, ensureModsDir, recolorState,
  themeState, setTheme, setThemeListener, setThemeAudio, audioState, setPositionReadout,
  setFrameCap, setGamePatches, setInstantPanels, patchApplied, addInjection, updateInjection, allocateWorld, onAsset, assetPath, isGamePage,
  diagnostics,
};
