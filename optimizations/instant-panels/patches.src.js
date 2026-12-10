'use strict';
/* instant-panels: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   game_web_app.js, using a chest, crafting station or market stall. The game
   asks the server first (station_visit) and opens the window only on its
   answer. Two one-line hooks tell this optimization's page.js when that question has
   been sent and when its answer has been handled, after the game's own code
   in both places; page.js shows a "loading" copy of the game's menu window in
   between. Both hooks or neither: one without the other is never applied.

   Moved word for word from src/game-patches.js (PANEL_HOOK, "instant-panels"). */

// The page half of instant panels (page/instant-panels.js) defines this. When
// it is missing or switched off, the hooks do nothing; an error in it never
// reaches the game's code.
const PANEL_HOOK = name => `if (window.__asciilandsPanelOpen) try { window.__asciilandsPanelOpen.${name}; } catch (panelHookErr) {}`;

module.exports = [
  {
    id: 'instant-panels',
    file: 'game_web_app.js',
    edits: [
      // openTargetedFrontierStation: the open request (station_visit) has just
      // been sent and the game has noted it as pending. The hook comes after.
      {
        find: 'pendingStationOpen = {id:String(station.id), at:Date.now()};',
        replace: 'pendingStationOpen = {id:String(station.id), at:Date.now()}; ' + PANEL_HOOK('sent(station)'),
      },
      // handleActionAck: the server's answer to it. The game opens the window
      // (or says why not) first; the hook runs after, even if that throws.
      {
        find: "if (kind === 'station_visit') finishStationOpen(msg);",
        replace: "if (kind === 'station_visit') try { finishStationOpen(msg); } finally { " + PANEL_HOOK('settled(msg)') + ' }',
      },
    ],
  },
];
