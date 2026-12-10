'use strict';
/* One-time copy of the data older versions kept beside the exe.

   Up to 1.2 the released app kept themes\, mods\ and sounds\ in its own
   folder. Now everything lives in userData (paths.js). On the first start of
   the released app, each of those folders that exists beside the exe is
   copied into its userData equivalent:
     mods\     -> userData\mods     (custom.css, palette, overrides, active-theme.json)
     sounds\   -> userData\sounds   (installed sound packs)
     themes\   -> userData\themes   only the theme folders this build does not
                                    ship (resources\themes), i.e. ones the
                                    player installed
   A file that already exists in userData is never replaced. Nothing is ever
   deleted or moved: the old folders stay where they are.

   This version no longer has themes, mods or sound packs; the copy is kept
   so a player's files from those versions are not lost (an older build run
   with the same profile finds them).

   When it has run, userData\migration.json records what was copied, and it
   never runs again. Run from source (npm start) it does nothing: the
   project's own folders are not the player's data. Any error is logged and
   the app starts as normal. */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const paths = require('./paths.js');

const MARKER = 'migration.json';
const VERSION = 1;

const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const names = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

// Copies every file under from into to, skipping files already there.
// Returns the copied files, relative to from with "/".
function copyMissing(from, to, prefix, out, errors) {
  for (const entry of names(from)) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    const rel = prefix + entry.name;
    if (entry.isSymbolicLink()) continue;
    try {
      if (entry.isDirectory()) {
        fs.mkdirSync(dst, { recursive: true });
        copyMissing(src, dst, rel + '/', out, errors);
      } else if (entry.isFile()) {
        if (fs.existsSync(dst)) continue;
        fs.mkdirSync(to, { recursive: true });
        fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
        out.push(rel);
      }
    } catch (err) {
      errors.push(`${rel}: ${err.message}`);
    }
  }
  return out;
}

function migrate({ besideDir, bundledThemesDir, targets }) {
  const record = { version: VERSION, date: new Date().toISOString(), from: besideDir, copied: {}, skippedThemes: [], errors: [] };
  const shipped = new Set(names(bundledThemesDir).filter(e => e.isDirectory()).map(e => e.name.toLowerCase()));
  for (const kind of ['mods', 'sounds', 'themes']) {
    const from = path.join(besideDir, kind);
    if (!isDir(from)) continue;
    const to = targets[kind];
    const copied = [];
    if (kind === 'themes') {
      for (const entry of names(from)) {
        if (!entry.isDirectory()) continue;
        if (shipped.has(entry.name.toLowerCase())) { record.skippedThemes.push(entry.name); continue; }
        copyMissing(path.join(from, entry.name), path.join(to, entry.name), entry.name + '/', copied, record.errors);
      }
    } else {
      copyMissing(from, to, '', copied, record.errors);
    }
    record.copied[kind] = copied;
    if (copied.length) console.log(`migrate: copied ${copied.length} file(s) from ${from} to ${to}`);
  }
  return record;
}

function run() {
  if (!app.isPackaged) return null;
  const marker = path.join(paths.userData, MARKER);
  if (fs.existsSync(marker)) return null;
  try {
    const record = migrate({
      besideDir: path.dirname(process.execPath),
      bundledThemesDir: paths.bundledThemesDir,
      targets: { mods: paths.modsDir, sounds: paths.soundsDir, themes: paths.themesDir },
    });
    for (const e of record.errors) console.error('migrate: could not copy', e);
    fs.mkdirSync(paths.userData, { recursive: true });
    fs.writeFileSync(marker, JSON.stringify(record, null, 2) + '\n');
    return record;
  } catch (err) {
    console.error('migrate: failed:', err && err.stack || err);
    return null;
  }
}

module.exports = { run, migrate, MARKER };
