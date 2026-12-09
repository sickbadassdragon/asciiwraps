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
   without the approval question. */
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
// (instantPanels) for instant-panels. Every bundled mod that is not
// experimental is listed (scripts/builtin-mods-tests.js checks it).
const LEGACY_SETTINGS = {
  'discovery-sync': 'gamePatches',
  'forge-screen': 'gamePatches',
  'game-menu': 'gamePatches',
  'ground-wear': 'gamePatches',
  'hud-updates': 'gamePatches',
  'instant-panels': 'instantPanels',
  'interior-view': 'gamePatches',
  'lazy-state': 'gamePatches',
  'paint-containment': 'gamePatches',
  'region-crossing': 'gamePatches',
  'region-edge-guide': 'gamePatches',
  'structure-updates': 'gamePatches',
  'world-effects': 'gamePatches',
};

const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const contentHash = info => format.sha256(info.hash + '\n' + (info.signature || ''));

// The bundled mods: [{ id, dir, info, contentHash }], sorted by id. A folder
// that cannot be read is left out, with an error in errors.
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
// modified, deleted, error.
function seed({ bundled, modsDir, keys, state, legacyOff = () => false }) {
  state.mods = state.mods || {};
  state.builtins = state.builtins || {};
  const out = [];
  for (const b of bundled) {
    const { id } = b;
    const target = path.join(modsDir, id);
    const rec = state.builtins[id] || null;
    const approve = enabledIfNew => {
      const e = state.mods[id] = state.mods[id] || { enabled: enabledIfNew, approvedHash: null, approvedSigned: false };
      e.approvedHash = b.info.hash;
      e.approvedSigned = !!b.info.verified;
      return e;
    };
    const firstOn = () => b.info.manifest.defaultEnabled && !legacyOff(id);
    try {
      if (!isDir(target)) {
        if (rec && (rec.deleted || rec.seeded)) {
          // Deleted by the player: never put back.
          if (!rec.deleted) { rec.deleted = true; rec.modified = false; }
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
        out.push({ id, action: 'current' });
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

module.exports = { RESERVED, LEGACY_SETTINGS, isUsableId, contentHash, listBundled, writeMod, seed, moveOldMods };
