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
   storage, or reads anything else. (The one thing in the app that writes the
   game's settings is Recommended settings, recommend.js: the game's own video
   settings in its localStorage, only when the player presses Apply or Undo
   in the launcher.) The file watcher exists so an edit shows up without
   restarting.

   Files come from folders read as one (themes.js): the themes shipped with
   the app and the installed themes (userData\themes), one folder per theme,
   and the editable mods folder (userData\mods), whose files take the place
   of a theme's at the same relative path. The active theme is laid under the
   player's own custom.css, palette and assets. The sounds folder
   (userData\sounds) holds sound packs (sound-packs.js); the chosen one is
   laid over the theme's sounds and music.

   Page scripts (frame-rate limit, the page and css of game-code mods, the
   game optimizations among them, and any registered by optional extras)
   go through one small registry: each is put into every new game page and
   can be switched on and off live.

   The game's own scripts are patched as they load (game-patches.js's engine)
   with the patches of enabled, Verified mods (scriptmods.activePatches(),
   through setGameMods; see "game patches" below). The mods folder's mod subfolders (mods\<id>\) are not
   theme files: only custom.css, palette.json, active-theme.json, assets\ and
   themes\ there are read or watched here. */
const { app, net, protocol, session } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const recolor = require('./recolor.js');
const recolorService = require('./recolor-service.js');
const themes = require('./themes.js');
const audioConfig = require('./theme-audio-config.js');
const soundPacks = require('./sound-packs.js');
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

// The theme used when nothing was chosen yet (no active-theme.json): Original
// (null) unless optional local extras name another (setDefaultTheme).
let defaultTheme = null;
const modsDir = paths.modsDir;
const themesDir = paths.themesDir;                 // installed themes
const bundledThemesDir = paths.bundledThemesDir;   // shipped with the app, read-only
const soundsDir = paths.soundsDir;
const cssFile = path.join(modsDir, 'custom.css');
// The mods folder's README, kept in the app as the copy to restore it from.
const templateDir = path.join(__dirname, '..', 'mods');
// Lowest first: an installed theme replaces a bundled one with the same id.
const store = { themes: [bundledThemesDir, themesDir], over: modsDir };
const keepAsset = rel => SAFE_PATH.test(rel) && !!TYPES[path.extname(rel).toLowerCase()];

let enabled = true;
let activeTheme = null;             // theme id, or null for Original
let themeList = [];                 // [{ id, name, ... }] sorted by name
let overrides = new Map();          // override path -> file that answers it
let onThemeChange = null;           // main.js: rebuild the menu, offer a reload
let gameContents = null;            // the main game page: the only one that gets asset overrides
const pages = new Map();            // webContents -> { sheets, queue, ... }
const served = new Map();           // override path -> times served (diagnostics)
const localMisses = new Map();      // theme/, modfonts/ path not there -> times answered 404 (diagnostics)
let themeAudio = true;              // Mods > Theme sounds and music
let audioPack = null;               // what theme-audio.js gets, or null: no theme audio
let chosenPack = null;              // Mods > Sound pack (saved in settings), or null: none
let activePack = null;              // chosenPack while it is installed, else null
let packList = [];                  // [{ id, name, ... }] sorted by name
let packFiles = new Map();          // 'pack/sounds/<file>' -> file of the active pack
const packServed = new Map();       // 'pack/...' path -> times served (diagnostics)
const audioState = { injections: 0, pushes: 0, stops: 0, warnings: [] };   // diagnostics
const cssState = { applies: 0, inserts: 0, skipped: 0, bytes: 0 };         // diagnostics
const assetListeners = [];          // extras: told about each game file that loads

