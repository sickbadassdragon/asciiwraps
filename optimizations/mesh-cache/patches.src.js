'use strict';
/* mesh-cache (CHANGES.md, Experimental optimizations fix 6): the source of patches.json
   (node scripts/build-optimizations.js writes it; never edit patches.json by
   hand). Experimental, off by default.

   browserlands/gpu-renderer.js: evict() (run every 600 mesh passes) dropped
   every mesh type unused for 600 passes: 5 s at 120 Hz, half that near water,
   where the reflection pass counts too. Each mesh now also remembers the time
   of the last pass that drew it (the pass's own start time, t0, so no extra
   clock reads per mesh), and evict() drops it only after 60 s unused. A mesh
   is built from the same engine data whenever it is needed, so keeping it
   longer changes nothing on screen; it costs graphics memory for the meshes
   of the last minute instead of the last few seconds.
   offKey "meshCache": set, evict() uses the game's own 600-pass rule. */
const { OFF } = require('../patch-helpers.js');

module.exports = [
  {
    id: 'mesh-cache',
    file: 'browserlands/gpu-renderer.js',
    edits: [
      {
        find: '    if (m) { m.last = frameNo; return m; }',
        replace: '    if (m) { m.last = frameNo; m.asciiwrapsAt = asciiwrapsPassAt; return m; }',
      },
      {
        find: '    m = { buf, vao, count: tris * 6, bytes: bytes.byteLength, last: frameNo };',
        replace: '    m = { buf, vao, count: tris * 6, bytes: bytes.byteLength, last: frameNo, asciiwrapsAt: asciiwrapsPassAt };',
      },
      {
        find: '    for (const [serial, m] of meshes) if (frameNo - m.last > 600) {',
        replace: `    for (const [serial, m] of meshes) if (${OFF('meshCache')} ? frameNo - m.last > 600 : !(asciiwrapsPassAt - m.asciiwrapsAt <= 60000)) {`,
      },
      {
        find: '    const t0 = performance.now();',
        replace: '    const t0 = performance.now(); asciiwrapsPassAt = t0;',
      },
      {
        find: '  function evict() {',
        replace: '  // asciiwraps mesh-cache: the start time of the latest mesh pass.\n  let asciiwrapsPassAt = 0;\n  function evict() {',
      },
    ],
  },
];
