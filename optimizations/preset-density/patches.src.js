'use strict';
/* preset-density (CHANGES.md, Experimental optimizations fix 1): the source of patches.json
   (node scripts/build-optimizations.js writes it; never edit patches.json by
   hand). Experimental, off by default.

   browserlands/scene-effects.js, the Quality preset select's change handler:
   the game sets Glyph density to the preset's own (High 1.5, Ultra 2) every
   time a preset is picked. With this mod a preset never raises it: when the
   preset's density is above the one now chosen, the density select is left
   alone. A preset that keeps or lowers it does what the game does (Medium
   still sets Standard, as before), so a Fine or Finest density the player
   picked by hand is never changed by this mod. Nothing is stored by the mod
   itself; the game's own select handler stores what the player picks.
   offKey "presetDensity": set, the game's own line runs. */
const { OFF } = require('../patch-helpers.js');

module.exports = [
  {
    id: 'preset-density',
    file: 'browserlands/scene-effects.js',
    edits: [{
      find: 'if(density&&density.value!==q.density){applyingPreset=true;',
      replace: `if(density&&density.value!==q.density&&(${OFF('presetDensity')}||!(Number(q.density)>Number(density.value)))){applyingPreset=true;`,
    }],
  },
];
