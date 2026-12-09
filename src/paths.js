'use strict';
/* Where the app's folders are.

   Released app (a folder unzipped anywhere):
     Asciilands Desktop\Asciilands Desktop.exe
     Asciilands Desktop\themes\     one folder per theme
     Asciilands Desktop\mods\       your own custom.css, palette.json, assets
     Asciilands Desktop\sounds\     one folder per sound pack
   Run from source (play.bat / npm start): the project's own themes\, mods\
   and sounds\.

   The mods and sounds folders beside the app are used only when the app can
   write there (it must, to save the theme choice and custom.css, and to
   install sound packs). If it cannot (a folder without write access, a
   read-only copy), %APPDATA%\Asciilands Desktop\mods (\sounds) is used
   instead; the Mods menu opens the one in use. For testing,
   ASCIILANDS_THEMES_DIR, ASCIILANDS_MODS_DIR and ASCIILANDS_SOUNDS_DIR point
   elsewhere. Logins and settings are never here: they stay in the Electron
   profile (%APPDATA%\Asciilands Desktop). */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

// The folder the exe is in, or the project folder when run from source.
const appRoot = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');

// Whether a file can really be made in dir. (fs.access with W_OK only reads
// the read-only attribute on Windows, not the folder's permissions.)
function writable(dir) {
  const probe = path.join(dir, `.asciiwraps-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function themesDir() {
  return process.env.ASCIILANDS_THEMES_DIR ? path.resolve(process.env.ASCIILANDS_THEMES_DIR) : path.join(appRoot, 'themes');
}

function modsDir() {
  if (process.env.ASCIILANDS_MODS_DIR) return { dir: path.resolve(process.env.ASCIILANDS_MODS_DIR), fallback: false };
  // The single-file (portable) app unpacks itself to a new temporary folder on every start, so a
  // mods folder there would be emptied each time: it keeps its mods folder in the profile instead.
  if (process.env.PORTABLE_EXECUTABLE_DIR) return { dir: path.join(app.getPath('userData'), 'mods'), fallback: true };
  const beside = path.join(appRoot, 'mods');
  if (isDir(beside) ? writable(beside) : writable(appRoot)) return { dir: beside, fallback: false };
  const dir = path.join(app.getPath('userData'), 'mods');
  console.log(`paths: ${beside} cannot be written to; using ${dir}`);
  return { dir, fallback: true };
}

// Sound packs, one folder each (sounds\<id>\): beside the app like the mods
// folder, by the same rules.
function soundsDir() {
  if (process.env.ASCIILANDS_SOUNDS_DIR) return { dir: path.resolve(process.env.ASCIILANDS_SOUNDS_DIR), fallback: false };
  if (process.env.PORTABLE_EXECUTABLE_DIR) return { dir: path.join(app.getPath('userData'), 'sounds'), fallback: true };
  const beside = path.join(appRoot, 'sounds');
  if (isDir(beside) ? writable(beside) : writable(appRoot)) return { dir: beside, fallback: false };
  return { dir: path.join(app.getPath('userData'), 'sounds'), fallback: true };
}

// Where an installed theme goes: the themes folder when the app can write
// there, else (the single-file app, whose own folder is temporary, or a
// read-only folder) the mods folder's themes\, which is read as a themes
// folder of its own.
function themesInstallDir(themes, modsDirPath) {
  if (process.env.ASCIILANDS_THEMES_DIR) return themes;
  if (!process.env.PORTABLE_EXECUTABLE_DIR && (isDir(themes) ? writable(themes) : writable(appRoot))) return themes;
  return path.join(modsDirPath, 'themes');
}

const mods = modsDir();
const sounds = soundsDir();
const themes = themesDir();
module.exports = {
  appRoot, themesDir: themes, modsDir: mods.dir, modsDirIsFallback: mods.fallback,
  soundsDir: sounds.dir, soundsDirIsFallback: sounds.fallback,
  themesInstallDir: () => themesInstallDir(themes, mods.dir),
};
