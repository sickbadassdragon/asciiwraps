'use strict';
/* Where the app's folders are.

   Everything the app writes lives in Electron's profile folder (userData,
   normally %APPDATA%\Asciilands Desktop, or --user-data-dir=...):
   settings.json, logins and caches.

   Older versions (up to 1.2) kept themes\, mods\ and sounds\ beside the
   exe; migrate.js copies those into userData once (themes\, mods\,
   sounds\ there), so a player's files are kept. This version does not read
   them; optional local extras may keep their own files in mods\.

   main.js sets userData from --user-data-dir before this file is required,
   so the folders below follow it. */
const { app } = require('electron');
const path = require('path');

// The folder the exe is in, or the project folder when run from source.
const appRoot = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
const userData = app.getPath('userData');

module.exports = {
  appRoot,
  userData,
  // Where migrate.js copies the older versions' folders to.
  themesDir: path.join(userData, 'themes'),
  modsDir: path.join(userData, 'mods'),
  soundsDir: path.join(userData, 'sounds'),
  // Older releases shipped their themes here; migrate.js skips those.
  bundledThemesDir: app.isPackaged ? path.join(process.resourcesPath, 'themes') : path.join(__dirname, '..', 'themes'),
};
