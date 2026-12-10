'use strict';
/* lazy-state: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   game_web_app.js publishes each state change to about 26 listeners with a
   full copy of the game's state, which none of them reads from the message
   (they ask for what they need). The copy is made the first time something
   reads it, from the same state. Defined in the same order as the game's
   object literal, so its keys list the same.

   Moved word for word from src/game-patches.js (LS_FIND / LS_REPLACE). */
const { OFF, lines } = require('../patch-helpers.js');

const LS_FIND = lines(
  '        var payload = {',
  "          reason: String(reason || 'state'),",
  '          snapshot: window.Browserlands.state.snapshot()',
  '        };',
);
const LS_REPLACE = lines(
  `        var payload;`,
  `        if (${OFF('lazyState')}) payload = {`,
  "          reason: String(reason || 'state'),",
  '          snapshot: window.Browserlands.state.snapshot()',
  '        };',
  '        else {',
  "          payload = { reason: String(reason || 'state') };",
  '          (function (api, target) {',
  '            var value, made = false;',
  "            Object.defineProperty(target, 'snapshot', { enumerable: true, configurable: true,",
  '              get: function () { if (!made) { made = true; value = api.snapshot(); } return value; },',
  '              set: function (next) { made = true; value = next; } });',
  '          })(window.Browserlands.state, payload);',
  '        }',
);

module.exports = [
  { id: 'lazy-state', file: 'game_web_app.js', edits: [{ find: LS_FIND, replace: LS_REPLACE }] },
];
