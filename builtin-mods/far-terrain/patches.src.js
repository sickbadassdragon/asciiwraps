'use strict';
/* far-terrain: the source of patches.json (node scripts/build-builtin-mods.js
   writes it; never edit patches.json by hand). Experimental. offKey
   "farTerrain".

   "far-terrain-pass" (browserlands/gpu-renderer.js pass()): after the
   buildings and trees of a mesh pass are drawn, and before the readback, the
   mod's page script (page.js, window.__asciiwrapsFarTerrain.draw) may draw
   the neighbouring regions' terrain into the same samples, with the same
   depth rule (the pass's own DEPTH_GLSL, given to it) and the same sample
   layout as a mesh face. The engine then fits glyphs, haze and light to those
   samples like any other, so the far land comes out as the game's own glyphs
   behind its own haze. Only for the main view (never a reflection), only
   while the telescope is up (page.js checks), and only within the pass's own
   scissor box. Off (or page.js missing), the pass is the game's own.

   "far-terrain-still" (same file, beside sync()): with the camera still the
   engine keeps its last frame and runs no mesh pass at all (index.wasm: the
   world render compares its frame description with the kept one while its
   kept-frame flag is set; AK_SetGpuTerrain clears that flag), and
   lake-mesh-memo, when on, gives a lake pass its kept result without drawing.
   So the far land, ready a moment after the telescope goes up, would show
   only once the camera moved. window.__asciiwrapsFarTerrainRedraw() asks for
   one fresh frame: it clears the engine's flag by setting GPU terrain to the
   value it already has (nothing else changes), and empties the memo's kept
   results, which do not include the far land. page.js calls it once each
   time the far land becomes ready (or goes) with the telescope up, never per
   frame. */
const { OFF, lines } = require('../patch-helpers.js');

const FT_FIND = lines(
  '        gl.drawArraysInstanced(gl.TRIANGLES, 0, b.mesh.count, b.count);',
  '      }',
  '      gl.bindVertexArray(null);',
);
const FT_REPLACE = lines(
  '        gl.drawArraysInstanced(gl.TRIANGLES, 0, b.mesh.count, b.count);',
  '      }',
  '      // asciiwraps far-terrain: the far land, drawn into these samples while the telescope is up.',
  `      if (!refl && window.__asciiwrapsFarTerrain && !${OFF('farTerrain')}) { try { window.__asciiwrapsFarTerrain.draw(gl, framePtr, DEPTH_GLSL); } catch (e) { window.__asciiwrapsFarTerrain.error = String(e && e.message || e); } }`,
  '      gl.bindVertexArray(null);',
);

const STILL_FIND = '  // Tell the native renderer whenever the effective state changes.';
const STILL_REPLACE = lines(
  "  // asciiwraps far-terrain: one fresh frame with a still camera (the far land became ready or went): the engine's",
  "  // kept frame (AK_SetGpuTerrain with the value it has clears its flag, nothing else) and lake-mesh-memo's kept passes.",
  "  if (typeof window !== 'undefined') window.__asciiwrapsFarTerrainRedraw = () => {",
  "    if (typeof asciiwrapsMemo !== 'undefined') { asciiwrapsMemo.slots.length = 0; asciiwrapsMemo.pending = null; }",
  "    if (nativeTerrain < 0 || typeof Module === 'undefined' || !Module._AK_SetGpuTerrain) return false;",
  '    Module._AK_SetGpuTerrain(nativeTerrain);',
  '    return true;',
  '  };',
  STILL_FIND,
);

module.exports = [
  { id: 'far-terrain-pass', file: 'browserlands/gpu-renderer.js', edits: [{ find: FT_FIND, replace: FT_REPLACE }] },
  { id: 'far-terrain-still', file: 'browserlands/gpu-renderer.js', edits: [{ find: STILL_FIND, replace: STILL_REPLACE }] },
];
