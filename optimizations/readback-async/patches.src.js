'use strict';
/* readback-async (PATCHES.md): the source of patches.json
   (node scripts/build-optimizations.js writes it; never edit patches.json by
   hand).

   OFF BY DEFAULT. The app loads this optimization only when it is started
   with --async-readback (manifest "flag"). It is the one optimization whose
   picture is not exactly the game's: see below.

   browserlands/gpu-renderer.js pass(): after drawing the mesh pass the game
   calls gl.readPixels into an array, which stops the main thread until the
   graphics card has finished everything queued (about 2.5 ms a frame where
   it was measured). The patch reads into a pixel buffer object instead,
   which does not wait, and hands the engine the result of the pass before:
     - at the start of pass(), before anything of this frame is queued, the
       result of the same pass of the frame before is fetched from the
       buffer (it is ready by then) if it was for the same frame size and
       the same rectangle;
     - just before the game's readPixels, the read goes to the buffer, and the result
       fetched at the start is copied into the engine's samples, sun bytes
       and fog depth: the same copy as the game's loop, over the rectangle
       that result was read from;
     - with no usable earlier result (the first pass, a new size) the game's
       own blocking read runs, and that frame is exact.
   So while the view moves, terrain and buildings are one frame older than
   the characters drawn over them.

   When the view stops, the engine keeps its last picture, which would then
   stay one frame old. A check once a frame notices the first frame without
   a pass after a frame that used an earlier result, and turns the camera by
   0.002 degrees (alternating, so it never adds up) so that the engine draws
   once more. The next pass, whenever it comes, uses the game's own blocking
   read, so the picture left standing is the game's own for the view it was
   drawn for. (Before, that pass took the earlier result and was trusted to
   be the last one. Where the turn drew nothing, as with the telescope held
   still, the trust was spent on the next pass instead: on letting go of the
   telescope the picture stayed the telescope's until the player moved.)

   The first pass after a frame without one also uses the game's blocking
   read: a pass that stands alone (the view jumps once and then rests, as
   when the telescope is raised) would otherwise show the picture from
   before the jump, and the small turn draws nothing in the telescope.
   While the telescope or photo view is up (the game's akCameraInspect)
   every pass uses the blocking read, for the same reason: there the patch
   has no way to have the last picture drawn again.

   A frame can have several passes: a reflection, and with the indoor view
   set to Circle a second pass over the square around the character with
   the roof pieces hidden. Each pass of a frame, counted from the first,
   has its own buffer and earlier result, so one never receives another's
   (with one shared result the circle showed the roof and the rest of the
   picture the square's pass). A pass whose rectangle differs from its
   earlier result's uses the game's blocking read.
   offKey "asyncRead": set, the game's own blocking read runs. */
const { OFF, lines } = require('../patch-helpers.js');

