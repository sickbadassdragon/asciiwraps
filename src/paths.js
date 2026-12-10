'use strict';
/* Where the app's folders are.

   Everything the app writes lives in Electron's profile folder (userData,
   normally %APPDATA%\Asciilands Desktop, or --user-data-dir=...):
   settings.json, logins and caches. Optional local extras may keep their
   own files in extras\ there.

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
  // A folder the optional local extras may keep their own files in.
  extrasDir: path.join(userData, 'extras'),
};
