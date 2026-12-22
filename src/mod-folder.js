'use strict';
/* The mods folder's mod side: the bundled mods the app puts there, and the
   one-time move of mods from the old scriptmods folder. Kept free of
   Electron, so scripts/scriptmod-tests.js can check it with plain node in a
   temporary folder; scriptmods.js does the rest.

   Mods live in userData\mods\<id>\ (any subfolder holding manifest.json),
   beside the player's own custom.css, palette.json, assets\ and themes\
   overrides. RESERVED names are never mod ids, so the two never meet.

   Bundled mods (builtin-mods\<id>\ in the app) are put in the mods folder at
   every start (seed):
     - not there, never seeded         copied in, on if its manifest says
                                       defaultEnabled (and an old setting
                                       that switched its patches off does
                                       not say otherwise: LEGACY_SETTINGS)
     - there, the same as the bundled  nothing to copy
     - there, the same as the copy this app seeded before (an older bundled
       version, unchanged by the player)
                                       replaced by the bundled one in place;
                                       its on/off stays
     - there, but changed by the player (or another mod with that id)
                                       left as it is, noted (modified)
     - not there, but seeded before    the player deleted it: remembered,
                                       and never put back
   "The same" compares the signed message's hash and signature.txt
   (contentHash). What was seeded is kept in mods.json under "builtins":
     { <id>: { seeded: <contentHash>, deleted: bool, modified: bool } }
   An unchanged bundled mod counts as approved by the player in the form the
   app ships it (approvedHash follows it), so Configure turns it on and off
   without the approval question.

   Mods from the mod index (mod-index.js, docs/app/mod-index.md) are put in the
   same folder by installFromIndex, and noted in mods.json under "indexed":
     { <id>: { version, hash: <contentHash>, deleted: bool } }
   A bundled mod the index has a newer version of is replaced by it; seed()
   then leaves that copy alone (action "index") until the app bundles a
   version newer still. An id in the removed index (removed) is never
   seeded (action "removed"). A mod from the index the player deleted
   (indexed deleted, or builtins deleted for a bundled one) is declined:
   the index never downloads it again on its own.

   System mods (manifest "system": true, scriptmod-format.js): a bundled mod
   that says so and verifies with the official keys (isSystem) is part of
   the app. seed() always puts the bundled copy in place (put back when it
   was deleted, the bundled one again when the copy there differs), always
   on and approved, whatever the removed index or the player's earlier
   deletes say. A device-signed or unsigned bundled mod claiming it is
   seeded as an ordinary one. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const format = require('./scriptmod-format.js');

// Names in the mods folder that belong to the player's own layer (themes.js).
const RESERVED = new Set(['themes', 'assets']);
const isUsableId = id => format.isModId(id) && !RESERVED.has(id);

// Old Performance-menu settings that, when off, turn the matching bundled
// mod off the first time it is seeded: "Game performance patches"
// (gamePatches) for every ported optimization, "Open panels instantly"
// (instantPanels) for instant-panels. Every ported bundled mod (not one
// of builtin-mods-tests.js NEW_MODS) is listed (that file checks it). Mods
// that are no longer bundled (lazy-state, structure-updates, discovery-sync:
// the game took them in) are not: seed() only looks up the bundled ids, so a
// saved setting or mods.json entry naming them is ignored.
const LEGACY_SETTINGS = {
  'forge-screen': 'gamePatches',
  'game-menu': 'gamePatches',
  'ground-wear': 'gamePatches',
  'hud-updates': 'gamePatches',
  'instant-panels': 'instantPanels',
  'interior-view': 'gamePatches',
  'paint-containment': 'gamePatches',
  'region-crossing': 'gamePatches',
  'region-edge-guide': 'gamePatches',
  'world-effects': 'gamePatches',
};

const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const contentHash = info => format.sha256(info.hash + '\n' + (info.signature || ''));
// A bundled mod (listBundled's entry, read with the official keys only) that
// is a system mod: it says so and its signature verifies with those keys.
const isSystem = b => !!b && !!b.info && b.info.manifest.system === true && b.info.verified === true && b.info.signer === 'official';

// The bundled mods: [{ id, dir, info, contentHash }], sorted by id. A folder
// that cannot be read is left out, with an error in errors.
// keys: the official keys only (never this PC's developer key).
function listBundled(dir, keys, errors = []) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); }
  catch { return []; }
  const out = [];
  for (const id of names.sort()) {
    if (!isUsableId(id)) continue;
    try {
      const info = format.readFolder(path.join(dir, id), keys);
      if (info.manifest.id !== id) throw new format.ModError(`its manifest says id "${info.manifest.id}"`);
      out.push({ id, dir: path.join(dir, id), info, contentHash: contentHash(info) });
    } catch (err) {
      errors.push(`${id}: ${err.message}`);
    }
  }
  return out;
}

function renameRetrySync(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (err) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      const until = Date.now() + 100 * (i + 1);
      while (Date.now() < until) { /* short wait for a virus scanner or indexer */ }
    }
  }
}

