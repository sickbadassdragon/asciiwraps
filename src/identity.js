'use strict';
/* This app's own identity on the PC, so that it and the modloader build
   (asciiwraps-experimental, its own app with the same product name) can be
   installed and run side by side without one breaking the other
   (docs/side-by-side.md).

   What is this app's own:
   - Its profile folder (Electron's userData; Chromium's profile with the
     logins, settings.json, update\): %APPDATA%\Asciilands Desktop Stable.
     Until 2.2.1 it was %APPDATA%\Asciilands Desktop, which the modloader
     build also uses. Two apps cannot share one profile: Chromium locks it,
     the single-instance lock is kept there (so one app's window closed the
     other at start), and the code updates (update\code\) would be the other
     app's to find. The first start of this version copies the old folder
     (migrate, below) and never changes or deletes it: the modloader may
     still be using it.
   - Its AppUserModelID (taskbar group, pinned icon, notifications): the
     appId, which is also what its installer gives its shortcuts. Without
     it Electron makes one from the product name, the same for both apps.
   Kept as it was, so existing installs keep their place: the appId (the
   installer's GUID, so an update finds and replaces this install and its
   Apps & features entry), the install folder, the exe name, the shortcut
   and uninstall names.

   The account the game is signed in with is shared with the other app
   through shared-account.js, not through the profile.

   Plain Node (no Electron here); boot.js calls apply() with Electron's app
   before anything else, main.js again when started without boot.js. Never
   throws out of apply(). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APP_ID = 'io.github.sickbadassdragon.asciiwraps';   // package.json build.appId
const USER_DATA_NAME = 'Asciilands Desktop Stable';
const LEGACY_USER_DATA_NAME = 'Asciilands Desktop';
const MIGRATED_FILE = 'migrated-from.json';

// Not copied from the old folder (top level, any case): caches Chromium
// rebuilds, lock files, crash reports, this app's old updater folder (a
// code update or download from there must never run from here; the updater
// starts fresh), and the modloader build's own folders and files (its
// themes, mods, sounds, caches and its device key stay its own).
const SKIP_TOP = new Set([
  'cache', 'code cache', 'gpucache', 'dawncache', 'dawngraphitecache', 'dawnwebgpucache', 'grshadercache',
  'graphitedawncache', 'shadercache', 'component_crx_cache', 'extensions_crx_cache', 'crashpad', 'blob_storage',
  'singletonlock', 'singletoncookie', 'singletonsocket', 'lockfile',
  'update',
  'themes', 'mods', 'sounds', 'loader-update', 'mod-index', 'mod-storage', 'far-buildings', 'recolor-cache',
  'scriptmods', 'scriptmods.json', 'share-inbox.json', 'device-signing-key.json',
]);
const MAX_COPY_BYTES = 2 * 1024 * 1024 * 1024;   // a sanity limit; a game profile is a few MB

const argValue = (argv, name) => {
  const a = (argv || []).find(x => typeof x === 'string' && x.startsWith(name + '='));
  return a ? a.slice(name.length + 1) : null;
};

// Which profile folder: an updater test build's own (its package.json), the
// one given with --user-data-dir=..., else %APPDATA%\Asciilands Desktop Stable.
// legacy: the folder to copy from on the first start (only for the default).
// (An updater test build may give a scratch folder for %APPDATA% instead:
// apply()'s testAppData.)
function choose({ appData, argv = [], testUserData = null }) {
  if (testUserData && path.isAbsolute(testUserData)) return { userData: testUserData, reason: 'test', legacy: null };
  const arg = argValue(argv, '--user-data-dir');
  if (arg) return { userData: path.resolve(arg), reason: 'argument', legacy: null };
  return { userData: path.join(appData, USER_DATA_NAME), reason: 'default', legacy: path.join(appData, LEGACY_USER_DATA_NAME) };
}

// Copies the old profile folder to the new one once: only when the new one
// does not exist yet and the old one does. Into a temporary folder beside
// it first, renamed into place at the end, so a start that is cut off
// half-way leaves nothing (and the next start tries again). A file that
// cannot be read (held by the other app, as Chromium holds its LOCK files)
// is left out and counted. The old folder is only read.
// -> { done: true, files, bytes, failed, skipped } | { done: false, why }
function migrate({ from, to, version = '', now = () => new Date(), fsys = fs }) {
  try {
    if (!from || !to || path.resolve(from).toLowerCase() === path.resolve(to).toLowerCase()) return { done: false, why: 'no other folder' };
    if (fsys.existsSync(to)) return { done: false, why: 'already there' };
    let st;
    try { st = fsys.statSync(from); } catch { return { done: false, why: 'nothing to copy' }; }
    if (!st.isDirectory()) return { done: false, why: 'nothing to copy' };
    const temp = `${to}.migrating-${crypto.randomBytes(4).toString('hex')}`;
    const counts = { files: 0, bytes: 0, failed: 0, skipped: 0 };
    const copy = (src, dst, top) => {
      fsys.mkdirSync(dst, { recursive: true });
      let entries = [];
      try { entries = fsys.readdirSync(src, { withFileTypes: true }); } catch { counts.failed++; return; }
      for (const e of entries) {
        if (top && SKIP_TOP.has(e.name.toLowerCase())) { counts.skipped++; continue; }
        if (e.name.toLowerCase().includes('.migrating-')) { counts.skipped++; continue; }
        const s = path.join(src, e.name);
        const d = path.join(dst, e.name);
        if (e.isDirectory()) copy(s, d, false);
        else if (e.isFile()) {
          try {
            const size = fsys.statSync(s).size;
            if (counts.bytes + size > MAX_COPY_BYTES) { counts.skipped++; continue; }
            fsys.copyFileSync(s, d);
            counts.files++; counts.bytes += size;
          } catch { counts.failed++; }
        } else counts.skipped++;    // links and the like
      }
    };
    try {
      copy(from, temp, true);
      fsys.writeFileSync(path.join(temp, MIGRATED_FILE), JSON.stringify({
        from, at: now().toISOString(), version, files: counts.files, bytes: counts.bytes, failed: counts.failed,
      }, null, 2));
      fsys.renameSync(temp, to);
    } catch (err) {
      try { fsys.rmSync(temp, { recursive: true, force: true }); } catch {}
      if (fsys.existsSync(to)) return { done: false, why: 'already there' };    // another start of the app was first
      return { done: false, why: `the copy failed: ${err && (err.code || err.message) || err}` };
    }
    return { done: true, ...counts };
  } catch (err) {
    return { done: false, why: `the copy failed: ${err && (err.code || err.message) || err}` };
  }
}

// Sets everything up with Electron's app (before it is ready): the profile
// folder (userData and sessionData), the copy from the old folder, the
// AppUserModelID. Returns { userData, reason, migration, appId }.
function apply({ app, argv = process.argv, testUserData = null, testAppData = null, version = '', log = () => {} }) {
  let chosen = null;
  try { chosen = choose({ appData: testAppData && path.isAbsolute(testAppData) ? testAppData : app.getPath('appData'), argv, testUserData }); }
  catch (err) { log(`identity: could not choose the profile folder (${err && err.message || err}); Electron's own is used`); }
  let migration = null;
  if (chosen && chosen.legacy) {
    migration = migrate({ from: chosen.legacy, to: chosen.userData, version });
    if (migration.done) log(`identity: copied ${migration.files} files (${Math.round(migration.bytes / 1024)} KB) from ${chosen.legacy} to ${chosen.userData}; ${migration.failed} could not be read, ${migration.skipped} left out; the old folder is unchanged`);
    else if (migration.why !== 'already there' && migration.why !== 'nothing to copy') log(`identity: nothing copied from ${chosen.legacy}: ${migration.why}`);
  }
  if (chosen) {
    try { app.setPath('userData', chosen.userData); } catch (err) { log(`identity: userData not set: ${err && err.message || err}`); }
    try { app.setPath('sessionData', chosen.userData); } catch {}
  }
  try { if (typeof app.setAppUserModelId === 'function') app.setAppUserModelId(APP_ID); } catch {}
  let userData = chosen ? chosen.userData : null;
  try { userData = app.getPath('userData'); } catch {}
  return { userData, reason: chosen ? chosen.reason : 'electron', migration, appId: APP_ID };
}

module.exports = { APP_ID, USER_DATA_NAME, LEGACY_USER_DATA_NAME, MIGRATED_FILE, SKIP_TOP, choose, migrate, apply };
