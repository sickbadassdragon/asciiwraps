'use strict';
/* Script mods: installing, approving, switching on and off, and running
   them in the game page. The agreed design:

   - An .asciimod is read and checked by scriptmod-format.js. Official mods
     carry an Ed25519 signature (signature.txt) over the manifest and the
     scripts, checked against the key in mod-signing-key.js; the signature
     is checked again at every start, and a mod whose signature no longer
     matches is switched off with a problem.
   - Installed mods live in the mods folder, userData\mods\<id>\ (any
     subfolder holding manifest.json; not the reserved names of the
     player's own layer, mod-folder.js RESERVED); userData\mods\mods.json
     holds { allowUnsigned, mods: { <id>: { enabled, approvedHash,
     approvedSigned } }, builtins: { <id>: { seeded, deleted, modified } } }.
     (Older versions used userData\scriptmods\ and userData\scriptmods.json:
     prepare() moves them once.) approvedHash is the hash of the signed message
     (scriptmod-format.js), so any change to a mod means it has to be
     approved again; approvedSigned records whether it was Verified then, so
     a signed mod whose signature is later removed (the message is the same)
     is not run as unsigned on that approval.
   - Switching a mod on asks first: a signed mod shows the network addresses
     its manifest declares; an unsigned mod is refused unless "Allow
     unsigned mods" is on, and then shows a warning listing what it asks
     for. Unsigned mods never get network access; a network list in their
     manifest is shown as ignored.
   - Each running mod gets its own isolated world (never the game's own
     world), only on the game page: the prelude from scriptmod-runtime.js,
     then the mod's main file. preload.js gives each world a bridge to the
     broker (mod-broker.js), which makes the network requests a signed mod
     is allowed. The state feed reads what position-reader.js writes, so
     that runs while any script mod is on, even with the readout hidden.

   - A mod can also change the game's own code (format 2: patches, page,
     css). Only Verified mods may: anything else naming those is refused at
     inspect/install and never runs. Their patches go to mods.js
     (activePatches()), which applies them to the game's scripts as they
     load; page and css go in through mods.js's registry (gamemod:<id>), in
     the game's own world. A mod that is turned off while the game runs sets
     window.__asciilandsPerfOff[offKey] at once, so its patched code runs the
     game's own code again; its patches go at the next load (perfOffKeys()
     tells mods.js which keys every new game document starts with).
   - The bundled mods (builtin-mods\<id>\) are put into the mods folder at
     every start (seedBuiltins(), mod-folder.js), before the launcher shows.

   Changes reach the game page at its next load: switching a mod on or off
   says { applies: 'reload' } while the game is open (or 'restart' for a mod
   installed after the game window was made, whose world the window's
   preload does not know), and 'now' before the game window exists.

   The API main.js and the launcher use:
     prepare()                             -> moves the old scriptmods folder and state file (once)
     seedBuiltins({ legacySettings })      -> [{ id, action }] (before init)
     init({ mods, getGameContents })
     list()                                -> [mod summary]
     inspect(file)                         -> plan (throws ModError)
     install(plan)                         -> { id, replaced, applies }
     remove(id)                            -> { ok, error?, applies }
     setEnabled(id, on, { confirm, parent }) -> Promise<{ ok, enabled, applies?, error?, cancelled?, needsApproval?, needsAllowUnsigned? }>
     getAllowUnsigned()                    -> boolean
     setAllowUnsigned(on, parent)          -> Promise<{ ok, allowUnsigned, applies?, cancelled? }>
     onChange(fn)                          -> unsubscribe function
     confirmInstall(parent, plan)          -> Promise<boolean>
     approvalDialog(parent, id)            -> Promise<boolean>
   and for main.js, preload and the broker: preloadArgument(), runnable(id),
   anyRunning(), themeChanged(), installablePath(p); for mods.js:
   activePatches(), perfOffKeys(). */
const { app, dialog } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const paths = require('./paths.js');
const format = require('./scriptmod-format.js');
const runtime = require('./scriptmod-runtime.js');
const modFolder = require('./mod-folder.js');
const { PUBLIC_KEY_PEM } = require('./mod-signing-key.js');

const { ModError } = format;
const modsRoot = paths.modsDir;
const stateFile = path.join(modsRoot, 'mods.json');
// Where older versions kept them (moved once by prepare()).
const OLD_DIR = path.join(paths.userData, 'scriptmods');
const OLD_STATE_FILE = path.join(paths.userData, 'scriptmods.json');
const EXTENSION = '.asciimod';

