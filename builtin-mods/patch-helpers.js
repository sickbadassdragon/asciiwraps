'use strict';
/* Helpers for the bundled mods' patches.src.js files (read only by
   scripts/build-builtin-mods.js, which turns each into patches.json; not
   shipped in the app).

   OFF(part): the check every patch makes before its own code. True when the
   app has switched that part off at run time (the mod turned off in
   Configure: window.__asciilandsPerfOff[offKey], or .all); then the game's
   own code runs. part is the mod's manifest "offKey".
   lines(...): the lines joined with "\n", to write a find or replace text
   line by line, word for word as in the game's script. */
const OFF = part => `(globalThis.__asciilandsPerfOff&&(globalThis.__asciilandsPerfOff.all||globalThis.__asciilandsPerfOff.${part}))`;
const lines = (...l) => l.join('\n');

module.exports = { OFF, lines };
