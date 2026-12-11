'use strict';
/* What the app does to the game page: the game optimizations
   (optimizations.js; all always on), the frame-rate limit and the built-in
   sign-in patches. Nothing here sends input to the game, acts for the
   player, writes the game's settings or storage, or reads anything else.

   - The game's own scripts are patched as they load (game-patches.js's
     engine): the request interception (the debugger's Fetch domain) holds
     each script a patch changes, and answers with its patched text. It is
     set up before the game page is loaded (attach() settles first), so the
     first scripts are patched on the very first load.
   - Page scripts (the optimizations' page and css, the frame-rate limit,
     and any registered by optional extras) go through one small registry:
     each is put into every new game page. */
const fs = require('fs');
const path = require('path');
const gamePatches = require('./game-patches.js');
const optimizations = require('./optimizations.js');

const ASSET_ROOT = 'https://asciilands.io/play/';
const SAFE_PATH = /^[A-Za-z0-9._\-/]+$/;
const ASSET_TYPES = new Set(['.png', '.webp', '.jpg', '.jpeg', '.gif', '.svg', '.woff', '.woff2', '.ttf', '.otf',
  '.ogg', '.mp3', '.wav', '.m4a', '.aac', '.opus', '.flac']);

let gameContents = null;            // the main game page
const pages = new Map();            // webContents -> { injected: Map }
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

// Game URL -> path under /play/, for pictures, fonts and sounds (optional
// extras' onAssetLoaded).
function assetPath(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const full = u.origin + u.pathname;
  if (!full.startsWith(ASSET_ROOT)) return null;
  let rel;
  try { rel = decodeURIComponent(full.slice(ASSET_ROOT.length)); } catch { return null; }
  if (!SAFE_PATH.test(rel) || rel.split('/').includes('..')) return null;
  return ASSET_TYPES.has(path.extname(rel).toLowerCase()) ? rel : null;
}

// ---------------------------------------------------------------- page scripts
// A registry of scripts put into the game page.
//   { id, main?, isolated?, world?, stopMain?, stopIsolated?, css?, gameOnly?, enabled() }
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
  try { return !entry.enabled || !!entry.enabled(); } catch { return false; }
}

function applyInjection(contents, entry) {
  const page = pages.get(contents);
  if (!page || contents.isDestroyed() || !isGamePage(contents.getURL())) return Promise.resolve();
  if (entry.gameOnly !== false && contents !== gameContents) return Promise.resolve();
  const state = page.injected.get(entry.id) || { ran: false, cssKey: null };
  page.injected.set(entry.id, state);
  const on = injectionOn(entry);
  const jobs = [];
  // Each part may be text or a function giving text (or nothing).
  const text = v => (typeof v === 'function' ? v() : v);
  if (on) {
    state.ran = true;
    const code = text(entry.main);
    const iso = text(entry.isolated);
    if (code) jobs.push(contents.executeJavaScript(code));
    if (iso && iso.length) jobs.push(contents.executeJavaScriptInIsolatedWorld(entry.world, (Array.isArray(iso) ? iso : [iso]).map(t => ({ code: t }))));
    const css = !state.cssKey && text(entry.css);
    if (css) {
      jobs.push(contents.insertCSS(css, { cssOrigin: entry.cssOrigin || 'author' })
        .then(key => { state.cssKey = key; }));
    }
  } else if (state.ran) {
    state.ran = false;
    const stop = text(entry.stopMain);
    const stopIso = text(entry.stopIsolated);
    if (stop) jobs.push(contents.executeJavaScript(stop));
    if (stopIso) jobs.push(contents.executeJavaScriptInIsolatedWorld(entry.world, [{ code: stopIso }]));
  }
  if (!on && state.cssKey) {
    const key = state.cssKey;
    state.cssKey = null;
    jobs.push(contents.removeInsertedCSS(key).catch(() => {}));
  }
  return Promise.all(jobs).catch(err => console.error('game page: page script', entry.id, 'failed:', err.message));
}

function updateInjection(id) {
  const entry = injections.get(id);
  if (!entry) return Promise.resolve();
  return Promise.all([...pages.keys()].map(contents => applyInjection(contents, entry)));
}

const readScript = name => {
  try { return fs.readFileSync(path.join(__dirname, name), 'utf8'); }
  catch (err) { console.error('game page: file missing:', name, err.message); return ''; }
};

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
  main: () => frameCapCode + `\n;window.__frameCap && window.__frameCap.set(${JSON.stringify(frameCap)})`,
  stopMain: 'window.__frameCap && window.__frameCap.set(null); true',
  enabled: () => !!frameCap && !!frameCapCode,
});
function setFrameCap(value) {
  const n = Number(value);
  frameCap = Number.isFinite(n) && n >= MIN_FRAME_CAP ? n : null;
  return updateInjection('frame-cap');
}

// ---------------------------------------------------------------- the optimizations
// Read once at start. Their page scripts and stylesheets go in at every
// game page load, in the game's own world; their patches are applied below.
const loadErrors = [];
const optimizationList = optimizations.load(optimizations.DIR, loadErrors);
for (const e of loadErrors) console.error('optimizations: not loaded:', e);
for (const o of optimizationList) {
  if (o.page || o.css) addInjection({ id: 'optimization:' + o.id, main: o.page, css: o.css });
}
console.log(`optimizations: ${optimizationList.length} loaded: ${optimizationList.map(o => o.id).join(', ')}`);