// ---------------------------------------------------------------- trusted keys
// The official key, plus (run from source only) a test key named by
// ASCIIWRAPS_TEST_MOD_PUBKEY. A packaged app never reads that variable.
let keysCache = null;
function trustedKeys() {
  if (keysCache) return keysCache;
  keysCache = [PUBLIC_KEY_PEM];
  const testKey = process.env.ASCIIWRAPS_TEST_MOD_PUBKEY;
  if (!app.isPackaged && testKey) {
    try {
      keysCache.push(fs.readFileSync(testKey, 'utf8'));
      console.warn('scriptmods: run from source; also trusting the test key in', testKey);
    } catch (err) { console.error('scriptmods: test key not read:', err.message); }
  }
  return keysCache;
}

// ---------------------------------------------------------------- state file
let state = { allowUnsigned: false, mods: {}, builtins: {} };
let stateLoaded = false;
function loadState() {
  let saved = null;
  let old = false;
  try { saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
  catch (err) {
    // No mods.json yet: the old scriptmods.json, read once.
    if (err.code === 'ENOENT') {
      try { saved = JSON.parse(fs.readFileSync(OLD_STATE_FILE, 'utf8')); old = true; } catch {}
    }
  }
  const out = { allowUnsigned: false, mods: {}, builtins: {} };
  if (saved && typeof saved === 'object') {
    out.allowUnsigned = saved.allowUnsigned === true;
    if (saved.mods && typeof saved.mods === 'object') {
      for (const [id, entry] of Object.entries(saved.mods)) {
        if (!format.isModId(id) || !entry || typeof entry !== 'object') continue;
        out.mods[id] = {
          enabled: entry.enabled === true,
          approvedHash: typeof entry.approvedHash === 'string' && /^[0-9a-f]{64}$/.test(entry.approvedHash) ? entry.approvedHash : null,
          approvedSigned: entry.approvedSigned === true,
        };
      }
    }
    if (saved.builtins && typeof saved.builtins === 'object') {
      for (const [id, entry] of Object.entries(saved.builtins)) {
        if (!format.isModId(id) || !entry || typeof entry !== 'object') continue;
        out.builtins[id] = {
          seeded: typeof entry.seeded === 'string' && /^[0-9a-f]{64}$/.test(entry.seeded) ? entry.seeded : null,
          deleted: entry.deleted === true,
          modified: entry.modified === true,
        };
      }
    }
  }
  state = out;
  stateLoaded = true;
  if (old) {
    // Written to the new place, then the old file goes.
    if (saveState()) {
      try { fs.unlinkSync(OLD_STATE_FILE); console.log('scriptmods: moved scriptmods.json to', stateFile); }
      catch (err) { console.error('scriptmods: could not remove the old scriptmods.json:', err.message); }
    }
  }
}
const ensureState = () => { if (!stateLoaded) loadState(); };
function saveState() {
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const temp = stateFile + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(state, null, 2));
    fs.renameSync(temp, stateFile);
    return true;
  } catch (err) {
    console.error('scriptmods: could not save mods.json:', err.message);
    return false;
  }
}
const entryFor = id => (state.mods[id] = state.mods[id] || { enabled: false, approvedHash: null, approvedSigned: false });
// Approved in exactly this form: the same files and the same Verified state.
const isApproved = (entry, info) => !!entry && !!info && entry.approvedHash === info.hash && entry.approvedSigned === !!info.verified;

// ---------------------------------------------------------------- installed mods
// id -> { id, dir, info (scriptmod-format describe()) or null, problem, world, scripts }
const installed = new Map();
const exposed = new Set();          // ids whose world a game window's preload was given
let modsApi = null;                 // mods.js
let getGameContents = () => null;
const listeners = new Set();

function syntaxProblem(info) {
  const m = info.manifest;
  const asScript = (code, filename) => {
    try { new vm.Script(code, { filename }); return null; }
    catch (err) { return `${filename} has a syntax error: ${String(err.message).slice(0, 200)}`; }
  };
  if (m.main) {
    try { vm.compileFunction(info.scripts[m.main].toString('utf8'), ['asciiwraps'], { filename: m.main }); }
    catch (err) { return `${m.main} has a syntax error: ${String(err.message).slice(0, 200)}`; }
  }
  return (m.worker && asScript(info.scripts[m.worker].toString('utf8'), m.worker))
    || (m.page && asScript(info.scripts[m.page].toString('utf8'), m.page))
    || (m.pageOff && asScript(m.pageOff, 'pageOff'))
    || null;
}

