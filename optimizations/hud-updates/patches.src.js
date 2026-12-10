'use strict';
/* hud-updates: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/ui-game.js "hud-tidy": the label tidy after each frame's
   labels asks this optimization's page.js (window.__asciilandsHudTidy) first, which
   says to skip it when no label moved or changed since the last one, less
   than 500 ms ago. Without page.js (or with offKey "hud" set) the
   tidy runs as the game's own code does.

   Moved word for word from src/game-patches.js ("hud-tidy"). */

module.exports = [
  {
    id: 'hud-tidy',
    file: 'browserlands/ui-game.js',
    edits: [{
      find: 'try { tidy(this.pool || [], this.active | 0); } catch (e) {}',
      replace: 'try { if (!(window.__asciilandsHudTidy && window.__asciilandsHudTidy.skip(this))) tidy(this.pool || [], this.active | 0); } catch (e) {}',
    }],
  },
];
