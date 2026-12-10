'use strict';
/* lake-mesh-memo: the source of patches.json (node
   scripts/build-optimizations.js writes it; never edit patches.json by hand).
   Experimental.

   What is slow (measured 9 Dec 2026, see the mod's details): a lake in view
   makes the engine draw the whole world a second time at the lake's level
   (index.wasm, the water-body loop after the main render), and with
   reflections in the lake that second render covers the whole screen. The
   main render has the engine's own still-camera caches; the lake render has
   none, so every frame it sends the same buildings through the GPU mesh pass
   twice more (meshes, then their reflection), each with a blocking
   gl.readPixels.

   browserlands/gpu-renderer.js pass(): the pass is a pure function of what
   it reads: the frame record, the draw list (with each mesh's serial, which
   the game's own mesh cache already trusts), the samples it starts from and
   the sun bytes. When a pass is asked for again with all of those byte for
   byte the same as the last time for the same sample buffer, the result of
   that last time is written into the engine's samples, sun bytes and fog
   depth (the same words, in the same places, as the game's copy loop), and
   the upload, the draws and the readPixels are skipped.

   Cheap when it cannot help: the big comparison (the samples) is only made
   when the small one (frame record, draw list, serials) matched the call
   before, which a moving camera never does. A pass that draws GPU terrain is
   never reused (its terrain records are not compared).

   window.__asciiwrapsMeshMemo: { hits, misses, stored, verified, mismatches,
   verify }. With verify set to true nothing is skipped: every pass that would
   have been reused runs anyway and its readback is compared with the kept
   result (verified / mismatches), to check the reuse in the world.
   offKey "lakeMeshMemo": set, the game's own code runs. */
const { OFF, lines } = require('../patch-helpers.js');