// Reads one installed mod's folder and checks it (signature included).
function readInstalled(id) {
  const dir = path.join(modsRoot, id);
  let info = null;
  let problem = null;
  try {
    info = format.readFolder(dir, trustedKeys());
    if (info.manifest.id !== id) problem = `Its manifest says id "${info.manifest.id}", but it is installed as "${id}".`;
    else if (info.signed && !info.verified) problem = 'Its signature does not match: it was changed after it was signed, or signed with another key.';
    else problem = format.gameCodeProblem(info) || syntaxProblem(info);
  } catch (err) {
    problem = err instanceof ModError ? err.message : `It could not be read: ${err.message}`;
  }
  return { id, dir, info, problem };
}

// An id keeps its world (and its one injection) for the app's lifetime,
// also when the mod is removed and installed again, so the world a game
// window's preload was given stays the right one.
const worlds = new Map();           // id -> isolated world id
function register(rec) {
  const known = worlds.has(rec.id);
  if (!known) worlds.set(rec.id, modsApi.allocateWorld());
  rec.world = worlds.get(rec.id);
  installed.set(rec.id, rec);
  if (known) return;
  modsApi.addInjection({
    id: 'scriptmod:' + rec.id,
    always: true,                   // their own switch, not Mods > Enable mods
    world: rec.world,
    isolated: () => scriptsFor(rec.id),
    enabled: () => runs(rec.id),
  });
  // The game-code half (format 2 page/css, and the live off switch of its
  // patches), in the game's own world.
  const id = rec.id;
  modsApi.addInjection({
    id: 'gamemod:' + id,
    always: true,
    main: () => gamePageCode(id),
    css: () => gameCss(id),
    stopMain: () => gameStopCode(id),
    offMain: () => offFlagCode(installed.get(id)),
    enabled: () => gameCodeRuns(id),
  });
}

// ---------------------------------------------------------------- game code
const manifestOf = rec => (rec && rec.info ? rec.info.manifest : null);
const offFlagCode = rec => {
  const m = manifestOf(rec);
  return m && m.offKeys.length
    ? `(function (o) { ${m.offKeys.map(k => `o[${JSON.stringify(k)}] = true;`).join(' ')} })(window.__asciilandsPerfOff = window.__asciilandsPerfOff || {}); true`
    : null;
};
function gamePageCode(id) {
  const rec = installed.get(id);
  const m = manifestOf(rec);
  if (!m) return null;
  // On again: its patched code (if this page has it) runs again.
  const clear = m.offKeys.length
    ? `try { (function (o) { if (o) { ${m.offKeys.map(k => `delete o[${JSON.stringify(k)}];`).join(' ')} } })(window.__asciilandsPerfOff); } catch (e) {}\n;`
    : '';
  const page = m.page ? rec.info.scripts[m.page].toString('utf8') : '';
  return clear + page || null;
}
function gameCss(id) {
  const rec = installed.get(id);
  const m = manifestOf(rec);
  return m && m.css ? rec.info.scripts[m.css].toString('utf8') : null;
}
function gameStopCode(id) {
  const rec = installed.get(id);
  const m = manifestOf(rec);
  if (!m) return null;
  const stop = m.pageOff ? `try {\n${m.pageOff}\n} catch (e) {}\n;` : '';
  return (stop + (offFlagCode(rec) || '')) || null;
}
// Whether a mod's game-code parts run: on, approved, Verified (readInstalled
// gives anything else that names them a problem) and nothing in the way.
function gameCodeRuns(id) {
  const rec = installed.get(id);
  const m = manifestOf(rec);
  const entry = state.mods[id];
  return !!m && (m.changesGameCode || m.offKeys.length > 0) && !blockedBy(rec) && !!rec.info.verified
    && !!entry && entry.enabled && isApproved(entry, rec.info);
}
// For mods.js: the patches of every mod whose game code runs, mods in id
// order, each mod's patches in its own order. Each is { id, file, edits,
// append?, mod, offKeys }.
function activePatches() {
  const out = [];
  for (const id of [...installed.keys()].sort()) {
    if (!gameCodeRuns(id)) continue;
    const { info } = installed.get(id);
    for (const p of info.patches || []) out.push({ ...p, mod: id, offKeys: info.manifest.offKeys.slice() });
  }
  return out;
}
// For mods.js (the asciiwraps-theme://mod/<id>/<folder>/<file> address): a
// file of a mod's data folder (format 2 "data"), as it was read and signed,
// or null. Only while that mod's game code runs (on, approved, Verified).
function dataFile(id, folder, name) {
  if (!gameCodeRuns(id)) return null;
  const { info } = installed.get(id);
  if (!info.data || info.manifest.data !== folder || !Object.prototype.hasOwnProperty.call(info.data, name)) return null;
  return info.data[name];
}
// For mods.js: the offKeys every new game document starts with switched off
// (window.__asciilandsPerfOff[key] = true): those of mods that are installed
// (or bundled) but not running, unless a running mod uses the same key. A
// script the browser cached while a mod was on then runs the game's own code.
function perfOffKeys() {
  const on = new Set();
  const off = new Set();
  for (const rec of installed.values()) {
    const m = manifestOf(rec);
    if (m) for (const k of m.offKeys) (gameCodeRuns(rec.id) ? on : off).add(k);
  }
  for (const b of bundled) if (!installed.has(b.id)) for (const k of b.info.manifest.offKeys) off.add(k);
  return [...off].filter(k => !on.has(k)).sort();
}

