'use strict';
/* Where the app's folders are.

   Everything the app writes lives in Electron's profile folder (userData,
   normally %APPDATA%\Asciilands Desktop Stable, or --user-data-dir=...;
   identity.js): settings.json, logins and caches. Optional local extras
   may keep their own files in extras\ there. The one exception is the game
   account shared with the modloader build, in %APPDATA%\Asciiwraps Shared
   (shared-account.js).

   boot.js (or main.js) sets userData before this file is required, so the
   folders below follow it. */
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
