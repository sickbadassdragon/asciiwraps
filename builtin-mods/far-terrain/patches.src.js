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
   scissor box. Off (or page.js missing), the pass is the game's own. */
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

module.exports = [
  { id: 'far-terrain-pass', file: 'browserlands/gpu-renderer.js', edits: [{ find: FT_FIND, replace: FT_REPLACE }] },
];
