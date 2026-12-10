'use strict';
/* gc-savings (CHANGES.md, Experimental optimizations fix 9): the source of patches.json
   (node scripts/build-optimizations.js writes it; never edit patches.json by
   hand). Experimental, off by default. offKey "gcSavings" for both.

   "telemetry-ring" (browserlands/render-telemetry.js): every frame in the
   world, the game's frame-rate telemetry made a new array for the frame (and
   two more on the way) and pushed it onto a 30-second list, dropping old ones
   with shift(). The frames are now kept in one reused Float64Array ring, in
   the same order, with the same 17 numbers each (time, length, six native
   phases, light map, moving, the seven stage times), worked out by the same
   calls in the same order, and dropped by the same 30-second rule. The list
   the game reads is made from it, as the same arrays of the same numbers,
   only when the game reads it: for /fpsreport (recentStats, fpsStageMs), so
   that report is the same. The once-a-minute report does not use this list.
   Turned off (or on), the frames move between the list and the ring, so
   none is lost or counted twice.
   "mesh-instance-copy" (browserlands/gpu-renderer.js pass()): each draw's 28
   instance numbers were copied with inst.set(f32.subarray(...)), a new view
   object per draw. They are now copied word by word, as 32-bit integers
   through a view of the same buffer made once a pass, so every bit is the
   same as set() copies (a copy through floats could change a NaN's bits). */
const { OFF, lines } = require('../patch-helpers.js');
const off = OFF('gcSavings');

// The ring and its helpers, in render-telemetry.js's scope (after frameStages).
// Exported for the tests.
const RING = lines(
  '  // asciiwraps gc-savings: the last 30 s of frames in one reused ring instead of an array each.',
  '  const asciiwrapsRing = { w: 10 + stageNames.length, a: new Float64Array(0), head: 0, n: 0, on: false, phase: new Float64Array(6) };',
  '  function asciiwrapsRows() {',
  '    const R = asciiwrapsRing, cap = R.a.length / R.w, out = new Array(R.n);',
  '    for (let j = 0; j < R.n; j++) { const at = ((R.head + j) % cap) * R.w; out[j] = Array.from(R.a.subarray(at, at + R.w)); }',
  '    return out;',
  '  }',
  '  function asciiwrapsSlot() {',
  '    const R = asciiwrapsRing, cap = R.a.length / R.w;',
  '    if (R.n === cap) {',
  '      const grown = new Float64Array(Math.max(64, cap * 2) * R.w);',
  '      for (let j = 0; j < R.n; j++) { const at = ((R.head + j) % cap) * R.w; grown.set(R.a.subarray(at, at + R.w), j * R.w); }',
  '      R.a = grown; R.head = 0;',
  '    }',
  '    const at = ((R.head + R.n) % (R.a.length / R.w)) * R.w;',
  '    R.n++;',
  '    return at;',
  '  }',
  '  function asciiwrapsTrim(now) {',
  '    const R = asciiwrapsRing, cap = R.a.length / R.w;',
  '    while (R.n && now - R.a[R.head * R.w] > RECENT_MS) { R.head = (R.head + 1) % cap; R.n--; }',
  '  }',
  // Switching keeps every frame: the list goes into the ring, or the ring into the list.
  '  function asciiwrapsMode(on) {',
  '    const R = asciiwrapsRing;',
  '    if (on === R.on) return on;',
  '    if (on) { R.head = 0; R.n = 0; for (const row of recent) { const at = asciiwrapsSlot(); for (let k = 0; k < R.w; k++) R.a[at + k] = row[k]; } }',
  '    else { recent = asciiwrapsRows(); R.head = 0; R.n = 0; }',
  '    R.on = on;',
  '    return on;',
  '  }',
  '  function asciiwrapsRecent() { if (asciiwrapsRing.on) recent = asciiwrapsRows(); }',
);

const TR_STATE_FIND = '  const frameStages = stageNames.map(() => 0);';
const TR_STATE_REPLACE = lines(TR_STATE_FIND, RING);

