'use strict';
/* game-menu: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   "menu-close"   game_web_app.js: closing the game menu ran seven window
                  closers. One whose window is already closed and hidden (and
                  whose refresh would only hide it again) is skipped. The town
                  and settings closers always run.
   "menu-focus"   browserlands/game-menu.js: after the menu closes, giving the
                  focus back waits for the next frame.
   "menu-refresh" browserlands/game-menu.js: the refresh every 150 ms rebuilt
                  the Use and Rest buttons and the cursor hint; they are
                  rebuilt only when what they show changes.
   offKeys "menuClose" (menu-close, menu-focus) and "timers" (menu-refresh):
   set, the game's own code runs.

   Moved word for word from src/game-patches.js (MC_*, MF_*, MU_*, MR_*, MS_*, MN_*). */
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

// The Use button: rebuilt when its target, label or hold progress changes.
const MU_FIND = lines(
  "      use.hidden=!target||target.kind==='offer';use.replaceChildren();",
  "      if(target){const key=document.createElement('kbd');key.textContent='F';",
  '        // Work held on F (target.progress above 0) shows as a ring round the key cap.',
  "        use.append(target.progress>0?window.BrowserlandsHoldRing.wrap(key,target.progress):key,document.createTextNode(' '+target.label));}",
);
const MU_REPLACE = lines(
  "      use.hidden=!target||target.kind==='offer';",
  `      const useSig=target?(target.progress>0?'r'+target.progress:'k')+'|'+target.label:'',useKeep=!${OFF('timers')}&&use.__asciilandsSig===useSig&&use.childNodes.length===(target?2:0);`,
  '      if(!useKeep){use.__asciilandsSig=useSig;use.replaceChildren();',
  "      if(target){const key=document.createElement('kbd');key.textContent='F';",
  '        // Work held on F (target.progress above 0) shows as a ring round the key cap.',
  "        use.append(target.progress>0?window.BrowserlandsHoldRing.wrap(key,target.progress):key,document.createTextNode(' '+target.label));}}",
);
// The Rest button: rebuilt when resting starts or stops or its numbers change.
const MR_FIND = lines(
  '      rest.replaceChildren();',
  "      const restKey = document.createElement('kbd'); restKey.textContent = 'Z';",
  '      if (resting) {',
  "        const pips = document.createElement('span'); pips.className = 'rest-cozy';",
  "        pips.textContent = '●'.repeat(resting.cozy) + '○'.repeat(Math.max(0, resting.max - resting.cozy));",
  "        rest.append(restKey, document.createTextNode(' Stand up, Cozy '), pips, document.createTextNode(' +' + resting.health_per_sec + ' HP/s'));",
);
const MR_REPLACE = lines(
  `      const restSig = resting ? [resting.cozy, resting.max, resting.health_per_sec].join('|') : '-', restKeep = !${OFF('timers')} && rest.__asciilandsSig === restSig && rest.childNodes.length === (resting ? 4 : 2);`,
  '      if (!restKeep) { rest.__asciilandsSig = restSig; rest.replaceChildren(); }',
  "      const restKey = document.createElement('kbd'); restKey.textContent = 'Z';",
  '      if (resting) {',
  "        const pips = document.createElement('span'); pips.className = 'rest-cozy';",
  "        pips.textContent = '●'.repeat(resting.cozy) + '○'.repeat(Math.max(0, resting.max - resting.cozy));",
  "        if (!restKeep) rest.append(restKey, document.createTextNode(' Stand up, Cozy '), pips, document.createTextNode(' +' + resting.health_per_sec + ' HP/s'));",
);
const MS_FIND = "        rest.append(restKey, document.createTextNode(' Sit and rest'));";
const MS_REPLACE = "        if (!restKeep) rest.append(restKey, document.createTextNode(' Sit and rest'));";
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
      { find: MU_FIND, replace: MU_REPLACE },
      { find: MR_FIND, replace: MR_REPLACE },
      { find: MS_FIND, replace: MS_REPLACE },
      { find: MN_FIND, replace: MN_REPLACE },
    ],
  },
];