const builtCache = new Map();       // hash -> [prelude, main]
function scriptsFor(id) {
  const rec = installed.get(id);
  if (!rec || !rec.info || !rec.info.manifest.main) return null;
  const { info } = rec;
  if (!builtCache.has(info.hash)) {
    const m = info.manifest;
    builtCache.set(info.hash, runtime.build({
      id, name: m.name, signed: info.verified,
      main: info.scripts[m.main].toString('utf8'),
      worker: m.worker ? info.scripts[m.worker].toString('utf8') : null,
    }));
  }
  return builtCache.get(info.hash);
}

// Why an installed mod cannot run, or null.
function blockedBy(rec) {
  if (!rec) return 'it is not installed';
  if (rec.problem || !rec.info) return rec.problem || 'it could not be read';
  if (!rec.info.signed && !state.allowUnsigned) return 'it is unsigned, and "Allow unsigned mods" is off';
  return null;
}
// Whether a mod's script (main) runs in its own world.
function runs(id) {
  const rec = installed.get(id);
  const entry = state.mods[id];
  return !!rec && !blockedBy(rec) && !!rec.info.manifest.main && !!entry && entry.enabled && isApproved(entry, rec.info) && exposed.has(id);
}
const anyRunning = () => [...installed.keys()].some(runs);

function scan() {
  let names = [];
  try {
    names = fs.readdirSync(modsRoot, { withFileTypes: true })
      .filter(e => e.isDirectory() && modFolder.isUsableId(e.name) && fs.existsSync(path.join(modsRoot, e.name, format.MANIFEST)))
      .map(e => e.name);
  } catch {}
  let changed = false;
  for (const id of names) {
    const rec = readInstalled(id);
    register(rec);
    const entry = state.mods[id];
    // A bundled mod as the app ships it keeps its switch: a problem there
    // (not signed yet, in a build from source) is the app's, and it does not
    // run anyway (blockedBy).
    const shipped = bundledIds.has(id) && !builtinNote(id);
    if (rec.problem && entry && entry.enabled && !shipped) {
      entry.enabled = false;
      changed = true;
      console.warn(`scriptmods: ${id} switched off: ${rec.problem}`);
    }
  }
  for (const id of [...installed.keys()]) if (!names.includes(id)) installed.delete(id);
  if (changed) saveState();
}

function emit() {
  if (modsApi && modsApi.setStateFeed) modsApi.setStateFeed(anyRunning());
  if (modsApi && modsApi.gameModsChanged) modsApi.gameModsChanged();
  for (const fn of [...listeners]) { try { fn(); } catch (err) { console.error('scriptmods: listener failed:', err.message); } }
}

// What applies when, for a mod switched on or off now.
function appliesFor(id) {
  const contents = getGameContents();
  if (!contents || contents.isDestroyed()) return 'now';
  const m = manifestOf(installed.get(id));
  // A mod with a script needs the world the window's preload was given;
  // game code only needs the next load.
  if (m && !m.main) return 'reload';
  return exposed.has(id) ? 'reload' : 'restart';
}
const gameOpen = () => { const c = getGameContents(); return !!c && !c.isDestroyed(); };
// Its page script and the live off switch go in (or stop) now.
const updateGameCode = id => { if (modsApi) modsApi.updateInjection('gamemod:' + id); };

// ---------------------------------------------------------------- startup: the mods folder
// The one-time move from userData\scriptmods\ (older versions). Run before
// seedBuiltins and init.
function prepare() {
  ensureState();
  const moved = modFolder.moveOldMods(OLD_DIR, modsRoot);
  if (!moved) return null;
  if (moved.moved.length) console.log(`scriptmods: moved ${moved.moved.length} mod(s) from ${OLD_DIR} to ${modsRoot}: ${moved.moved.join(', ')}`);
  for (const e of moved.errors) console.error('scriptmods: old mod folder not moved:', e);
  if (moved.removed) console.log('scriptmods: removed the old folder', OLD_DIR);
  return moved;
}

