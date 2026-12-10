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
   frame.

   "far-terrain-trial" (same file, the mesh pass's slow-readback trial;
   1.4.0): the far land is drawn by the mesh pass, so it is gone whenever
   the pass is off. The game times a slow readback (over 4 ms for 120
   passes) with one 10 s window with the pass and one without (failed =
   'mesh-trial': the pass is off for that window), and keeps the pass off
   for the session if the window without was 1.2 times faster. The telescope
   (its whole map in view) is a slow-readback view, so about 10 s of it
   started a trial, the next 10 s or so (often the next raise, facing
   somewhere else) had no mesh pass and no far land, and the two windows
   compared a telescope view with a walking one, which could turn the pass
   off for good (measured Dec 10: telescope up at 34.9 s, trial at 44.7 s,
   pass off from 56.2 to 68.2 s, far land gone on the second raise). Now
   telescope frames start no trial and count in none, and a trial running
   when the telescope comes up is set aside (no verdict, the pass back on),
   as the game already does for a menu or a crossing, with one fresh frame
   for a still camera. Walking frames still start and decide trials as
   before. Off (offKey farTerrain): the game's own trial.

   "far-terrain-parity" (same file, the GPU terrain misdraw check; 1.5.1):
   once a session, 30 s into GPU terrain, the game draws one frame on the CPU
   and the same frame with the mesh pass and counts the cells that differ;
   over 2 % and GPU terrain is off on this computer for a week. The far land
   is drawn by the pass only, so a check that fell while the telescope was up
   counted it as misdrawn (measured Dec 10: "misdraw: 21% of cells", GPU
   terrain off), and with GPU terrain off the engine runs no mesh pass at all
   for a view without a mesh in it (a bare mountainside: 0 passes in 3 s of
   turning), so no far land there either. Now no check starts while the
   telescope is up (it is tried again 5 s later), and one whose frame
   far-terrain drew into (stats.drawnAt) is dropped and tried again. Frames
   without the far land are checked as before. Off: the game's own check. */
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

const DONE_FIND = lines(
  '  function meshFrameDone(readMs) {',
  '    if (meshWarm < WARM_FRAMES) meshWarm++;',
);
const DONE_REPLACE = lines(
  "  // asciiwraps far-terrain: telescope frames start no slow-readback trial and count in none (the far land needs the pass).",
  '  function asciiwrapsTelescope() {',
  `    if (typeof document === 'undefined' || ${OFF('farTerrain')}) return false;`,
  "    const m = document.getElementById('camera-telescope-mask');",
  '    return !!m && m.hidden === false;',
  '  }',
  '  function meshFrameDone(readMs) {',
  '    if (asciiwrapsTelescope()) return;',
  '    if (meshWarm < WARM_FRAMES) meshWarm++;',
);
const TRIAL_FIND = '    // A throttled world skews both windows (see worldThrottled): no verdict.';
const TRIAL_REPLACE = lines(
  '    // asciiwraps far-terrain: the telescope came up during the trial: no verdict, the pass back on, one fresh frame.',
  '    if (asciiwrapsTelescope()) {',
  "      meshTrial = null; if (failed === 'mesh-trial') failed = '';",
  "      console.info('[debug] gpu renderer trial set aside: the telescope was up (asciiwraps far-terrain)');",
  '      sync();',
  "      if (typeof window !== 'undefined' && window.__asciiwrapsFarTerrainRedraw) window.__asciiwrapsFarTerrainRedraw();",
  '      return;',
  '    }',
  TRIAL_FIND,
);

const PARITY_FIND = lines(
  '  function checkTerrain() {',
  "    if (typeof Module === 'undefined' || !Module._AK_GpuParityRequest || !Module._AK_GpuParityStat) return;",
  '    const before = Module._AK_GpuParityStat(6);',
);
const PARITY_REPLACE = lines(
  "  // asciiwraps far-terrain: the far land is not the game's drawing, so it is no misdraw: no check while the telescope",
  '  // is up (again 5 s later), and a check whose frame far-terrain drew into is dropped and tried again.',
  '  function asciiwrapsFarLand(since) {',
  `    if (typeof window === 'undefined' || typeof document === 'undefined' || ${OFF('farTerrain')}) return false;`,
  '    const ft = window.__asciiwrapsFarTerrain;',
  '    if (ft && ft.stats && ft.stats.drawnAt >= since) return true;',
  "    const m = document.getElementById('camera-telescope-mask');",
  '    return !!m && m.hidden === false;',
  '  }',
  '  function checkTerrain() {',
  "    if (typeof Module === 'undefined' || !Module._AK_GpuParityRequest || !Module._AK_GpuParityStat) return;",
  '    if (asciiwrapsFarLand(Infinity)) { setTimeout(checkTerrain, 5000); return; }',
  '    const asciiwrapsAsked = performance.now();',
  '    const before = Module._AK_GpuParityStat(6);',
);
const PARITY_READ_FIND = '      if (terrainTripped || !terrainChoice || !active() || stat(6) === before || stat(8) < 1) return;';
const PARITY_READ_REPLACE = lines(
  PARITY_READ_FIND,
  '      if (asciiwrapsFarLand(asciiwrapsAsked)) { setTimeout(checkTerrain, 5000); return; }',
);

module.exports = [
  { id: 'far-terrain-pass', file: 'browserlands/gpu-renderer.js', edits: [{ find: FT_FIND, replace: FT_REPLACE }] },
  { id: 'far-terrain-still', file: 'browserlands/gpu-renderer.js', edits: [{ find: STILL_FIND, replace: STILL_REPLACE }] },
  { id: 'far-terrain-trial', file: 'browserlands/gpu-renderer.js', edits: [{ find: DONE_FIND, replace: DONE_REPLACE }, { find: TRIAL_FIND, replace: TRIAL_REPLACE }] },
  { id: 'far-terrain-parity', file: 'browserlands/gpu-renderer.js', edits: [{ find: PARITY_FIND, replace: PARITY_REPLACE }, { find: PARITY_READ_FIND, replace: PARITY_READ_REPLACE }] },
];