// Writes a mod (format.readFolder's info, read from fromDir) to toDir: only
// manifest.json, the files it names, its data folder and signature.txt. Into a temporary
// folder first; an existing toDir is replaced only once the copy is whole.
function writeMod(info, fromDir, toDir) {
  const parent = path.dirname(toDir);
  fs.mkdirSync(parent, { recursive: true });
  const stamp = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
  const temp = path.join(parent, `.seeding-${path.basename(toDir)}-${stamp}`);
  const backup = path.join(parent, `.${path.basename(toDir)}.bak-${stamp}`);
  fs.mkdirSync(temp);
  let backedUp = false;
  try {
    fs.writeFileSync(path.join(temp, format.MANIFEST), fs.readFileSync(path.join(fromDir, format.MANIFEST)), { flag: 'wx' });
    for (const [name, data] of Object.entries(info.scripts)) fs.writeFileSync(path.join(temp, name), data, { flag: 'wx' });
    if (info.data && info.manifest.data) {
      // The data folder (format 2 "data"): every file in it, as read and signed.
      fs.mkdirSync(path.join(temp, info.manifest.data));
      for (const [name, data] of Object.entries(info.data)) fs.writeFileSync(path.join(temp, info.manifest.data, name), data, { flag: 'wx' });
    }
    if (info.signature) fs.writeFileSync(path.join(temp, format.SIGNATURE), info.signature + '\n', { flag: 'wx' });
    if (fs.existsSync(toDir)) { renameRetrySync(toDir, backup); backedUp = true; }
    renameRetrySync(temp, toDir);
  } catch (err) {
    try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }); } catch {}
    if (backedUp) { try { renameRetrySync(backup, toDir); } catch {} }
    throw err;
  }
  if (backedUp) { try { fs.rmSync(backup, { recursive: true, force: true, maxRetries: 3 }); } catch {} }
}

// Puts the bundled mods in the mods folder (see the top of this file).
//   bundled: listBundled()'s result; state: scriptmods' state ({ mods,
//   builtins }), changed in place; legacyOff(id): true when an old setting
//   switched this mod's patches off.
// Returns [{ id, action, error? }], action one of added, updated, current,
// modified, deleted, restored (a system mod put back as bundled), error.
function seed({ bundled, modsDir, keys, state, legacyOff = () => false, removed = new Set() }) {
  state.mods = state.mods || {};
  state.builtins = state.builtins || {};
  state.indexed = state.indexed || {};
  const out = [];
  for (const b of bundled) {
    const { id } = b;
    const target = path.join(modsDir, id);
    if (isSystem(b)) { out.push(seedSystem(b, target, state, keys)); continue; }
    const rec = state.builtins[id] || null;
    const fromIndex = state.indexed[id] || null;
    // In the removed index: never put in (mod-index.js takes out a copy
    // that is already there).
    if (removed.has(id)) { out.push({ id, action: 'removed' }); continue; }
    const approve = enabledIfNew => {
      const e = state.mods[id] = state.mods[id] || { enabled: enabledIfNew, approvedHash: null, approvedSigned: false, approvedSigner: null };
      e.approvedHash = b.info.hash;
      e.approvedSigned = !!b.info.verified;
      e.approvedSigner = b.info.verified ? b.info.signer || 'official' : null;
      return e;
    };
    const firstOn = () => b.info.manifest.defaultEnabled && !legacyOff(id);
    try {
      if (!isDir(target)) {
        if ((rec && (rec.deleted || rec.seeded)) || fromIndex) {
          // Deleted by the player: never put back.
          if (rec && !rec.deleted) { rec.deleted = true; rec.modified = false; }
          if (!rec) state.builtins[id] = { seeded: null, deleted: true, modified: false };
          if (fromIndex) fromIndex.deleted = true;
          if (state.mods[id]) delete state.mods[id];
          out.push({ id, action: 'deleted' });
          continue;
        }
        writeMod(b.info, b.dir, target);
        approve(firstOn());
        state.builtins[id] = { seeded: b.contentHash, deleted: false, modified: false };
        out.push({ id, action: 'added' });
        continue;
      }
      let installed = null;
      try { installed = format.readFolder(target, keys); } catch {}
      const have = installed && installed.manifest.id === id ? contentHash(installed) : null;
      if (have === b.contentHash) {
        approve(firstOn());
        state.builtins[id] = { seeded: b.contentHash, deleted: false, modified: false };
        if (fromIndex) delete state.indexed[id];
        out.push({ id, action: 'current', info: installed });   // read already: scriptmods.js does not read it again
      } else if (have && fromIndex && !fromIndex.deleted && have === fromIndex.hash) {
        // The copy the mod index put there (a newer version than the app
        // bundled when it was installed): kept, unless the app now bundles
        // a newer version still. Its on/off and approval stay as they are.
        if (compareVersions(b.info.manifest.version, installed.manifest.version) > 0) {
          writeMod(b.info, b.dir, target);
          approve(firstOn());
          delete state.indexed[id];
          state.builtins[id] = { seeded: b.contentHash, deleted: false, modified: false };
          out.push({ id, action: 'updated' });
        } else {
          state.builtins[id] = { seeded: rec ? rec.seeded : null, deleted: false, modified: false };
          out.push({ id, action: 'index' });
        }
      } else if (have && rec && !rec.deleted && have === rec.seeded) {
        writeMod(b.info, b.dir, target);
        approve(firstOn());
        state.builtins[id] = { seeded: b.contentHash, deleted: false, modified: false };
        out.push({ id, action: 'updated' });
      } else {
        state.builtins[id] = { seeded: rec ? rec.seeded : null, deleted: false, modified: true };
        out.push({ id, action: 'modified' });
      }
    } catch (err) {
      out.push({ id, action: 'error', error: err.message });
    }
  }
  return out;
}