const RA_EARLY_FIND = '      resize(w, h);\n';
const RA_EARLY_REPLACE = lines(
  '      resize(w, h);',
  '      // asciiwraps readback-async: the previous pass\'s result, fetched before this frame queues anything.',
  '      let awGot = null, awSlot = null;',
  `      if (!${OFF('asyncRead')}) {`,
  '        const A = res.awAsync || (res.awAsync = { slots: {}, calls: 0, seen: -1, inFrame: 0, stale: false, old: false, exact: false, exactUsed: false, idle: false, nudge: 0.002 });',
  '        // One earlier result for each pass of a frame: the engine makes more than one (a reflection; the',
  '        // square around the character when the indoor view is Circle), and each must get its own.',
  '        const awKey = A.inFrame++ * 2 + (refl ? 1 : 0);',
  '        const awR0 = Math.max(0, i32[f + F.scissor]), awR1 = Math.max(0, i32[f + F.scissor + 1]);',
  '        const awR2 = Math.min(w, i32[f + F.scissor + 2]), awR3 = Math.min(h, i32[f + F.scissor + 3]);',
  '        if (awKey < 16) awSlot = A.slots[awKey] || (A.slots[awKey] = { pbo: gl.createBuffer(), bytes: 0, pend: null, data: null });',
  '        A.calls++;',
  '        // When the view stops the engine keeps its last picture, one frame old: have it draw once more.',
  '        if (!window.asciiwrapsReadbackWatch) {',
  '          window.asciiwrapsReadbackWatch = true;',
  '          const tick = () => {',
  '            const B = res && res.awAsync;',
  '            if (B) {',
  '              if (B.calls !== B.seen) {',
  '                // A frame with passes: is what the engine now holds an earlier result?',
  '                B.stale = B.old; B.old = false;',
  '                if (B.exactUsed) { B.exact = false; B.exactUsed = false; }',
  '                B.idle = false;',
  '              } else if (B.idle = true, B.stale && typeof Module !== \'undefined\' && Module._AK_SetCameraYaw && Module._AK_GetCameraYaw) {',
  '                // The next pass, whenever it comes, uses the game\'s own blocking read.',
  '                B.stale = false; B.exact = true; B.nudge = -B.nudge;',
  '                const yaw = Module._AK_GetCameraYaw(); let by = B.nudge;',
  '                // The engine keeps the turn as a 32-bit float: far from zero a small step would be lost.',
  '                while (Math.fround(yaw + by) === Math.fround(yaw) && Math.abs(by) < 1) by *= 2;',
  '                Module._AK_SetCameraYaw(yaw + by);',
  '              }',
  '              B.seen = B.calls; B.inFrame = 0;',
  '            }',
  '            requestAnimationFrame(tick);',
  '          };',
  '          requestAnimationFrame(tick);',
  '        }',
  '        const p = awSlot && awSlot.pend;',
  '        // After a stop, and for the first pass after a frame without one: and while the telescope or photo view is up: the game\'s own blocking read.',
  '        if (A.exact || A.idle || window.akCameraInspect) A.exactUsed = true;',
  '        else if (p && p.w === w && p.h === h && p.s0 === awR0 && p.s1 === awR1 && p.rw === awR2 - awR0 && p.rh === awR3 - awR1) {',
  '          const words = p.rw * p.rh * 4;',
  '          if (!awSlot.data || awSlot.data.length < words) awSlot.data = new Uint32Array(words);',
  '          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, awSlot.pbo);',
  '          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, awSlot.data, 0, words);',
  '          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);',
  '          awGot = p;',
  '        }',
  '        if (awSlot) awSlot.pend = null;',
  '      } else if (res.awAsync) { for (const k in res.awAsync.slots) res.awAsync.slots[k].pend = null; res.awAsync.stale = false; res.awAsync.old = false; }',
  '',
);

// The line before the game's readPixels (which stays as it is, for the first pass and a new size).
const RA_READ_FIND = '      const rw = s2 - s0, rh = s3 - s1, read = res.read;\n';
const RA_READ_REPLACE = lines(
  '      const rw = s2 - s0, rh = s3 - s1, read = res.read;',
  '      // asciiwraps readback-async: this pass is read into a buffer without waiting; the engine gets the pass before.',
  '      if (awSlot) {',
  '        const need = rw * rh * 16;',
  '        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, awSlot.pbo);',
  '        if (awSlot.bytes < need) { gl.bufferData(gl.PIXEL_PACK_BUFFER, need, gl.STREAM_READ); awSlot.bytes = need; }',
  '        gl.readPixels(s0, s1, rw, rh, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);',
  '        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);',
  '        gl.flush();',
  '        awSlot.pend = { w, h, s0, s1, rw, rh };',
  '      }',
  '      if (awGot) {',
  '        const g = awGot, rd = awSlot.data;',
  '        const d2 = new Uint32Array(heap, samples, w * h * 2), sn = sun && !refl ? new Uint8Array(heap, sun, w * h) : null;',
  '        const ip = refl ? 0 : u32[f + F.invd], iv = ip ? new Uint32Array(heap, ip, w * h) : null;',
  '        for (let y = 0; y < g.rh; y++) {',
  '          let src = y * g.rw * 4, at = (y + g.s1) * w + g.s0;',
  '          for (const end = at + g.rw; at < end; src += 4, at++) {',
  '            d2[at * 2] = rd[src]; d2[at * 2 + 1] = rd[src + 1];',
  '            if (sn) sn[at] = rd[src + 2];',
  '            if (iv) iv[at] = rd[src + 3];',
  '          }',
  '        }',
  '        const t3 = performance.now();',
  '        res.awAsync.old = true;',
  '        if (!(frameNo % 600)) evict();',
  '        stats.frames++; stats.draws = n; stats.batches = batches.length;',
  '        stats.uploadMs = t1 - t0; stats.drawMs = t2 - t1; stats.readMs = t3 - t2; stats.totalMs = t3 - t0;',
  '        meshFrameDone(stats.readMs);',
  '        return 1;',
  '      }',
  '',
);

module.exports = [
  {
    id: 'readback-async',
    file: 'browserlands/gpu-renderer.js',
    edits: [
      { find: RA_EARLY_FIND, replace: RA_EARLY_REPLACE },
      { find: RA_READ_FIND, replace: RA_READ_REPLACE },
    ],
  },
];