// The game itself: https://asciilands.io/play/ (www. too), nothing else on
// the site (not /player..., not the wiki) and no other host.
const GAME_PAGE_HOST = /^(www\.)?asciilands\.io$/;
function isGamePage(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && GAME_PAGE_HOST.test(u.hostname) && (u.pathname === '/play' || u.pathname.startsWith('/play/'));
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

// The two folders only themes use (assets\theme\, assets\modfonts\). The game
// has nothing there, so a file a theme names but does not have (a public
// build ships without fonts it may not share) is answered here with "not
// found" instead of being asked of the game's server.
const LOCAL_PREFIXES = ['theme/', 'modfonts/'];
function isLocalOnly(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const full = u.origin + u.pathname;
  return LOCAL_PREFIXES.some(p => full.startsWith(ASSET_ROOT + p));
}
let localPrefixes = false;          // answer those folders (a stylesheet is in)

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

// A theme's stylesheet loses anything that would load a file from elsewhere
// than the theme's own served folders (recolor.filterThemeCss; see
// docs/making-mods/themes.md). Each thing taken out is noted in the console once
// per theme load. The player's own custom.css is used as it is.
const filterCache = new Map();      // css text hash -> { css, stripped }
const filterNoted = new Set();      // layer + css hash, noted since the theme was loaded
function themeLayerCss(dir, css) {
  const key = sha1(css);
  let out = filterCache.get(key);
  if (!out) {
    out = recolor.filterThemeCss(css);
    if (filterCache.size > 16) filterCache.clear();
    filterCache.set(key, out);
  }
  if (out.stripped.length && !filterNoted.has(dir + key)) {
    filterNoted.add(dir + key);
    for (const what of out.stripped) console.warn(`mods: ${dir}custom.css: left out (loads a file from outside the theme): ${what}`);
  }
  return out.css;
}

function wantedSheets() {
  const out = [];
  if (!enabled) return out;
  for (const dir of layerDirs()) {
    let css = '';
    const file = themes.resolve(store, dir + 'custom.css');
    try { if (file) css = fs.readFileSync(file, 'utf8'); } catch {}
    if (!css.trim()) continue;
    if (dir) css = themeLayerCss(dir, css);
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
// game-code mods' page and css (scriptmods.js) and any registered by optional extras.
//   { id, main?, isolated?, world?, stopMain?, stopIsolated?, offMain?, css?, enabled() }
// main runs in the page's own world, isolated in its own world (world id);
// isolated may be an array of scripts, run in order as separate scripts.
// They run at every new page and again when update(id) is called while on;
// once switched off, the stop code runs (if it ever ran) and its css goes.
// offMain runs (page's own world) on a new page where the entry is off and
// has not run.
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

// Electron holds a script back until the page has stopped loading, with a
// listener of its own for every call: a page load with a dozen mods on had a
// dozen of them (and Node's MaxListenersExceededWarning). One listener for
// all of them here instead; they still run in the order they were asked for.
const loadWaits = new WeakMap();    // webContents -> promise, while it loads
function loaded(contents) {
  if (contents.getURL() && !contents.isLoadingMainFrame()) return Promise.resolve();
  let wait = loadWaits.get(contents);
  if (!wait) {
    wait = new Promise(resolve => contents.once('did-stop-loading', () => { loadWaits.delete(contents); resolve(); }));
    loadWaits.set(contents, wait);
  }
  return wait;
}
// code: text in the page's own world, or [{ code }] in the world given. Not
// run when wanted() says no by then (the page was loaded again meanwhile).
async function runInPage(contents, code, { world = 0, wanted = null } = {}) {
  await loaded(contents);
  if (contents.isDestroyed() || (wanted && !wanted())) return undefined;
  return world ? contents.executeJavaScriptInIsolatedWorld(world, code) : contents.executeJavaScript(code);
}

function applyInjection(contents, entry) {
  const page = pages.get(contents);
  if (!page || contents.isDestroyed() || !isGamePage(contents.getURL())) return Promise.resolve();
  if (entry.gameOnly !== false && contents !== gameContents) return Promise.resolve();
  const state = page.injected.get(entry.id) || { ran: false, offRan: false, cssKey: null };
  page.injected.set(entry.id, state);
  const on = injectionOn(entry);
  const jobs = [];
  // Each part may be text or a function giving text (or nothing).
  const text = v => (typeof v === 'function' ? v() : v);
  // A page loaded again before this one had finished gets its own run (dom-ready).
  const wanted = () => page.injected.get(entry.id) === state;
  const run = (code, world = 0) => runInPage(contents, code, { world, wanted });
  if (on) {
    state.ran = true;
    const code = text(entry.main);
    const iso = text(entry.isolated);
    if (code) jobs.push(run(code));
    // An array runs as separate scripts, one after the other (script mods:
    // the prelude has finished before the mod's own file is even parsed).
    if (iso && iso.length) jobs.push(run((Array.isArray(iso) ? iso : [iso]).map(text => ({ code: text })), entry.world));
    const css = !state.cssKey && text(entry.css);
    if (css) {
      jobs.push(contents.insertCSS(css, { cssOrigin: entry.cssOrigin || 'author' })
        .then(key => { state.cssKey = key; }));
    }
  } else if (state.ran) {
    state.ran = false;
    const stop = text(entry.stopMain);
    const stopIso = text(entry.stopIsolated);
    if (stop) jobs.push(run(stop));
    if (stopIso) jobs.push(run([{ code: stopIso }], entry.world));
  } else if (entry.offMain && !state.offRan) {
    state.offRan = true;
    const off = text(entry.offMain);
    if (off) jobs.push(run(off));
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
// The reader also runs while any script mod is on (setStateFeed), even with
// the readout hidden and Mods > Enable mods off: a script mod's state feed
// (scriptmod-runtime.js) is read from the same attribute.
let positionReadout = false;
let stateFeed = false;
addInjection({
  id: 'position-reader',
  gameOnly: false,
  always: true,
  main: readScript('position-reader.js'),
  stopMain: 'window.__positionReader?.stop(); true',
  enabled: () => (enabled && positionReadout) || stateFeed,
});
addInjection({
  id: 'position-readout',
  gameOnly: false,
  world: 1209,
  isolated: readScript('position-readout.js'),
  stopIsolated: 'globalThis.__positionReadout?.stop(); true',
  enabled: () => positionReadout,
});

function setPositionReadout(value) {
  positionReadout = !!value;
  return Promise.all([updateInjection('position-reader'), updateInjection('position-readout')]);
}
// scriptmods.js: true while at least one script mod runs.
function setStateFeed(value) {
  if (stateFeed === !!value) return Promise.resolve();
  stateFeed = !!value;
  return updateInjection('position-reader');
}

// ---------------------------------------------------------------- frame-rate limit
// Performance > Frame rate limit. With a number, page/frame-cap.js paces the
// game's own render loop to at most that many frames a second; V-Sync stays
// on. "default" and "unlimited" put nothing into the page (unlimited is done
// with Chromium switches in main.js instead).
// Never below 20 a second: the loop it paces also runs the game's network
// and sends the player's position (20 times a second), so a lower limit
// would send it less often. A lower number means no limit.
const MIN_FRAME_CAP = 20;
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
  frameCap = Number.isFinite(n) && n >= MIN_FRAME_CAP ? n : null;
  return updateInjection('frame-cap');
}

// ---------------------------------------------------------------- game patches
// The game's scripts are patched through the same request interception that
// serves theme files, with the patches of enabled, Verified mods
// (scriptmods.activePatches(): the game optimizations that come with the app
// are such mods, builtin-mods/<id>/), whose page and css halves
// scriptmods.js puts in through the registry (gamemod:<id>, in the game's own
// world, game page only). Configure switches them (Performance > Game
// optimizations... opens it).
const patchState = { scripts: {} };   // diagnostics: per patch, found / applied
const patchNotes = new Set();         // each console note once
// scriptmods.js: { activePatches(), perfOffKeys(), dataFile(), gameCodeRuns() } (setGameMods).
let gameMods = { activePatches: () => [], perfOffKeys: () => [] };
// Every patch in force: the mods', in mod id order.
// The app's own always-on patches (game-patches.js BUILTIN_PATCHES), then the mods'.
const allPatches = () => {
  let fromMods = [];
  try { fromMods = gameMods.activePatches(); } catch (err) { console.error('mods: mod patches:', err.message); }
  return [...gamePatches.BUILTIN_PATCHES, ...fromMods];
};
// The patched scripts check window.__asciilandsPerfOff (.all, or a mod's
// offKey): switched off, they run the game's own code at once, without
// waiting for a reload.
const setOffKeys = keys => `(function (o) { ${keys.map(k => `o[${JSON.stringify(k)}] = true;`).join(' ')} })(window.__asciilandsPerfOff = window.__asciilandsPerfOff || {});`;
// The keys every new game document starts with, before any of its scripts
// run (syncOverrides registers it with the debugger): those of mods that are
// not running.
function perfOffKeys() {
  try { return [...gameMods.perfOffKeys()]; } catch { return []; }
}
const perfOffEarly = keys => (keys.length
  ? 'if (/^(www\\.)?asciilands\\.io$/.test(location.hostname)) ' + setOffKeys(keys)
  : null);

// scriptmods.js, at its init: where the mods' patches and off keys come from.
function setGameMods(provider) {
  if (provider && typeof provider.activePatches === 'function' && typeof provider.perfOffKeys === 'function') gameMods = provider;
}
// scriptmods.js, after any change to the mods: the interception's patterns
// and the early off script follow.
const gameModsChanged = () => syncOverrides();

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
// page's own stylesheets are read, the colours its "colors" map names are
// swapped and their greens are moved to the palette's hue, and the result is
// laid over the page.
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
  sheets: 0, bytes: 0, extraBytes: 0, full: 0, partial: 0, unchanged: 0, lastMs: 0, headChanges: 0,
};
let recolorTimer = null;
let recolorRun = Promise.resolve();
// Counts the documents the game page has had. A rebuild started for one
// document never records (or leaves) its copy in the next one: recolorState
// is reset when a new document commits, and a rebuild that sees the count
// change on the way drops what it made.
let docEpoch = 0;
const STALE = Symbol('stale recolour');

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
    try { palette = recolor.normalizePalette(JSON.parse(text.replace(/^﻿/, '')), message => console.warn('mods: palette.json: ' + message)); }
    catch (err) { console.error('mods: palette.json is not valid JSON:', err.message); }
  }
  // Off, or nothing to do (no hue rule and no colour map): no recolour.
  if (!recolor.paletteActive(palette)) palette = null;
  return true;
}

// A failed read (an error or a response that is not OK) is not kept: the
// next rebuild asks again.
function fetchSheet(url) {
  if (!sheetText.has(url)) {
    const pending = net.fetch(url)
      .then(response => {
        if (response.ok) return response.text();
        console.error('mods: could not read', url, 'status', response.status);
        if (sheetText.get(url) === pending) sheetText.delete(url);
        return '';
      })
      .catch(err => {
        console.error('mods: could not read', url, err.message);
        if (sheetText.get(url) === pending) sheetText.delete(url);
        return '';
      });
    sheetText.set(url, pending);
  }
  return sheetText.get(url);
}

async function dropRecolor(contents) {
  const keys = [recolorState.key, recolorState.extraKey].filter(Boolean);
  Object.assign(recolorState, { key: null, extraKey: null, linkSig: '', inline: new Map(), extra: new Set(), context: null });
  for (const key of keys) await contents.removeInsertedCSS(key).catch(() => {});
}

async function rebuildRecolor() {
  try { await rebuildRecolorFor(gameContents); }
  catch (err) { if (err !== STALE) throw err; }
}

async function rebuildRecolorFor(contents) {
  if (!contents || contents.isDestroyed()) return;
  if (!enabled || !palette || !isGamePage(contents.getURL())) return dropRecolor(contents);
  const started = Date.now();
  const epoch = docEpoch;
  const pageUrl = contents.getURL();
  const check = () => { if (epoch !== docEpoch || contents.isDestroyed() || contents.getURL() !== pageUrl) throw STALE; };
  // Inserts a copy into this rebuild's document only; one that lands in a
  // newer document is taken out again.
  const insert = async css => {
    if (!css) return null;
    check();
    const key = await contents.insertCSS(css, { cssOrigin: 'author' });
    try { check(); } catch (err) { contents.removeInsertedCSS(key).catch(() => {}); throw err; }
    return key;
  };

  const listed = await runInPage(contents, [{ code: LIST_SHEETS }], { world: ISOLATED_WORLD });
  check();
  const sheets = [];
  for (const entry of listed || []) {
    if (entry.href) {
      if (!isGamePage(entry.href)) continue;
      sheets.push({ css: await fetchSheet(entry.href), base: entry.href, media: entry.media, link: true });
    } else if (entry.text) {
      sheets.push({ css: entry.text, base: pageUrl, media: entry.media, link: false, hash: sha1(entry.media + '\0' + entry.text) });
    }
  }
  check();
  watchHead(contents);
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
      check();
      const old = recolorState.extraKey;
      recolorState.extraKey = await insert(result.css);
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
  check();
  const oldKeys = [recolorState.key, recolorState.extraKey].filter(Boolean);
  recolorState.key = await insert(result.css);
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

// <style> elements the game adds to or removes from <head> from script. While
// the recolour is on, one small observer in the page (head's own children
// only, nothing deeper) settles a promise when such a change has been
// followed by 300 ms of quiet; that schedules a rebuild and the observer is
// set again. Nothing runs while <head> does not change, and nothing at all
// with the recolour off. Changes to the text of a <style> already there are
// not seen (they were not before either).
const WATCH_HEAD = `new Promise(resolve => {
  const head = document.head;
  if (!head) { resolve('no head'); return; }
  let timer = 0;
  const done = result => { observer.disconnect(); clearTimeout(timer); resolve(result); };
  const sheet = n => n.nodeName === 'STYLE' || (n.nodeName === 'LINK' && /(^|\\s)stylesheet(\\s|$)/i.test(n.rel || ''));
  const observer = new MutationObserver(records => {
    for (const r of records) {
      for (const n of r.addedNodes) if (sheet(n)) { clearTimeout(timer); timer = setTimeout(() => done('changed'), 300); return; }
      for (const n of r.removedNodes) if (sheet(n)) { clearTimeout(timer); timer = setTimeout(() => done('changed'), 300); return; }
    }
  });
  observer.observe(head, { childList: true });
  addEventListener('pagehide', () => done('gone'), { once: true });
})`;
let headWatchEpoch = -1;            // the document the observer is in, or -1
function watchHead(contents) {
  if (headWatchEpoch === docEpoch) return;
  const epoch = docEpoch;
  headWatchEpoch = epoch;
  runInPage(contents, [{ code: WATCH_HEAD }], { world: ISOLATED_WORLD }).then(result => {
    if (epoch !== docEpoch || contents.isDestroyed()) return;
    headWatchEpoch = -1;
    if (result !== 'changed') return;     // anything else: not set again (never loops)
    recolorState.headChanges++;
    if (enabled && palette) scheduleRecolor(100);   // sets the observer again
  }).catch(() => { if (epoch === docEpoch) headWatchEpoch = -1; });
}

function watchStylesheets(contents) {
  // A new document (it has committed) starts without the copies.
  contents.on('did-navigate', () => {
    docEpoch++;
    headWatchEpoch = -1;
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
// theme with audio is active and Mods > Theme sounds and music is ticked, or
// a sound pack is chosen (Mods > Sound pack: sounds\<id>\, laid over the
// theme's audio); with neither, nothing is injected and no extra request is
// made.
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

function packWarn(message) {
  const text = 'mods: sound pack ' + activePack + ': ' + message;
  if (warned.has(text)) return;
  warned.add(text);
  audioState.warnings.push(text);
  console.warn(text);
}

// The page's copy: the checked settings, the files that exist (so the page
// never asks the game's server for one that does not), and a revision that
// changes whenever a json file or a referenced audio file changes.
// With a sound pack on (Mods > Sound pack), its sounds.json entries replace
// the theme's for the ids they cover and its music.json, if any, replaces
// the theme's music (audioConfig.layer); its files are named "pack:<file>"
// and served by the app's scheme only, so the pack needs that scheme.
const PACK_FILE = 'pack:';
function buildAudioPack() {
  packFiles = new Map();
  if (!enabled) return null;
  const themeConfig = themeAudio && activeTheme
    ? audioConfig.load(name => themes.resolve(store, `themes/${activeTheme}/` + name), audioWarn) : null;
  let packConfig = null;
  if (activePack && themeAudioBase) {
    packConfig = audioConfig.load(name => soundPacks.file(soundsDir, activePack, name), packWarn);
    if (packConfig) {
      for (const folder of ['sounds', 'music']) {
        for (const [name, file] of soundPacks.audioFiles(soundsDir, activePack, folder)) {
          if (audioConfig.AUDIO_TYPES.has(path.extname(name).toLowerCase())) packFiles.set(`pack/${folder}/${name}`, file);
        }
      }
    }
  }
  const config = audioConfig.layer(themeConfig, packConfig, PACK_FILE);
  if (!config) return null;
  const present = prefix => [...overrides.keys()].filter(rel => rel.startsWith(prefix)).map(rel => rel.slice(prefix.length));
  const packPresent = folder => [...packFiles.keys()].filter(rel => rel.startsWith(`pack/${folder}/`)).map(rel => PACK_FILE + rel.slice(`pack/${folder}/`.length));
  const files = { sounds: [...present('theme/sounds/'), ...packPresent('sounds')], music: [...present('theme/music/'), ...packPresent('music')] };
  const wanted = audioConfig.referencedFiles(config);
  const rev = {};
  for (const folder of ['sounds', 'music']) {
    const stamp = crypto.createHash('sha1').update((activeTheme || '') + '\n' + (packConfig ? activePack : '') + '\n' + JSON.stringify(config[folder]));
    for (const name of wanted[folder]) {
      const file = name.startsWith(PACK_FILE) ? packFiles.get(`pack/${folder}/${name.slice(PACK_FILE.length)}`) : overrides.get(`theme/${folder}/${name}`);
      let stat = null;
      try { if (file) stat = fs.statSync(file); } catch {}
      stamp.update(`${name}:${stat ? stat.size + ':' + stat.mtimeMs : 'missing'}`);
    }
    rev[folder] = stamp.digest('hex').slice(0, 12);
  }
  const out = { rev, theme: activeTheme, sounds: config.sounds, music: config.music, files, base: themeAudioBase };
  if (packConfig) { out.soundPack = activePack; out.packBase = PACK_BASE; }
  return out;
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
// A sound pack's files are served by the same scheme under another host,
// asciiwraps-theme://pack/sounds/<file> (and /music/), from the active
// pack's folder only; they never go through the interception, so nothing
// changes there (the theme/ and modfonts/ "not found" answers included).
const THEME_SCHEME = 'asciiwraps-theme';
const PACK_BASE = THEME_SCHEME + '://pack/';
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
      if (rel.startsWith('mod/')) return serveModData(request, rel, refuse);
      if (!enabled || !/^(theme|pack)\/(sounds|music)\//.test(rel) || !SAFE_PATH.test(rel) || rel.split('/').includes('..')) return refuse(404);
      const origin = request.headers.get('origin');
      if (origin && !isGamePage(origin + '/play')) return refuse(403);
      const fromPack = rel.startsWith('pack/');
      const file = fromPack ? packFiles.get(rel) : overrides.get(rel);
      if (!file || file === SILENT) return refuse(404);
      if (fromPack) packServed.set(rel, (packServed.get(rel) || 0) + 1);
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

// A mod's data file (format 2 "data", see docs/making-mods/manifest.md):
// asciiwraps-theme://mod/<id>/<folder>/<file>, for the game page only, and
// only while that mod's game code runs. The bytes are the ones the app read
// and checked against the mod's signature at start (scriptmods.dataFile), so
// a file changed on disk afterwards is never served. GET and HEAD only.
const modDataStats = { requests: 0, bytes: 0, refused: 0 };
// far-buildings.js's instance (main.js, setFarBuildings): request(realm) -> { bytes, etag } | null.
let farBuildings = { request: () => null };
const setFarBuildings = fb => { if (fb && typeof fb.request === 'function') farBuildings = fb; };
function serveModData(request, rel, refuse) {
  const parts = rel.split('/');
  if (parts.length !== 4 || (request.method !== 'GET' && request.method !== 'HEAD')) { modDataStats.refused++; return refuse(404); }
  const origin = request.headers.get('origin');
  if (origin && !isGamePage(origin + '/play')) { modDataStats.refused++; return refuse(403); }
  // far-terrain's buildings (far-buildings.js): asciiwraps-theme://mod/far-terrain/buildings/<realm>.bin, baked by
  // the app from the wiki's map feed; only for far-terrain, only while its game code runs (the officially
  // signed copy, not one signed on this PC in developer mode). Not a data folder file.
  if (parts[1] === 'far-terrain' && parts[2] === 'buildings') {
    const m = /^([a-z]{2,8})\.bin$/.exec(parts[3]);
    let got = null;
    const officialRuns = gameMods.officialGameCodeRuns || gameMods.gameCodeRuns;
    try { got = m && officialRuns && officialRuns('far-terrain') ? farBuildings.request(m[1]) : null; } catch { got = null; }
    if (!got) { modDataStats.refused++; return refuse(404); }
    modDataStats.requests++; modDataStats.bytes += got.bytes.length;
    return new Response(request.method === 'HEAD' ? null : got.bytes, { status: 200, headers: {
      'Content-Type': 'application/octet-stream', 'Content-Length': String(got.bytes.length), 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', ETag: got.etag } });
  }
  let bytes = null;
  try { bytes = gameMods.dataFile ? gameMods.dataFile(parts[1], parts[2], parts[3]) : null; } catch { bytes = null; }
  if (!bytes) { modDataStats.refused++; return refuse(404); }
  modDataStats.requests++; modDataStats.bytes += bytes.length;
  const headers = {
    'Content-Type': path.extname(parts[3]).toLowerCase() === '.json' ? 'application/json' : 'application/octet-stream',
    'Content-Length': String(bytes.length),
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  };
  return new Response(request.method === 'HEAD' ? null : bytes, { status: 200, headers });
}

const themeAudioCode = readScript('theme-audio.js');

// The main game page only: it is the one whose requests are answered from
// the theme's folder. Injected once per page load, then only updated.
function applyAudio(contents) {
  if (!contents || contents !== gameContents || contents.isDestroyed() || !isGamePage(contents.getURL())) return Promise.resolve();
  const page = pages.get(contents);
  if (!page) return Promise.resolve();
  const epoch = docEpoch;           // for this document only: a new one asks for itself (dom-ready)
  const wanted = () => epoch === docEpoch;
  page.queue = page.queue.then(async () => {
    if (contents.isDestroyed() || !wanted()) return;
    if (audioPack && themeAudioCode) {
      const first = !page.audioInjected;
      page.audioInjected = true;
      if (first) audioState.injections++;
      audioState.pushes++;
      await runInPage(contents, (first ? themeAudioCode + '\n;' : '') + `window.__themeAudio && window.__themeAudio.set(${JSON.stringify(audioPack)})`, { wanted });
    } else if (page.audioInjected) {
      audioState.stops++;
      await runInPage(contents, 'window.__themeAudio && window.__themeAudio.stop(); true', { wanted });
    }
  }).catch(err => console.error('mods: theme audio failed:', err.message));
  return page.queue;
}

// ---------------------------------------------------------------- image and font overrides
// The page still requests the official URL and gets the local file as the
// answer, so the game treats it exactly like its own file. Only the files that
// exist in the assets folders (theme and player) are intercepted, plus, with
// any game-code mod on (the game optimizations among them), the scripts they
// patch, and while a stylesheet (theme or player) is in, the theme/ and
// modfonts/ folders (isLocalOnly). With none of these, nothing is attached
// (see wantDebugger).
function collectOverrides() {
  overrides = enabled ? themes.assetMap(store, layerDirs(), keepAsset) : new Map();
  localPrefixes = enabled && layerDirs().some(dir => !!themes.resolve(store, dir + 'custom.css'));
  audioPack = buildAudioPack();
  if (audioPack && audioPack.music) overrides.set(MUSIC_SILENCE, SILENT);
}

function wantedPatterns() {
  const patterns = [...overrides.keys()].map(rel => ({ urlPattern: ASSET_ROOT + rel + '*', requestStage: 'Request' }));
  if (localPrefixes) for (const p of LOCAL_PREFIXES) patterns.push({ urlPattern: ASSET_ROOT + p + '*', requestStage: 'Request' });
  for (const p of gamePatches.scriptPatterns(ASSET_ROOT, allPatches())) patterns.push({ urlPattern: p, requestStage: 'Response' });
  return patterns;
}

// The debugger is also kept while some patched part is off, only to tell
// every new game document so before its scripts run (perfOffEarly): the
// browser's cache may hand it a script patched earlier, and those patches
// then run the game's own code. (A script run from dom-ready would come too
// late.)
const wantDebugger = () => wantedPatterns().length > 0 || perfOffKeys().length > 0;

let syncedPatterns = '';
let perfOffScript = null;           // { id, source } with the debugger, 'pending', or null
let detaching = false;              // the app itself is letting go of the debugger
async function syncPerfOffScript(dbg) {
  if (perfOffScript === 'pending') return;
  const source = perfOffEarly(perfOffKeys());
  if (perfOffScript && perfOffScript.source === source) return;
  const old = perfOffScript;
  if (old) {
    perfOffScript = null;
    await dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: old.id }).catch(() => {});
    if (!source) await dbg.sendCommand('Page.disable').catch(() => {});
  }
  if (!source) return;
  perfOffScript = 'pending';
  try {
    // The script only runs while the Page domain is on.
    await dbg.sendCommand('Page.enable');
    const { identifier } = await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
    perfOffScript = { id: identifier, source };
  } catch (err) {
    perfOffScript = null;
    throw err;
  }
  // Changed while it was being added: once more.
  if (perfOffEarly(perfOffKeys()) !== source) await syncPerfOffScript(dbg);
}

// fetchReady() is called once the request interception is as wanted (or
// could not be set up). The interception comes first: Fetch is handled by
// the browser and answers at once, while the Page domain the early off-key
// script needs only answers once the page has a renderer, which a new window
// gets only when it starts loading. (Waiting for the early script first
// left the game's first scripts unpatched on the first load.) The early
// script still reaches the page before its scripts run: the debugger hands
// it to the renderer as it starts the document.
async function syncOverrides(fetchReady = () => {}) {
  const contents = gameContents;
  try {
    if (!contents || contents.isDestroyed()) return;
    const dbg = contents.debugger;
    const patterns = wantedPatterns();
    const sig = JSON.stringify(patterns);
    try {
      if (!wantDebugger()) {
        syncedPatterns = '';
        perfOffScript = null;
        if (dbg.isAttached()) {
          detaching = true;
          try { dbg.detach(); } finally { detaching = false; }
        }
        return;
      }
      if (!dbg.isAttached()) { dbg.attach('1.3'); syncedPatterns = ''; perfOffScript = null; }
      if (sig !== syncedPatterns) {
        if (patterns.length) await dbg.sendCommand('Fetch.enable', { patterns });
        else await dbg.sendCommand('Fetch.disable');
        syncedPatterns = sig;
      }
      fetchReady();
      await syncPerfOffScript(dbg);
    } catch (err) {
      syncedPatterns = '';
      console.error('mods: could not set up file overrides:', err.message);
    }
  } finally {
    fetchReady();
  }
}

// A paused response for a script the patches change: its text, patched, is
// the answer. Anything unexpected lets the original through untouched.
async function patchResponse(contents, params) {
  const pass = () => contents.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  if (params.responseStatusCode !== 200) return pass();
  const patches = gamePatches.forUrl(params.request.url, allPatches());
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
    if (!hit) {
      if (!isLocalOnly(params.request.url)) return pass();
      const missing = assetPath(params.request.url) || params.request.url;
      localMisses.set(missing, (localMisses.get(missing) || 0) + 1);
      return contents.debugger.sendCommand('Fetch.fulfillRequest', {
        requestId: params.requestId,
        responseCode: 404,
        responseHeaders: [{ name: 'Cache-Control', value: 'no-store' }, { name: 'Content-Type', value: 'text/plain' }],
        body: '',
      }).catch(pass);
    }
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
  // Something else ended the connection (Chromium can, now and then): take
  // it back, at most 5 times a minute, so a connection that keeps failing
  // cannot loop. Open developer tools (only where they exist) are left alone;
  // devtools-closed takes it back.
  const reattaches = [];
  contents.debugger.on('detach', (_event, reason) => {
    syncedPatterns = '';
    perfOffScript = null;
    if (detaching || contents.isDestroyed() || contents !== gameContents || !wantDebugger()) return;
    if (contents.isDevToolsOpened()) return;
    const now = Date.now();
    while (reattaches.length && now - reattaches[0] > 60000) reattaches.shift();
    if (reattaches.length >= 5) { console.error('mods: the debugger connection keeps closing (' + reason + '); file overrides and patches are off until a reload'); return; }
    reattaches.push(now);
    console.warn('mods: debugger connection closed (' + reason + '); attaching again');
    setTimeout(() => { if (!contents.isDestroyed() && contents === gameContents) syncOverrides(); }, 250);
  });
  // A new page loads the game's script again: what was patched is unknown
  // until it has (diagnostics: patches).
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
  // Settles once the debugger's request interception is on (or could not be
  // set up): main.js loads the game page only then. Before, the page was
  // loaded at once, and the interception waited behind the early off-key
  // script (see syncOverrides), so the game's first scripts
  // (game_web_app.js, zone-boundary.js) came through unpatched. If the
  // debugger does not answer within 5 s the page loads anyway.
  return new Promise(resolve => {
    const late = setTimeout(() => {
      console.warn('mods: the request interception is not ready after 5 s; loading the game anyway');
      resolve();
    }, 5000);
    syncOverrides(() => { clearTimeout(late); resolve(); });
  });
}

// ---------------------------------------------------------------- lifecycle
// The editable folder, made on first use with a short guide and an empty
// stylesheet if it is not there.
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

// Bundled themes the player deleted (Configure, Delete): the app's own copy
// is read-only, so they are hidden instead, listed in the mods folder's
// hidden-themes.json. Installing that theme again (Add files...) shows it.
const HIDDEN_FILE = 'hidden-themes.json';
function readHidden() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(modsDir, HIDDEN_FILE), 'utf8'));
    return new Set(Array.isArray(data.hidden) ? data.hidden.filter(themes.isThemeId) : []);
  } catch { return new Set(); }
}
function writeHidden(set) {
  ensureModsDir();
  themes.replaceFile(path.join(modsDir, HIDDEN_FILE), JSON.stringify({ hidden: [...set].sort() }, null, 2) + '\n');
}

function readThemes() {
  const hidden = readHidden();
  themeList = themes.listThemes(store).filter(t => !hidden.has(t.id));
  activeTheme = themes.readActive(store, defaultTheme);
  if (activeTheme && hidden.has(activeTheme)) activeTheme = null;
  packList = soundPacks.listPacks(soundsDir);
  activePack = chosenPack && packList.some(p => p.id === chosenPack) ? chosenPack : null;
}

// The sounds folder, made on first use with a short guide.
function ensureSoundsDir() {
  fs.mkdirSync(soundsDir, { recursive: true });
  const readme = path.join(soundsDir, 'README.txt');
  if (!fs.existsSync(readme)) {
    try { fs.writeFileSync(readme, soundPacks.README); } catch (err) { console.error('mods: could not write the sounds README:', err.message); }
  }
  watchFolders();
  return soundsDir;
}

// For optional local extras (main.js host.setDefaultTheme), before init.
function setDefaultTheme(id) {
  defaultTheme = themes.isThemeId(id) ? id : null;
}

const themeKey = () => (activeTheme || '') + '|' + themeList.map(t => t.id + '=' + t.name).join('|')
  + '||' + (activePack || '') + '|' + packList.map(p => p.id + '=' + p.name).join('|');

// Runs after a relevant change in either folder, including active-theme.json
// being edited by hand. One at a time, so two quick edits cannot interleave.
let refreshRun = Promise.resolve();
const refreshState = { runs: 0, events: 0, ignored: 0, unchanged: 0 };   // diagnostics
function refresh() {
  refreshRun = refreshRun.then(async () => {
    refreshState.runs++;
    const before = { theme: activeTheme, key: themeKey(), overrides, audio: JSON.stringify(audioPack) };
    readThemes();
    if (activeTheme !== before.theme) filterNoted.clear();   // a theme load: note what it loses again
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

// Mods > Sound pack: a pack's id, or null for none. main.js saves it in the
// settings. Switches live, like a theme: only the page's table changes.
function setSoundPack(id) {
  chosenPack = soundPacks.isPackId(id) ? id : null;
  return refresh();
}

// Configure > Delete. A theme: its installed folder (themes\<id>) is
// deleted; if the app also bundles it, it is hidden (see HIDDEN_FILE). In
// use, Original takes over first. A sound pack: its folder (sounds\<id>) is
// deleted; main.js switches to None first when it is in use. Original and
// None are not themes or packs, so they cannot be deleted. Returns
// { ok, error? }.
const inside = (dir, id) => {
  const full = path.resolve(dir, id);
  return path.dirname(full) === path.resolve(dir) ? full : null;
};
async function removeTheme(id) {
  if (!themes.isThemeId(id) || !themeList.some(t => t.id === id)) return { ok: false, error: 'No such theme.' };
  if (activeTheme === id) themes.writeActive(modsDir, null);
  const installed = inside(themesDir, id);
  try {
    if (installed && fs.existsSync(installed)) fs.rmSync(installed, { recursive: true, force: true });
    const bundled = inside(bundledThemesDir, id);
    if (bundled && fs.existsSync(bundled)) { const hidden = readHidden(); hidden.add(id); writeHidden(hidden); }
  } catch (err) {
    console.error('mods: could not delete the theme', id, err.message);
    await rescan();
    return { ok: false, error: 'The theme could not be deleted: ' + err.message };
  }
  await rescan();
  return { ok: true };
}
// After a theme is installed again: show it even if it was a hidden bundled one.
function unhideTheme(id) {
  const hidden = readHidden();
  if (!hidden.delete(id)) return;
  try { writeHidden(hidden); } catch (err) { console.error('mods: could not update', HIDDEN_FILE, err.message); }
}
async function removePack(id) {
  if (!soundPacks.isPackId(id) || !packList.some(p => p.id === id)) return { ok: false, error: 'No such sound pack.' };
  const folder = inside(soundsDir, id);
  try { if (folder) fs.rmSync(folder, { recursive: true, force: true }); }
  catch (err) {
    console.error('mods: could not delete the sound pack', id, err.message);
    await rescan();
    return { ok: false, error: 'The sound pack could not be deleted: ' + err.message };
  }
  await rescan();
  return { ok: true };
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
// The bundled themes only change in a project folder (run from source); the
// released app's copy is read-only, so it is not watched there.
const watched = () => [
  { dir: modsDir, themes: false }, { dir: themesDir, themes: true },
  ...(app.isPackaged ? [] : [{ dir: bundledThemesDir, themes: true }]),
];
// Which changed names count, per folder (the sounds folder has its own rule).
const relevantIn = (dir, inThemes) => (dir === soundsDir
  ? name => soundPacks.isRelevant(name, null)
  : name => themes.isRelevant(name, keepAsset, inThemes, null));
const currentPrint = () => themes.fingerprint(watched(), keepAsset) + '\n' + soundPacks.fingerprint(soundsDir);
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
      const relevant = relevantIn(dir, inThemes);
      const watcher = fs.watch(dir, { recursive: true }, (_type, name) => {
        refreshState.events++;
        if (name && !relevant(String(name))) { refreshState.ignored++; return; }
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
  if (soundsDir) watchFolder(soundsDir, false);
}

function init(startEnabled, options = {}) {
  enabled = !!startEnabled;
  themeAudio = options.themeAudio !== false;
  chosenPack = soundPacks.isPackId(options.soundPack) ? options.soundPack : null;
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
const packState = () => ({ active: activePack, chosen: chosenPack, list: packList });
// Look at both folders again now (after an install), without waiting for
// the watcher.
const rescan = () => { lastPrint = currentPrint(); return refresh(); };
const setThemeListener = fn => { onThemeChange = fn; };
const onAsset = fn => { if (typeof fn === 'function') assetListeners.push(fn); };
const diagnostics = () => ({
  recolor: { ...recolorState, inline: recolorState.inline.size, extra: recolorState.extra.size, context: !!recolorState.context, service: recolorService.stats },
  css: cssState, refresh: refreshState, audio: audioState, patches: patchState, served: Object.fromEntries(served),
  localMisses: Object.fromEntries(localMisses),
  audioFiles: { ...audioStats, base: themeAudioBase }, encodedCache: { files: encoded.size, bytes: encodedBytes },
  soundPack: { active: activePack, chosen: chosenPack, files: packFiles.size, served: Object.fromEntries(packServed) },
});

module.exports = {
  registerSchemes, serveThemeAudio,
  init, track, attach, setEnabled, served, modsDir, themesDir, bundledThemesDir, soundsDir, cssFile, ensureModsDir, ensureSoundsDir, recolorState,
  themeState, setTheme, setThemeListener, setThemeAudio, audioState, setPositionReadout, setStateFeed,
  packState, setSoundPack, rescan, removeTheme, removePack, unhideTheme,
  setFrameCap, addInjection, updateInjection, allocateWorld, onAsset, assetPath, isGamePage,
  setGameMods, gameModsChanged, setFarBuildings,
  setDefaultTheme, MIN_FRAME_CAP,
  diagnostics,
};