// A system mod: the bundled copy, always. Returns { id, action } (added:
// it was not there, restored: the copy there differed, current).
function seedSystem(b, target, state, keys) {
  const { id } = b;
  try {
    let action = 'current', info = null;
    if (!isDir(target)) action = 'added';
    else {
      let installed = null;
      try { installed = format.readFolder(target, keys); } catch {}
      if (!installed || installed.manifest.id !== id || contentHash(installed) !== b.contentHash) action = 'restored';
      else info = installed;
    }
    if (action !== 'current') writeMod(b.info, b.dir, target);
    state.mods[id] = { enabled: true, approvedHash: b.info.hash, approvedSigned: true, approvedSigner: 'official' };
    state.builtins[id] = { seeded: b.contentHash, deleted: false, modified: false };
    delete state.indexed[id];
    return { id, action, info };
  } catch (err) {
    return { id, action: 'error', error: err.message };
  }
}

// ---------------------------------------------------------------- the mod index
// Versions compared part by part as numbers ("1.10.0" > "1.9.2"); a part
// that is not a number compares as text, after the numbers. Returns -1, 0, 1.
function compareVersions(a, b) {
  const pa = String(a || '').split(/[.+-]/);
  const pb = String(b || '').split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] === undefined ? '0' : pa[i];
    const y = pb[i] === undefined ? '0' : pb[i];
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) { const d = Number(x) - Number(y); if (d) return d > 0 ? 1 : -1; continue; }
    if (nx !== ny) return nx ? -1 : 1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

// Whether the player deleted this mod (bundled or from the index): the
// index then never downloads it again on its own, only when the player asks.
function isDeclined(state, id) {
  const b = state.builtins && state.builtins[id];
  const x = state.indexed && state.indexed[id];
  return !!(b && b.deleted) || !!(x && x.deleted);
}

// An index mod the app put in the mods folder and that is gone now (deleted
// outside the app) counts as deleted by the player. Bundled ones are seed()'s.
function noteMissingIndexed(state, modsDir, bundledIds = new Set()) {
  const out = [];
  for (const [id, x] of Object.entries(state.indexed || {})) {
    if (x.deleted || bundledIds.has(id) || isDir(path.join(modsDir, id))) continue;
    x.deleted = true;
    if (state.mods && state.mods[id]) delete state.mods[id];
    out.push(id);
  }
  return out;
}

