'use strict';
/* Where the app's folders are.

   Released app (a folder unzipped anywhere):
     Asciilands Desktop\Asciilands Desktop.exe
     Asciilands Desktop\themes\     one folder per theme
     Asciilands Desktop\mods\       your own custom.css, palette.json, assets
   Run from source (play.bat / npm start): the project's own themes\ and mods\.

   If the mods folder is missing and cannot be made beside the app (a folder
   without write access), %APPDATA%\Asciilands Desktop\mods is used instead.
   For testing, ASCIILANDS_THEMES_DIR and ASCIILANDS_MODS_DIR point
   elsewhere. Logins and settings are never here: they stay in the Electron
   profile (%APPDATA%\Asciilands Desktop). */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

// The folder the exe is in, or the project folder when run from source.
const appRoot = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');

function writable(dir) {
  try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
}
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function themesDir() {
  return process.env.ASCIILANDS_THEMES_DIR ? path.resolve(process.env.ASCIILANDS_THEMES_DIR) : path.join(appRoot, 'themes');
}

function modsDir() {
  if (process.env.ASCIILANDS_MODS_DIR) return path.resolve(process.env.ASCIILANDS_MODS_DIR);
  const beside = path.join(appRoot, 'mods');
  if (isDir(beside) || writable(appRoot)) return beside;
  return path.join(app.getPath('userData'), 'mods');
}

module.exports = { appRoot, themesDir: themesDir(), modsDir: modsDir() };
