'use strict';
/* preset-density (PATCHES.md on main): the source of patches.json
   (node scripts/build-builtin-mods.js writes it; never edit patches.json by
   hand).

   browserlands/scene-effects.js, setPreset (the Quality preset's handler):
   the game sets Glyph density to the preset's own (High 1.5, Ultra 2) every
   time a preset is picked. With this patch a preset never raises it: when the
   preset's density is above the one now chosen, setDensity is not called.
   A preset that keeps or lowers it does what the game does (Medium
   still sets Standard, as before), so a Fine or Finest density the player
   picked by hand is never changed by this patch. Nothing is stored by the patch
   itself; the game's own setDensity stores what the player picks.
   `density` is the module's own string ('1', '1.5', '2'; client build
   98d0a34ba3ac, 17 Dec 2026; it was the density select before).
   offKey "presetDensity": set, the game's own line runs. */
const { OFF } = require('../patch-helpers.js');

module.exports = [
  {
    id: 'preset-density',
    file: 'browserlands/scene-effects.js',
    edits: [{
      find: 'if(density!==q.density){setDensity(q.density);',
      replace: `if(density!==q.density&&(${OFF('presetDensity')}||!(Number(q.density)>Number(density)))){setDensity(q.density);`,
    }],
  },
];