// Puts a mod from the index into the mods folder. info: format.readFolder()
// of the downloaded, unpacked package in fromDir, which must verify with
// the trusted keys (only Verified mods come from the index). The copy is
// made the way bundled mods are (writeMod: a temporary folder first) and
// read back. A mod that was installed keeps its on/off (a mod the player
// switched off stays off); a new one is on if its manifest says
// defaultEnabled. Like a bundled mod, it counts as approved in the form the
// index ships it. Returns { id, replaced }.
function installFromIndex({ info, fromDir, modsDir, state, keys }) {
  const id = info && info.manifest && info.manifest.id;
  if (!isUsableId(id)) throw new format.ModError('Not a mod id the mods folder can hold.');
  // Signed with the official key: never this PC's own developer key.
  if (!info.verified || info.signer !== 'official') throw new format.ModError('Only Verified mods are installed from the mod index.');
  const gameCode = format.gameCodeProblem(info);
  if (gameCode) throw new format.ModError(gameCode);
  state.mods = state.mods || {};
  state.builtins = state.builtins || {};
  state.indexed = state.indexed || {};
  const target = path.join(modsDir, id);
  const replaced = isDir(target);
  writeMod(info, fromDir, target);
  const back = format.readFolder(target, keys);
  if (back.hash !== info.hash || !back.verified || back.signer !== 'official') throw new format.ModError('The installed copy does not match the download.');
  const was = state.mods[id];
  state.mods[id] = { enabled: was ? was.enabled === true : !!info.manifest.defaultEnabled, approvedHash: info.hash, approvedSigned: true, approvedSigner: 'official' };
  state.indexed[id] = { version: info.manifest.version, hash: contentHash(back), deleted: false };
  if (state.builtins[id]) { state.builtins[id].deleted = false; state.builtins[id].modified = false; }
  return { id, replaced };
}

// Takes a mod out of the mods folder because its id is in the removed
// index. The removed index keeps it out for good; a bundled one is also
// marked deleted, so it stays out even if the cached removed index is lost.
function removeForIndex({ id, modsDir, state }) {
  if (!isUsableId(id)) return false;
  const target = path.join(modsDir, id);
  if (path.dirname(target) !== path.resolve(modsDir)) return false;
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 });
  if (state.mods) delete state.mods[id];
  if (state.indexed) delete state.indexed[id];
  // Also not put back if the cached removed index were lost.
  if (state.builtins && state.builtins[id]) { state.builtins[id].deleted = true; state.builtins[id].modified = false; }
  return true;
}

// The one-time move of userData\scriptmods\<id>\ (older versions) into the
// mods folder. Every mod folder is copied first; the old folder is removed
// only when all of them were copied. A mod whose id is already in the mods
// folder (or reserved there) is not copied, and the old folder then stays.
// Returns null when there is no old folder, else { moved, kept, errors, removed }.
function moveOldMods(oldDir, newDir) {
  if (!isDir(oldDir)) return null;
  const result = { moved: [], kept: [], errors: [], removed: false };
  let entries = [];
  try { entries = fs.readdirSync(oldDir, { withFileTypes: true }); }
  catch (err) { result.errors.push(err.message); return result; }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;     // install leftovers
    const from = path.join(oldDir, e.name);
    const to = path.join(newDir, e.name);
    if (!isUsableId(e.name)) { result.kept.push(e.name); result.errors.push(`${e.name}: not a mod id the mods folder can hold`); continue; }
    if (fs.existsSync(to)) { result.kept.push(e.name); result.errors.push(`${e.name}: the mods folder already has one`); continue; }
    const temp = path.join(newDir, `.moving-${e.name}-${crypto.randomBytes(3).toString('hex')}`);
    try {
      fs.mkdirSync(newDir, { recursive: true });
      fs.cpSync(from, temp, { recursive: true, errorOnExist: true, force: false, dereference: false });
      renameRetrySync(temp, to);
      result.moved.push(e.name);
    } catch (err) {
      try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
      result.kept.push(e.name);
      result.errors.push(`${e.name}: ${err.message}`);
    }
  }
  if (!result.errors.length) {
    try { fs.rmSync(oldDir, { recursive: true, force: true, maxRetries: 3 }); result.removed = true; }
    catch (err) { result.errors.push(`removing ${oldDir}: ${err.message}`); }
  }
  return result;
}

module.exports = {
  RESERVED, LEGACY_SETTINGS, isUsableId, contentHash, isSystem, listBundled, writeMod, seed, moveOldMods,
  compareVersions, isDeclined, noteMissingIndexed, installFromIndex, removeForIndex,
};