// The bundled mods: read once (from the app, or its archive), then put into
// the mods folder (mod-folder.js seed). legacySettings: the old Performance
// switches ({ gamePatches, instantPanels }); one that is off turns the
// matching mods off when they are first put in.
let bundled = [];
let bundledIds = new Set();
function seedBuiltins({ legacySettings = {}, dir = paths.builtinModsDir } = {}) {
  ensureState();
  const errors = [];
  bundled = modFolder.listBundled(dir, trustedKeys(), errors);
  bundledIds = new Set(bundled.map(b => b.id));
  for (const e of errors) console.error('scriptmods: bundled mod not read:', e);
  const legacyOff = id => {
    const key = modFolder.LEGACY_SETTINGS[id];
    return !!key && legacySettings[key] === false;
  };
  let actions = [];
  try {
    fs.mkdirSync(modsRoot, { recursive: true });
    actions = modFolder.seed({ bundled, modsDir: modsRoot, keys: trustedKeys(), state, legacyOff });
  } catch (err) {
    console.error('scriptmods: could not put the bundled mods in the mods folder:', err.message);
  }
  saveState();
  const by = {};
  for (const a of actions) (by[a.action] = by[a.action] || []).push(a.id);
  for (const a of actions) if (a.error) console.error(`scriptmods: bundled mod ${a.id}: ${a.error}`);
  if (actions.length) console.log('scriptmods: bundled mods: ' + Object.entries(by).map(([k, ids]) => `${k} ${ids.join(', ')}`).join('; '));
  return actions;
}
const builtinNote = id => {
  const b = state.builtins[id];
  return bundledIds.has(id) && !!b && b.modified === true;
};

// ---------------------------------------------------------------- API
function init(options) {
  modsApi = options.mods;
  getGameContents = options.getGameContents || getGameContents;
  ensureState();
  if (modsApi.setGameMods) modsApi.setGameMods({ activePatches, perfOffKeys, dataFile, gameCodeRuns });
  scan();
  require('./mod-broker.js').register({
    scriptmods: module.exports, getGameContents, isGamePage: modsApi.isGamePage,
    themeId: () => (modsApi.themeState().active || null),
  });
  emit();
  const running = [...installed.keys()].filter(id => state.mods[id] && state.mods[id].enabled);
  if (installed.size) console.log(`scriptmods: ${installed.size} installed, ${running.length} on${running.length ? ': ' + running.join(', ') : ''}`);
  const blocked = [...installed.values()].filter(rec => state.mods[rec.id] && state.mods[rec.id].enabled && blockedBy(rec));
  for (const rec of blocked) console.warn(`scriptmods: ${rec.id} is on but does not run: ${blockedBy(rec)}`);
}

function summary(rec) {
  const entry = state.mods[rec.id] || { enabled: false, approvedHash: null, approvedSigned: false };
  const info = rec.info;
  const m = info ? info.manifest : null;
  const approved = isApproved(entry, info);
  const network = m ? m.network.slice() : [];
  const builtin = bundledIds.has(rec.id);
  return {
    id: rec.id,
    name: m ? m.name : rec.id,
    version: m ? m.version : '',
    author: m ? m.author : '',
    description: m ? m.description : '',
    type: m ? m.type : 'Other',
    details: m ? m.details : '',
    experimental: !!(m && m.experimental),
    changesGameCode: !!(m && m.changesGameCode),
    script: !!(m && m.main),
    builtin,
    modifiedBuiltin: builtinNote(rec.id),
    signed: !!(info && info.signed),
    verified: !!(info && info.verified),
    enabled: entry.enabled,
    approved,
    needsApproval: !approved,
    network,
    networkIgnored: !!info && !info.verified && network.length > 0,
    worker: !!(m && m.worker),
    problem: blockedBy(rec),
    // Game code runs in the open game (from its next load, after a change).
    running: runs(rec.id) || (gameCodeRuns(rec.id) && gameOpen()),
  };
}
const list = () => [...installed.values()].sort((a, b) => a.id.localeCompare(b.id)).map(summary);

