'use strict';
/* key-handlers: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/game-menu.js "key-state": four handlers (rest key, camera zoom
   keys, mouse wheel, the menu's main key handler) read the whole game state
   to learn whether the game is connected. They ask for that one field.
   "key-dialog": the main key handler searched the whole page for an open
   trade dialog on every key event, held-key repeats included. It looks the
   two dialogs up by id and by class instead. */
const { OFF } = require('../patch-helpers.js');

const off = OFF('keyChecks');
const state = `bridge.state.snapshot(${off}?undefined:['connected']).connected`;
// The first open one of #direct-trade-dialog and .trade-ask-dialog in page
// order, or null: what the game's selector search returns.
const dialog = `(${off}?document.querySelector('.trade-ask-dialog[open],#direct-trade-dialog[open]'):((d,c)=>{d=d&&d.hasAttribute('open')?d:null;for(let i=0;i<c.length;i++)if(c[i].hasAttribute('open'))return d&&d!==c[i]&&(d.compareDocumentPosition(c[i])&4)?d:c[i];return d;})(document.getElementById('direct-trade-dialog'),document.getElementsByClassName('trade-ask-dialog')))`;

module.exports = [
  {
    id: 'key-state',
    file: 'browserlands/game-menu.js',
    edits: [
      // With the line after it: the closing menu's mouse hint has the same check (once per close, left alone).
      { find: 'if (!bridge.state.snapshot().connected) return;\n      ev.preventDefault(); toggleRest();', replace: `if (!${state}) return;\n      ev.preventDefault(); toggleRest();` },
      { find: '!menu.hidden || !bridge.state.snapshot().connected || window.akZoneTransferActive ||', replace: `!menu.hidden || !${state} || window.akZoneTransferActive ||` },
      { find: '!menu.hidden||!bridge.state.snapshot().connected||window.akZoneTransferActive||', replace: `!menu.hidden||!${state}||window.akZoneTransferActive||` },
      { find: 'if ((!bridge.state.snapshot().connected && menu.hidden) || window.akZoneTransferActive) return;', replace: `if ((!${state} && menu.hidden) || window.akZoneTransferActive) return;` },
    ],
  },
  {
    id: 'key-dialog',
    file: 'browserlands/game-menu.js',
    edits: [{
      find: "||document.querySelector('.trade-ask-dialog[open],#direct-trade-dialog[open]') ||",
      replace: `||${dialog} ||`,
    }],
  },
];