// The helpers. u32/u8: views of the engine's memory; f: the frame record's
// word index. Exported for the tests.
const MEMO = lines(
  '  const asciiwrapsMemo = { slots: [], pending: null, clock: 0, stats: { hits: 0, misses: 0, stored: 0, verified: 0, mismatches: 0, verify: false } };',
  '  if (typeof window !== \'undefined\') window.__asciiwrapsMeshMemo = asciiwrapsMemo.stats;',
  '  const ASCIIWRAPS_MEMO_HEAD = 32, ASCIIWRAPS_MEMO_SLOTS = 4;',
  '  // True when a[ai .. ai+n) and b[0 .. n) hold the same words.',
  '  function asciiwrapsMemoSame(a, ai, b, n) {',
  '    if (b.length !== n) return false;',
  '    let i = 0;',
  '    for (const end = n - (n & 3); i < end; i += 4) if (a[ai + i] !== b[i] || a[ai + i + 1] !== b[i + 1] || a[ai + i + 2] !== b[i + 2] || a[ai + i + 3] !== b[i + 3]) return false;',
  '    for (; i < n; i++) if (a[ai + i] !== b[i]) return false;',
  '    return true;',
  '  }',
  '  // The same for bytes: whole words while the address allows, then the rest.',
  '  function asciiwrapsMemoSameBytes(u8, u32, at, b, b32, n) {',
  '    if (b.length !== n) return false;',
  '    let i = 0;',
  '    if (!(at & 3) && b32) { const words = n >> 2; if (!asciiwrapsMemoSame(u32, at >> 2, b32, words)) return false; i = words << 2; }',
  '    for (; i < n; i++) if (u8[at + i] !== b[i]) return false;',
  '    return true;',
  '  }',
  '  function asciiwrapsMemoKeep(a, ai, old, n) {',
  '    const out = old && old.length === n ? old : new a.constructor(n);',
  '    out.set(a.subarray(ai, ai + n));',
  '    return out;',
  '  }',
  '  // The frame record and the draw list with each mesh\'s serial: all the pass reads besides the samples and sun bytes.',
  '  function asciiwrapsMemoSmall(u32, f, count, drawBase, old) {',
  '    const n = ASCIIWRAPS_MEMO_HEAD + count * (DRAW_WORDS + 1);',
  '    const key = old && old.length === n ? old : new Uint32Array(n);',
  '    let same = key === old, o = 0;',
  '    for (let i = 0; i < ASCIIWRAPS_MEMO_HEAD; i++, o++) { const v = u32[f + i]; if (key[o] !== v) { same = false; key[o] = v; } }',
  '    for (let d = 0; d < count; d++) {',
  '      const at = drawBase + d * DRAW_WORDS, data = u32[at], serial = data ? u32[(data >> 2) + 6] : 0;',
  '      for (let i = 0; i < DRAW_WORDS; i++, o++) { const v = u32[at + i]; if (key[o] !== v) { same = false; key[o] = v; } }',
  '      if (key[o] !== serial) { same = false; key[o] = serial; }',
  '      o++;',
  '    }',
  '    return same ? null : key;',
  '  }',
  '  // The slot whose kept result this pass would give again, or null (then the pass runs).',
  '  function asciiwrapsMemoLookup(u32, u8, f, w, h, samples, sun, refl, count, drawBase) {',
  '    const memo = asciiwrapsMemo, st = memo.stats;',
  '    memo.pending = null;',
  '    if (count < 0 || (!refl && (u32[f + F.terrainTris] | 0) > 0)) return null;',
  '    let slot = null;',
  '    for (const s of memo.slots) if (s.samples === samples && s.refl === refl) slot = s;',
  '    if (!slot) {',
  '      slot = memo.slots.length < ASCIIWRAPS_MEMO_SLOTS ? {} : memo.slots.reduce((a, b) => (a.used <= b.used ? a : b));',
  '      if (!memo.slots.includes(slot)) memo.slots.push(slot);',
  '      Object.assign(slot, { samples, refl, small: null, full: false, inS: null, inSun: null, inSun32: null, outS: null, outSun: null, outInvd: null, outN: 0, fails: 0, skip: 0, used: 0 });',
  '    }',
  '    slot.used = ++memo.clock;',
  '    const changed = asciiwrapsMemoSmall(u32, f, count, drawBase, slot.small);',
  '    if (changed) { slot.small = changed; slot.full = false; slot.fails = 0; slot.skip = 0; st.misses++; return null; }',
  '    const n = w * h, s = samples >> 2, needSun = !!sun && !refl;',
  '    if (slot.full) {',
  '      let same = asciiwrapsMemoSame(u32, s, slot.inS, n * 2);',
  '      if (same && needSun) same = !!slot.inSun && asciiwrapsMemoSameBytes(u8, u32, sun, slot.inSun, slot.inSun32, n);',
  '      if (same && !needSun === !!slot.inSun) same = false;',
  '      if (same) {',
  '        slot.fails = 0;',
  '        if (st.verify) { memo.pending = { slot, verify: true }; return null; }',
  '        st.hits++;',
  '        return slot;',
  '      }',
  '      slot.full = false;',
  '      slot.fails++;',
  '    }',
  '    st.misses++;',
  '    // Samples that keep changing under the same draws (something animated): keep trying, but rarely.',
  '    if (slot.fails >= 8 && (slot.skip = (slot.skip + 1) % 32)) return null;',
  '    slot.inS = asciiwrapsMemoKeep(u32, s, slot.inS, n * 2);',
  '    slot.inSun = needSun ? asciiwrapsMemoKeep(u8, sun, slot.inSun, n) : null;',
  '    slot.inSun32 = slot.inSun && !(slot.inSun.byteOffset & 3) ? new Uint32Array(slot.inSun.buffer, slot.inSun.byteOffset, n >> 2) : null;',
  '    memo.pending = { slot, verify: false };',
  '    return null;',
  '  }',
  '  // After the readback of a pass that ran: keep its result (4 words a sample: two sample words, the sun byte, the fog',
  '  // depth), each part in the layout it is written back in, or (verify) compare it with the kept one.',
  '  function asciiwrapsMemoStore(read, n) {',
  '    const memo = asciiwrapsMemo, p = memo.pending;',
  '    memo.pending = null;',
  '    if (!p) return;',
  '    const slot = p.slot, px = n >> 2;',
  '    if (p.verify) {',
  '      let same = slot.outN === n;',
  '      for (let i = 0, o = 0; same && i < px; i++, o += 4) same = slot.outS[i * 2] === read[o] && slot.outS[i * 2 + 1] === read[o + 1] && slot.outSun[i] === (read[o + 2] & 255) && slot.outInvd[i] === read[o + 3];',
  '      memo.stats.verified++;',
  '      if (!same) { memo.stats.mismatches++; slot.full = false; }',
  '      return;',
  '    }',
  '    if (slot.outN !== n || !slot.outS) { slot.outS = new Uint32Array(px * 2); slot.outSun = new Uint8Array(px); slot.outInvd = new Uint32Array(px); }',
  '    const outS = slot.outS, outSun = slot.outSun, outInvd = slot.outInvd;',
  '    for (let i = 0, o = 0; i < px; i++, o += 4) { outS[i * 2] = read[o]; outS[i * 2 + 1] = read[o + 1]; outSun[i] = read[o + 2]; outInvd[i] = read[o + 3]; }',
  '    slot.outN = n; slot.full = true;',
  '    memo.stats.stored++;',
  '  }',
  '  // Writes a kept result where the game copies the readback to: for each row of the scissor box, the two',
  '  // sample words, the sun byte (not for a reflection) and the fog depth (when the frame has it) of every sample.',
  '  // False when it does not fit (then the pass runs).',
  '  function asciiwrapsMemoApply(slot, heap, u32, i32, f, w, h, samples, sun, refl) {',
  '    const s0 = Math.max(0, i32[f + F.scissor]), s1 = Math.max(0, i32[f + F.scissor + 1]);',
  '    const s2 = Math.min(w, i32[f + F.scissor + 2]), s3 = Math.min(h, i32[f + F.scissor + 3]);',
  '    const rw = s2 - s0, rh = s3 - s1;',
  '    if (rw <= 0 || rh <= 0 || slot.outN !== rw * rh * 4) return false;',
  '    const dst = new Uint32Array(heap, samples, w * h * 2), sunDst = sun && !refl ? new Uint8Array(heap, sun, w * h) : null;',
  '    const invdPtr = refl ? 0 : u32[f + F.invd], invdDst = invdPtr ? new Uint32Array(heap, invdPtr, w * h) : null;',
  '    for (let y = 0; y < rh; y++) {',
  '      const from = y * rw, at = (y + s1) * w + s0;',
  '      dst.set(slot.outS.subarray(from * 2, (from + rw) * 2), at * 2);',
  '      if (sunDst) sunDst.set(slot.outSun.subarray(from, from + rw), at);',
  '      if (invdDst) invdDst.set(slot.outInvd.subarray(from, from + rw), at);',
  '    }',
  '    return true;',
  '  }',
);

