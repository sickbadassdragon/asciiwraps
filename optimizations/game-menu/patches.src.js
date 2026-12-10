'use strict';
/* game-menu: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   "menu-close"   game_web_app.js: closing the game menu ran seven window
                  closers. One whose window is already closed and hidden (and
                  whose refresh would only hide it again) is skipped. The town
                  and settings closers always run.
   "menu-focus"   browserlands/game-menu.js: after the menu closes, giving the
                  focus back waits for the next frame.
   "menu-refresh" browserlands/game-menu.js: the refresh every 150 ms wrote
                  the cursor hint again each time; it is written only when
                  the pointer lock changes. (The Use and Rest buttons were
                  part of this until the game rebuilt them only on change
                  itself.)
   offKeys "menuClose" (menu-close, menu-focus) and "timers" (menu-refresh):
   set, the game's own code runs.

   Moved word for word from src/game-patches.js (MC_*, MF_*, MN_*). */
const { OFF, lines } = require('../patch-helpers.js');

// ---------------------------------------------------------------- game_web_app.js
// Close menus: a closer is skipped only when its window's flag is off and its
// element is already hidden, so all it would do is hide it again (and sync the
// backdrop, which the always-run closers at the end do).
const MC_FIND = lines(
  '              closeInventoryModal(); closeBuildModal(); closeStationCraftModal();',
  '              closeGovernanceModal(); closeTravelModal(); closeMarketModal(); closeSettingsModal();',
);
const hiddenEl = id => `(function(n){return !n||n.hidden;})(document.getElementById('${id}'))`;
const MC_REPLACE = lines(
  `              if (${OFF('menuClose')}) { closeInventoryModal(); closeBuildModal(); closeStationCraftModal(); }`,
  '              else {',
  `                if (ak_uiState.inventoryOpen || !${hiddenEl('inventory-panel')} || !${hiddenEl('inventory-modal')}) closeInventoryModal();`,
  `                if (ak_uiState.buildOpen || !${hiddenEl('build-modal')}) closeBuildModal();`,
  `                if (ak_uiState.stationCraftOpen || ak_uiState.stationCraftType !== '' || !${hiddenEl('station-craft-modal')}) closeStationCraftModal();`,
  '              }',
  `              closeGovernanceModal();`,
  `              if (${OFF('menuClose')} || ak_uiState.travelOpen || !${hiddenEl('travel-modal')}) closeTravelModal();`,
  `              if (${OFF('menuClose')} || ak_uiState.marketOpen) closeMarketModal();`,
  '              closeSettingsModal();',
);

// ---------------------------------------------------------------- game-menu.js
const MF_FIND = lines(
  '      if (previousFocus && previousFocus !== document.body && previousFocus.isConnected && !menu.contains(previousFocus)) previousFocus.focus();',
  '      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();',
);
const MF_REPLACE = lines(
  `      if (${OFF('menuClose')}) {`,
  MF_FIND,
  '      } else {',
  // In the next frame, unless the menu has opened again by then.
  '        const back = previousFocus;',
  '        requestAnimationFrame(() => {',
  '          if (!menu.hidden) return;',
  '          if (back && back !== document.body && back.isConnected && !menu.contains(back)) back.focus();',
  '          else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();',
  '        });',
  '      }',
);

// The cursor hint: written when the pointer lock changes.
const MN_FIND = "      if (note) note.innerHTML = document.pointerLockElement ? '<span><kbd>Tab / Esc</kbd> release cursor</span><span><kbd>Alt</kbd> hold cursor</span>' : '<span>Click world to look</span><span><kbd>Alt</kbd> cursor</span>';";
const MN_REPLACE = lines(
  `      const noteLock = !!document.pointerLockElement, noteKeep = !!note && !${OFF('timers')} && note.__asciilandsLock === noteLock && note.childNodes.length === 2;`,
  '      if (note && !noteKeep) note.__asciilandsLock = noteLock;',
  '      if (note && !noteKeep) note.innerHTML = document.pointerLockElement ? \'<span><kbd>Tab / Esc</kbd> release cursor</span><span><kbd>Alt</kbd> hold cursor</span>\' : \'<span>Click world to look</span><span><kbd>Alt</kbd> cursor</span>\';',
);

module.exports = [
  { id: 'menu-close', file: 'game_web_app.js', edits: [{ find: MC_FIND, replace: MC_REPLACE }] },
  { id: 'menu-focus', file: 'browserlands/game-menu.js', edits: [{ find: MF_FIND, replace: MF_REPLACE }] },
  {
    id: 'menu-refresh',
    file: 'browserlands/game-menu.js',
    edits: [
      { find: MN_FIND, replace: MN_REPLACE },
    ],
  },
];