// What would be installed from an .asciimod file:
//   { id, name, version, author, description, signed, verified, network,
//     networkIgnored, worker, hash, bytes, source, target, exists }
async function inspect(file) {
  const source = path.resolve(String(file || ''));
  if (path.extname(source).toLowerCase() !== EXTENSION) throw new ModError('Only .asciimod files are script mods.');
  let st;
  try { st = await fsp.stat(source); } catch { throw new ModError('The file could not be found.'); }
  if (!st.isFile()) throw new ModError('That is not a file.');
  const info = await format.readPackage(source, trustedKeys());
  if (info.signed && !info.verified) throw new ModError('It carries a signature that does not match: it was changed after it was signed, or signed by someone else. It was not installed.');
  const gameCode = format.gameCodeProblem(info);
  if (gameCode) throw new ModError(`${gameCode} It was not installed.`);
  if (!modFolder.isUsableId(info.manifest.id)) throw new ModError(`The id "${info.manifest.id}" is kept for the mods folder's own files; it was not installed.`);
  const problem = syntaxProblem(info);
  if (problem) throw new ModError(problem);
  const m = info.manifest;
  const target = path.join(modsRoot, m.id);
  return {
    id: m.id, name: m.name, version: m.version, author: m.author, description: m.description,
    type: m.type, details: m.details, experimental: m.experimental, changesGameCode: m.changesGameCode, script: !!m.main,
    signed: info.signed, verified: info.verified, network: m.network.slice(),
    networkIgnored: !info.verified && m.network.length > 0, worker: !!m.worker,
    hash: info.hash, bytes: info.bytes, source, target, exists: fs.existsSync(target),
  };
}

async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return await fsp.rename(from, to); }
    catch (err) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      await new Promise(resolve => setTimeout(resolve, 150 * (i + 1)));
    }
  }
}