const TR_RESET_FIND = '    if (!inWorld()) { cam = null; windowStart = now; recent = []; block = null; frameStages.fill(0); return; }';
const TR_RESET_REPLACE = '    if (!inWorld()) { cam = null; windowStart = now; recent = []; asciiwrapsRing.head = 0; asciiwrapsRing.n = 0; block = null; frameStages.fill(0); return; }';

const TR_PUSH_FIND = lines(
  '      recent.push([now, dt, ...[0, 1, 2, 3, 4, 5].map(i => Math.max(0, phase(i))),',
  '        Math.max(0, Number(window.Browserlands?.effects?.lightMs?.()) || 0), moved ? 1 : 0, ...frameStages]);',
  '      while (recent.length && now - recent[0][0] > RECENT_MS) recent.shift();',
);
const TR_PUSH_REPLACE = lines(
  `      if (asciiwrapsMode(!${off})) {`,
  // Worked out before the row is taken, in the game's order.
  '        const ph = asciiwrapsRing.phase;',
  '        for (let i = 0; i < 6; i++) ph[i] = Math.max(0, phase(i));',
  '        const light = Math.max(0, Number(window.Browserlands?.effects?.lightMs?.()) || 0);',
  '        const at = asciiwrapsSlot(), a = asciiwrapsRing.a;',
  '        a[at] = now; a[at + 1] = dt;',
  '        for (let i = 0; i < 6; i++) a[at + 2 + i] = ph[i];',
  '        a[at + 8] = light; a[at + 9] = moved ? 1 : 0;',
  '        for (let i = 0; i < frameStages.length; i++) a[at + 10 + i] = frameStages[i];',
  '        asciiwrapsTrim(now);',
  '      } else {',
  TR_PUSH_FIND,
  '      }',
);

const TR_STAGES_FIND = lines('  function fpsStageMs() {', '    const stages = {};');
const TR_STAGES_REPLACE = lines('  function fpsStageMs() {', '    asciiwrapsRecent();', '    const stages = {};');
const TR_STATS_FIND = lines('  function recentStats() {', '    if (recent.length < 10)');
const TR_STATS_REPLACE = lines('  function recentStats() {', '    asciiwrapsRecent();', '    if (recent.length < 10)');

const MI_VIEW_FIND = '      const inst = res.instData, batches = [];';
const MI_VIEW_REPLACE = lines(
  MI_VIEW_FIND,
  '      // asciiwraps gc-savings: one 32-bit view of the instance buffer a pass.',
  `      const asciiwrapsInst = ${off} ? null : new Uint32Array(inst.buffer, inst.byteOffset, inst.length);`,
);
const MI_COPY_FIND = '        inst.set(f32.subarray(drawBase + i * DRAW_WORDS + 1, drawBase + i * DRAW_WORDS + 1 + INST_FLOATS), n * INST_FLOATS);';
const MI_COPY_REPLACE = lines(
  '        if (asciiwrapsInst) { const from = drawBase + i * DRAW_WORDS + 1, to = n * INST_FLOATS; for (let k = 0; k < INST_FLOATS; k++) asciiwrapsInst[to + k] = u32[from + k]; }',
  '        else',
  MI_COPY_FIND,
);

module.exports = [
  {
    id: 'telemetry-ring',
    file: 'browserlands/render-telemetry.js',
    edits: [
      { find: TR_STATE_FIND, replace: TR_STATE_REPLACE },
      { find: TR_RESET_FIND, replace: TR_RESET_REPLACE },
      { find: TR_PUSH_FIND, replace: TR_PUSH_REPLACE },
      { find: TR_STAGES_FIND, replace: TR_STAGES_REPLACE },
      { find: TR_STATS_FIND, replace: TR_STATS_REPLACE },
    ],
  },
  {
    id: 'mesh-instance-copy',
    file: 'browserlands/gpu-renderer.js',
    edits: [
      { find: MI_VIEW_FIND, replace: MI_VIEW_REPLACE },
      { find: MI_COPY_FIND, replace: MI_COPY_REPLACE },
    ],
  },
];
// For scripts/optimizations-tests.js (not part of patches.json).
Object.defineProperty(module.exports, 'RING', { value: RING, enumerable: false });
Object.defineProperty(module.exports, 'PUSH', { value: { find: TR_PUSH_FIND, replace: TR_PUSH_REPLACE }, enumerable: false });
