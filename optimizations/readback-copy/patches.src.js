'use strict';
/* readback-copy (CHANGES.md, Experimental optimizations fix 5): the source of patches.json
   (node scripts/build-optimizations.js writes it; never edit patches.json by
   hand). Experimental, off by default.

   browserlands/gpu-renderer.js pass(): after the mesh pass's readback, a
   per-sample loop copies the result (4 words a pixel) into the engine's
   samples (2 words a sample), its sun bytes and its fog depth, checking for
   each sample whether the sun and fog targets are there. The planned
   whole-row set() copy is left out: the readback has 4 words a pixel and the
   samples 2 (the sun and fog values go to separate arrays), so no layout is
   the same and set() could not copy it exactly. Instead the same copy runs
   with those two checks made once a row: one of four loops, each writing
   exactly what the game's loop writes, in the same order, to the same places.
   offKey "readbackCopy": set, the game's own loop runs. */
const { OFF, lines } = require('../patch-helpers.js');

// The copy: read (Uint32, 4 a pixel), rw x rh at (s0, s1) of a w-wide grid;
// dst (Uint32, 2 a sample); sun (Uint8 or null); invd (Uint32 or null).
// Exported for the tests.
const COPY = lines(
  '  function asciiwrapsReadbackCopy(read, rw, rh, w, s0, s1, dst, sun, invd) {',
  '    for (let y = 0; y < rh; y++) {',
  '      let src = y * rw * 4, at = (y + s1) * w + s0;',
  '      const end = at + rw;',
  '      if (sun && invd) for (; at < end; src += 4, at++) { dst[at * 2] = read[src]; dst[at * 2 + 1] = read[src + 1]; sun[at] = read[src + 2]; invd[at] = read[src + 3]; }',
  '      else if (sun) for (; at < end; src += 4, at++) { dst[at * 2] = read[src]; dst[at * 2 + 1] = read[src + 1]; sun[at] = read[src + 2]; }',
  '      else if (invd) for (; at < end; src += 4, at++) { dst[at * 2] = read[src]; dst[at * 2 + 1] = read[src + 1]; invd[at] = read[src + 3]; }',
  '      else for (; at < end; src += 4, at++) { dst[at * 2] = read[src]; dst[at * 2 + 1] = read[src + 1]; }',
  '    }',
  '  }',
);

const RC_PASS_FIND = '  function pass(framePtr) {';
const RC_PASS_REPLACE = lines(
  '  // asciiwraps readback-copy: the readback copy with its per-sample checks made once a row.',
  COPY,
  RC_PASS_FIND,
);

// The game's loop, word for word (also the fallback).
const GAME_LOOP = lines(
  '      for (let y = 0; y < rh; y++) {',
  '        let src = y * rw * 4, at = (y + s1) * w + s0;',
  '        for (let x = 0; x < rw; x++, src += 4, at++) {',
  '          dst[at * 2] = read[src]; dst[at * 2 + 1] = read[src + 1];',
  '          if (sunDst && !refl) sunDst[at] = read[src + 2];',
  '          if (invdDst) invdDst[at] = read[src + 3];',
  '        }',
  '      }',
);
const RC_LOOP_REPLACE = lines(
  `      if (!${OFF('readbackCopy')}) asciiwrapsReadbackCopy(read, rw, rh, w, s0, s1, dst, sunDst && !refl ? sunDst : null, invdDst);`,
  '      else',
  GAME_LOOP,
);

module.exports = [
  {
    id: 'readback-copy',
    file: 'browserlands/gpu-renderer.js',
    edits: [
      { find: RC_PASS_FIND, replace: RC_PASS_REPLACE },
      { find: GAME_LOOP, replace: RC_LOOP_REPLACE },
    ],
  },
];
// For scripts/optimizations-tests.js (not part of patches.json).
Object.defineProperty(module.exports, 'COPY', { value: COPY, enumerable: false });
Object.defineProperty(module.exports, 'GAME_LOOP', { value: GAME_LOOP, enumerable: false });