const ACTIVE_FIND = '  function active() { return enabled && serverAllowed && !failed && !lost && !!gl && !!res; }';
const ACTIVE_REPLACE = lines(
  '  // asciiwraps lake-mesh-memo: a mesh pass asked for again with the same inputs gives its kept result.',
  MEMO,
  ACTIVE_FIND,
);

const FRAME_FIND = lines(
  '      frameNo++;',
  '      resize(w, h);',
);
const FRAME_REPLACE = lines(
  `      const asciiwrapsKept = ${OFF('lakeMeshMemo')} ? (asciiwrapsMemo.pending = null) : asciiwrapsMemoLookup(u32, u8, f, w, h, samples, sun, refl, count, drawBase);`,
  '      if (asciiwrapsKept && asciiwrapsMemoApply(asciiwrapsKept, heap, u32, i32, f, w, h, samples, sun, refl)) {',
  '        const asciiwrapsMs = performance.now() - t0;',
  '        window.BrowserlandsRenderTelemetry?.addStageMs(\'mesh_readback_ms\', asciiwrapsMs);',
  '        stats.frames++; stats.uploadMs = 0; stats.drawMs = 0; stats.readMs = asciiwrapsMs; stats.totalMs = asciiwrapsMs;',
  '        meshFrameDone(asciiwrapsMs);',
  '        return 1;',
  '      }',
  FRAME_FIND,
);

const READ_FIND = '      gl.readPixels(s0, s1, rw, rh, gl.RGBA_INTEGER, gl.UNSIGNED_INT, read);';
const READ_REPLACE = lines(
  READ_FIND,
  '      asciiwrapsMemoStore(read, rw * rh * 4);',
);

module.exports = [
  {
    id: 'lake-mesh-memo',
    file: 'browserlands/gpu-renderer.js',
    edits: [
      { find: ACTIVE_FIND, replace: ACTIVE_REPLACE },
      { find: FRAME_FIND, replace: FRAME_REPLACE },
      { find: READ_FIND, replace: READ_REPLACE },
    ],
  },
];
// For scripts/optimizations-tests.js (not part of patches.json).
Object.defineProperty(module.exports, 'MEMO', { value: MEMO, enumerable: false });
