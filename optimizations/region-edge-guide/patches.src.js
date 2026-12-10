'use strict';
/* region-edge-guide: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/zone-boundary.js "zone-rect": the region-edge guide asked the
   canvas for its position every frame; it uses the game's own cached copy
   (akCanvasRect), as the rest of the game does.

   Moved from src/game-patches.js ("zone-rect") with one change: its off key
   is its own, "zoneRect" (it was "timers", shared with game-menu's
   menu-refresh, so turning one mod off would have stopped the other's code). */
const { OFF } = require('../patch-helpers.js');

module.exports = [
  {
    id: 'zone-rect',
    file: 'browserlands/zone-boundary.js',
    edits: [{
      find: 'const rect=canvas.getBoundingClientRect();',
      replace: `const rect=(!${OFF('zoneRect')}&&typeof root.akCanvasRect==='function'&&root.akCanvasRect())||canvas.getBoundingClientRect();`,
    }],
  },
];
