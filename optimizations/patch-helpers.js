'use strict';
/* Helpers for the optimizations' patches.src.js files (read only by
   scripts/build-optimizations.js, which turns each into patches.json; not
   shipped in the app).

   OFF(part): the check every patch makes before its own code. True when
   window.__asciilandsPerfOff[offKey] (or .all) is set; then the game's own
   code runs. The app never sets it (every optimization is always on); it
   stays so the patches are unchanged and can be compared by hand. part is
   the optimization's manifest "offKey".
   lines(...): the lines joined with "\n", to write a find or replace text
   line by line, word for word as in the game's script. */
const OFF = part => `(globalThis.__asciilandsPerfOff&&(globalThis.__asciilandsPerfOff.all||globalThis.__asciilandsPerfOff.${part}))`;
const lines = (...l) => l.join('\n');

module.exports = { OFF, lines };