// The app's own patches (game-patches.js APP_PATCHES), then the
// optimizations', in id order.
const REDIRECT_REPORTS = process.argv.includes(gamePatches.REPORT_FLAG);
const ALL_PATCHES = [...gamePatches.APP_PATCHES, ...(REDIRECT_REPORTS ? gamePatches.REPORT_PATCHES : []), ...optimizations.patchesOf(optimizationList)];
const PATTERNS = gamePatches.scriptPatterns(ASSET_ROOT, ALL_PATCHES).map(urlPattern => ({ urlPattern, requestStage: 'Response' }));
const patchState = { scripts: {} };   // diagnostics: per patch, found / applied
const patchNotes = new Set();         // each console note once

function track(contents) {
  pages.set(contents, { injected: new Map() });
  contents.on('dom-ready', () => {
    const page = pages.get(contents);
    if (page) page.injected = new Map();    // a new document starts without any page script
    for (const entry of injections.values()) applyInjection(contents, entry);
  });
  contents.once('destroyed', () => pages.delete(contents));
}

// ---------------------------------------------------------------- script patches
let intercepting = false;
// fetchReady() is called once the request interception is on (or could not
// be set up).
async function syncInterception(fetchReady = () => {}) {
  const contents = gameContents;
  try {
    if (!contents || contents.isDestroyed() || !PATTERNS.length) return;
    const dbg = contents.debugger;
    try {
      if (!dbg.isAttached()) { dbg.attach('1.3'); intercepting = false; }
      if (!intercepting) {
        await dbg.sendCommand('Fetch.enable', { patterns: PATTERNS });
        intercepting = true;
      }
    } catch (err) {
      intercepting = false;
      console.error('game page: could not set up the script patches:', err.message);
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
  const patches = gamePatches.forUrl(params.request.url, ALL_PATCHES);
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

// The game window's page. Returns a promise that settles once the request
// interception is on (or could not be set up): main.js loads the game page
// only then, so its first scripts (game_web_app.js, zone-boundary.js) are
// patched on the first load too. If the debugger does not answer within
// 5 s the page loads anyway.
function attach(contents) {
  gameContents = contents;
  contents.debugger.on('message', (_event, method, params) => {
    if (method !== 'Fetch.requestPaused') return;
    if (params.responseStatusCode !== undefined || params.responseErrorReason !== undefined) {
      patchResponse(contents, params);
      return;
    }
    contents.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
  });
  // Something else ended the connection (Chromium can, now and then): take
  // it back, at most 5 times a minute, so a connection that keeps failing
  // cannot loop. Open developer tools (only where they exist) are left alone;
  // devtools-closed takes it back.
  const reattaches = [];
  contents.debugger.on('detach', (_event, reason) => {
    intercepting = false;
    if (contents.isDestroyed() || contents !== gameContents) return;
    if (contents.isDevToolsOpened()) return;
    const now = Date.now();
    while (reattaches.length && now - reattaches[0] > 60000) reattaches.shift();
    if (reattaches.length >= 5) { console.error('game page: the debugger connection keeps closing (' + reason + '); script patches are off until a reload'); return; }
    reattaches.push(now);
    console.warn('game page: debugger connection closed (' + reason + '); attaching again');
    setTimeout(() => { if (!contents.isDestroyed() && contents === gameContents) syncInterception(); }, 250);
  });
  // A new page loads the game's scripts again: what was patched is unknown
  // until it has (diagnostics: patches).
  contents.on('did-start-navigation', (event, _url, isInPlace, isMainFrame) => {
    if ((event.isMainFrame ?? isMainFrame) && !(event.isSameDocument ?? isInPlace)) patchState.scripts = {};
  });
  // Opening developer tools (where they exist) can take the connection over.
  // Take it back when they close.
  contents.on('devtools-closed', () => { intercepting = false; syncInterception(); });
  contents.session.webRequest.onCompleted({ urls: [ASSET_ROOT + '*'] }, details => {
    if (assetListeners.length && details.statusCode === 200 && details.webContentsId === contents.id) {
      const rel = assetPath(details.url);
      if (rel) for (const fn of assetListeners) { try { fn(rel, details); } catch {} }
    }
  });
  return new Promise(resolve => {
    const late = setTimeout(() => {
      console.warn('game page: the request interception is not ready after 5 s; loading the game anyway');
      resolve();
    }, 5000);
    syncInterception(() => { clearTimeout(late); resolve(); });
  });
}

const onAsset = fn => { if (typeof fn === 'function') assetListeners.push(fn); };
const diagnostics = () => ({
  optimizations: optimizationList.map(o => o.id),
  loadErrors: loadErrors.slice(),
  patches: patchState,
});

module.exports = {
  track, attach, isGamePage, assetPath, onAsset,
  addInjection, updateInjection, allocateWorld,
  setFrameCap, MIN_FRAME_CAP,
  optimizations: () => optimizationList.slice(),
  diagnostics,
};