// Installs what inspect() saw. The file is read again and must be the same.
async function install(plan) {
  if (!plan || !format.isModId(plan.id)) throw new ModError('Nothing to install.');
  const info = await format.readPackage(plan.source, trustedKeys());
  if (info.hash !== plan.hash || info.manifest.id !== plan.id || info.verified !== plan.verified) throw new ModError('The file changed after it was looked at; it was not installed.');
  const gameCode = format.gameCodeProblem(info);
  if (gameCode) throw new ModError(`${gameCode} It was not installed.`);
  const target = path.join(modsRoot, plan.id);
  await fsp.mkdir(modsRoot, { recursive: true });
  const stamp = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
  const temp = path.join(modsRoot, `.installing-${plan.id}-${stamp}`);
  const backup = path.join(modsRoot, `.${plan.id}.bak-${stamp}`);
  await fsp.mkdir(temp);
  let backedUp = false;
  try {
    await fsp.writeFile(path.join(temp, format.MANIFEST), info.manifestBytes, { flag: 'wx' });
    for (const [name, data] of Object.entries(info.scripts)) await fsp.writeFile(path.join(temp, name), data, { flag: 'wx' });
    if (info.signature) await fsp.writeFile(path.join(temp, format.SIGNATURE), info.signature + '\n', { flag: 'wx' });
    const check = format.readFolder(temp, trustedKeys());
    if (check.hash !== info.hash || check.verified !== info.verified) throw new ModError('The installed copy does not match the file; it was not installed.');
    if (fs.existsSync(target)) { await renameRetry(target, backup); backedUp = true; }
    await renameRetry(temp, target);
  } catch (err) {
    await fsp.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    if (backedUp) await renameRetry(backup, target).catch(() => {});
    throw err;
  }
  if (backedUp) await fsp.rm(backup, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  const rec = readInstalled(plan.id);
  register(rec);
  // A changed mod is switched off until it is approved again.
  const entry = state.mods[plan.id];
  if (entry && entry.enabled && !isApproved(entry, info)) entry.enabled = false;
  // A bundled mod's id: the installed one is the player's now.
  if (state.builtins[plan.id]) state.builtins[plan.id].modified = true;
  saveState();
  updateGameCode(plan.id);
  emit();
  console.log(`scriptmods: installed ${plan.id} ${info.manifest.version} (${info.verified ? 'verified' : 'unsigned'})`);
  return { id: plan.id, replaced: backedUp, applies: appliesFor(plan.id) };
}

async function remove(id) {
  if (!format.isModId(id) || !installed.has(id)) return { ok: false, error: 'No script mod with that id is installed.' };
  const dir = path.join(modsRoot, id);
  if (path.dirname(dir) !== path.resolve(modsRoot)) return { ok: false, error: 'Bad id.' };
  const applies = appliesFor(id);
  delete state.mods[id];
  installed.delete(id);
  // A bundled mod the player removed is not put back at the next start.
  if (bundledIds.has(id) || state.builtins[id]) state.builtins[id] = { ...(state.builtins[id] || { seeded: null }), deleted: true, modified: false };
  saveState();
  updateGameCode(id);
  try { await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
  catch (err) { emit(); return { ok: false, error: `The folder could not be removed: ${err.message}`, applies }; }
  emit();
  console.log('scriptmods: removed', id);
  return { ok: true, applies };
}

async function setEnabled(id, on, { confirm = true, parent = null } = {}) {
  const rec = installed.get(id);
  if (!rec) return { ok: false, enabled: false, error: 'No script mod with that id is installed.' };
  const entry = entryFor(id);
  if (!on) {
    const was = entry.enabled;
    entry.enabled = false;
    saveState();
    updateGameCode(id);             // its off switch, at once
    emit();
    return { ok: true, enabled: false, applies: was ? appliesFor(id) : 'now' };
  }
  if (rec.problem || !rec.info) return { ok: false, enabled: false, error: rec.problem || 'It could not be read.' };
  if (!rec.info.signed && !state.allowUnsigned) {
    return { ok: false, enabled: false, needsAllowUnsigned: true, error: 'It is unsigned. Turn on "Allow unsigned mods" first.' };
  }
  const approved = isApproved(entry, rec.info);
  if (!confirm && !approved) return { ok: false, enabled: false, needsApproval: true, error: 'It has to be approved first.' };
  // A bundled mod as the app ships it was approved with the app.
  const shipped = approved && bundledIds.has(id) && !builtinNote(id) && rec.info.verified;
  if (confirm && !shipped) {
    const yes = await approvalDialog(parent, id);
    if (!yes) return { ok: false, enabled: entry.enabled, cancelled: true };
    entry.approvedHash = rec.info.hash;
    entry.approvedSigned = !!rec.info.verified;
  }
  entry.enabled = true;
  saveState();
  updateGameCode(id);
  emit();
  console.log(`scriptmods: ${id} switched on (${rec.info.verified ? 'verified' : 'unsigned'})`);
  return { ok: true, enabled: true, applies: appliesFor(id) };
}

const getAllowUnsigned = () => state.allowUnsigned;
async function setAllowUnsigned(on, parent = null) {
  if (!on) {
    const was = state.allowUnsigned;
    state.allowUnsigned = false;
    saveState();
    emit();
    return { ok: true, allowUnsigned: false, applies: was ? (getGameContents() ? 'reload' : 'now') : 'now' };
  }
  if (state.allowUnsigned) return { ok: true, allowUnsigned: true, applies: 'now' };
  const { response } = await showBox(parent, {
    type: 'warning',
    title: 'Allow unsigned mods',
    message: 'Allow unsigned script mods?',
    detail: [
      'Unsigned mods are not checked by anyone. Only turn this on for mods you trust.',
      '',
      'An unsigned mod you switch on runs inside the game page. It can read and change what the page shows, '
        + 'and it could click or type in the game for you.',
      'It never gets network access: the app refuses every network request from an unsigned mod.',
      '',
      'Each unsigned mod still has to be approved on its own before it runs.',
    ].join('\n'),
    buttons: ['Allow unsigned mods', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return { ok: false, allowUnsigned: false, cancelled: true };
  state.allowUnsigned = true;
  saveState();
  emit();
  return { ok: true, allowUnsigned: true, applies: getGameContents() ? 'reload' : 'now' };
}

const onChange = fn => {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// ---------------------------------------------------------------- dialogs
function showBox(parent, options) {
  return parent && !parent.isDestroyed() ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
}
const asks = ({ worker, network, verified, script = true, changesGameCode = false }) => {
  const lines = [];
  if (changesGameCode) lines.push('- change the game\'s own code and page as they load (only Verified mods may)');
  if (!script) return lines.join('\n') || '- nothing';
  lines.push(
    '- read your region, position and the theme in use (read-only)',
    '- add its own display over the game',
  );
  if (worker) lines.push('- run a background worker');
  if (verified) {
    lines.push(network.length
      ? `- connect to these addresses, and no others:\n    ${network.join('\n    ')}`
      : '- no network access');
  } else {
    lines.push('- no network access (unsigned mods never get any)');
    if (network.length) lines.push(`  It lists network addresses, which are ignored because it is unsigned:\n    ${network.join('\n    ')}`);
  }
  return lines.join('\n');
};

// Asks before a mod is switched on. Returns true to go ahead.
async function approvalDialog(parent, id) {
  const rec = installed.get(id);
  if (!rec || !rec.info) return false;
  const s = summary(rec);
  const head = `${s.name} ${s.version} by ${s.author}`;
  const options = s.verified ? {
    type: 'question',
    title: 'Script mod',
    message: `Turn on "${s.name}"?`,
    detail: [
      `${head}\nVerified: signed with the Asciiwraps mod key.`,
      s.description && `\n${s.description}`,
      `\nIt can:\n${asks(s)}`,
      s.script
        ? '\nIt runs in the game page, apart from the game\'s own code, and starts when the game next loads.'
        : '\nIt starts when the game next loads.',
    ].filter(Boolean).join('\n'),
    buttons: ['Turn on', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  } : {
    type: 'warning',
    title: 'Unsigned script mod',
    message: `Turn on the unsigned mod "${s.name}"?`,
    detail: [
      `${head}\nUnsigned: nobody has checked this mod.`,
      s.description && `\n${s.description}`,
      `\nIt asks to:\n${asks(s)}`,
      '\nIt runs inside the game page: it can read and change what the page shows, and it could click or type in the game for you. '
        + 'Only turn it on if you trust where it came from.',
    ].filter(Boolean).join('\n'),
    buttons: ['Turn on anyway', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const { response } = await showBox(parent, options);
  return response === 0;
}

// Asks before an .asciimod is installed (plan from inspect). True to go ahead.
async function confirmInstall(parent, plan) {
  const detail = [
    `Name: ${plan.name}`,
    `Version: ${plan.version}`,
    `Author: ${plan.author}`,
    plan.verified ? 'Verified: signed with the Asciiwraps mod key.' : 'Unsigned: nobody has checked this mod.',
    plan.description && `\n${plan.description}`,
    `\nIf you turn it on, it can:\n${asks(plan)}`,
    `\nInstalls to: ${plan.target}`,
    plan.exists && `\nA script mod with the id "${plan.id}" is already installed there. Replace puts this one in its place; a changed mod has to be approved again.`,
    '\nInstalling does not turn it on.',
  ].filter(Boolean).join('\n');
  const { response } = await showBox(parent, {
    type: plan.verified ? 'question' : 'warning',
    title: 'Script mod',
    message: `${plan.exists ? 'Replace' : 'Install'} the ${plan.verified ? '' : 'unsigned '}script mod "${plan.name}"?`,
    detail,
    buttons: [plan.exists ? 'Replace' : 'Install', 'Cancel'],
    defaultId: plan.verified ? 0 : 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

// ---------------------------------------------------------------- for main.js, preload and the broker
// The argument the game window's preload reads: every installed mod's id
// and world. Mods switched on later (before a reload) then already have
// their bridge.
function preloadArgument() {
  // Mods without a script (game code only) need no world or bridge.
  const listForPreload = [...installed.values()].filter(rec => !rec.info || rec.info.manifest.main).map(rec => ({ id: rec.id, world: rec.world }));
  for (const { id } of listForPreload) exposed.add(id);
  // Mods can run from now on, so the state feed's reader is needed.
  if (modsApi && modsApi.setStateFeed) modsApi.setStateFeed(anyRunning());
  return '--asciiwraps-scriptmods=' + Buffer.from(JSON.stringify(listForPreload)).toString('base64');
}

// For the broker: { ok: true, mod: { id, signed, network } } or { ok: false, reason }.
function runnable(id) {
  if (!format.isModId(id)) return { ok: false, reason: 'unknown mod' };
  const rec = installed.get(id);
  if (!rec) return { ok: false, reason: 'the mod is not installed' };
  const why = blockedBy(rec);
  if (why) return { ok: false, reason: why };
  if (!rec.info.manifest.main) return { ok: false, reason: 'the mod has no script' };
  const entry = state.mods[id];
  if (!entry || !entry.enabled) return { ok: false, reason: 'the mod is switched off' };
  if (!isApproved(entry, rec.info)) return { ok: false, reason: 'the mod has not been approved in its current form' };
  return { ok: true, mod: { id, signed: rec.info.signed && rec.info.verified, network: rec.info.manifest.network.slice() } };
}

// Tells running mods the theme changed (their state feed's theme).
function themeChanged() {
  const contents = getGameContents();
  if (!contents || contents.isDestroyed() || !anyRunning()) return;
  const active = modsApi.themeState().active || null;
  contents.send('asciimod:theme', active);
}

function installablePath(p) {
  if (typeof p !== 'string' || !p || p.length > 1024 || !path.isAbsolute(p) || /[\x00-\x1f]/.test(p)) return false;
  if (path.extname(p).toLowerCase() !== EXTENSION) return false;
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

module.exports = {
  prepare, seedBuiltins, init, list, inspect, install, remove, setEnabled, getAllowUnsigned, setAllowUnsigned, onChange,
  confirmInstall, approvalDialog,
  preloadArgument, runnable, anyRunning, themeChanged, installablePath, trustedKeys, ModError, EXTENSION,
  activePatches, perfOffKeys, dataFile, gameCodeRuns, modsDir: modsRoot,
};
