'use strict';
/* Where the app's folders are.

   Everything the app writes lives in Electron's profile folder (userData,
   normally %APPDATA%\Asciilands Desktop, or --user-data-dir=...):
     themes\       installed themes, one folder per theme
     mods\         your own custom.css, palette.json, assets, active-theme.json
                   and per-theme overrides (mods\themes\<id>\...)
     sounds\       sound packs, one folder per pack
     scriptmods\   installed script mods, one folder per mod
   plus settings.json, logins and caches.

   The themes shipped with the app are read-only and read from
     <app>\resources\themes\   the released app
     <project>\themes\         run from source (play.bat / npm start)
   An installed theme with the same id takes their place.

   Nothing is kept beside the exe any more: older versions kept themes\, mods\
   and sounds\ there, and migrate.js copies those over once.

   For testing, ASCIILANDS_THEMES_DIR, ASCIILANDS_MODS_DIR and
   ASCIILANDS_SOUNDS_DIR point the installed themes, mods and sounds
   elsewhere.

   main.js sets userData from --user-data-dir before this file is required,
   so the folders below follow it. */
const { app } = require('electron');
const path = require('path');

// The folder the exe is in, or the project folder when run from source.
const appRoot = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
const userData = app.getPath('userData');

const fromEnv = (name, fallback) => (process.env[name] ? path.resolve(process.env[name]) : fallback);

const themesDir = fromEnv('ASCIILANDS_THEMES_DIR', path.join(userData, 'themes'));
const modsDir = fromEnv('ASCIILANDS_MODS_DIR', path.join(userData, 'mods'));
const soundsDir = fromEnv('ASCIILANDS_SOUNDS_DIR', path.join(userData, 'sounds'));
const scriptModsDir = path.join(userData, 'scriptmods');
const bundledThemesDir = app.isPackaged
  ? path.join(process.resourcesPath, 'themes')
  : path.join(__dirname, '..', 'themes');

module.exports = {
  appRoot, userData, themesDir, modsDir, soundsDir, scriptModsDir, bundledThemesDir,
  // Where an installed theme goes.
  themesInstallDir: () => themesDir,
};
