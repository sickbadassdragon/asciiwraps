/* The lake-render-cache mod's page script (manifest "page").

   What is slow: for each lake in view the engine (index.wasm) renders the
   world a second time at the lake's level (the water-body loop after the main
   render) and copies the lake's cells over the picture. The main render has
   the engine's own still-camera caches; the lake render has none.

   Part 1, exact, camera still (off key "lakeRenderCache" switches the whole
   mod off): the lake render's two terrain queries (lake view, reflection) are
   answered from the kept samples when everything they read is unchanged.
     lake view    the engine's own terrain cache key (208 bytes: renderer,
                  terrain, terrain generation, size, view, water level, light,
                  flags), the five frustum planes, the sample scissor, the
                  lake's cell box and flags, the call's arguments.
     reflection   the lake view's key of the same render matched, its own
                  planes and scissor, and every sample it draws over.
   What a query writes is the sample buffer and nothing else (checked in the
   world on the build of 8-10 Dec 2026: all of the engine's memory compared
   around the calls; for the build of 13 Dec 2026 only offline: the query and
   everything it can call have the same instructions as there, with every
   address 32 higher and the same data at it. Not yet checked in the world).

   Part 2, camera moving (off key "lakeMotion"):
   a. Exact in what is shown: when the lake's cell box changes the engine
      first renders the lake narrowly, and if a lake cell then shows a
      reflection it throws that away and renders again in full. When the last
      render of that lake ended in full, the narrow one is skipped (every
      30th time it runs anyway, so the engine can go back to narrow).
   b. An approximation, at full resolution and glyph density: of every
      `every` frames (default 2) with a moving camera only one renders the
      lake's samples for real. On the others the samples of that last real
      render are put where the camera's movement takes them: the lake
      surface is a plane, so between two camera positions its picture moves
      by a plane-to-plane (projective) map, which is fitted from the engine's
      own screen-to-world function at the four corners of the lake's cell box
      in both frames and checked at its centre. The terrain queries and the
      two GPU mesh passes (meshes, their reflection) are skipped on those
      frames; the lake's cell mask, glyph fitting, water shimmer, characters
      and everything outside the lake are done by the engine as always.
      What it gets slightly wrong for one frame: things standing above the
      water plane (their parallax), and anything that moved in the lake view.
      A real render is forced when the map is not a small, near-rigid shift
      (teleport, turn, zoom), when the size, terrain generation or level
      changed, when the kept samples do not cover what is asked for, and
      always once the camera stands still (then part 1 is exact).

   The engine is changed only in the build this was written against (checked
   by its SHA-256; any other build is left exactly as the game sent it, with
   one console note): three calls are pointed elsewhere (same length), one
   small function is added after the last one, and four exports are added.

   window.__asciiwrapsLakeCache:
     patched, note, hits, misses, stored, verified, mismatches, verify
                        part 1 (verify: nothing is skipped, every answer is
                        compared with the engine's own result)
     every              part 2b: one real lake render in this many moving
                        frames (1: never approximate; default 2; at most 6)
     maxShift, maxTurn, edge
                        largest shift of the lake's box (24 cells), largest
                        difference between its corners' shifts (6 cells) and
                        widest strip, in samples, filled by repeating the kept
                        edge (24) that are still approximated
     forcedWhy          why a frame that was due to be approximated was
                        rendered: noKept, size, terrain, renderer, noMap,
                        shift, turn, coverage
     reused, real, forced, narrowSkipped
                        frames approximated / rendered while moving / of
                        those, forced by the checks; narrow renders skipped
     measure            true: nothing is approximated; on every frame that
                        would have been, the approximation is also computed
                        and compared with the real samples (drift)
     drift              { frames, cells, cellsDiffer, samples, samplesDiffer,
                        colourSamples, colourError, heightSamples,
                        heightError }: lake cells and their 4 samples each;
                        a cell differs when any sample's visual word does, and
                        is "noticeable" when two or more of its samples are
                        (another kind or material, or colour or light more than
                        24 of 255 off);
                        colourError sums the mean absolute difference of the
                        three colour channels (0..255) over samples that are
                        mesh samples in both; heightError sums |height
                        difference|. driftReport() gives the shares. */
(() => {
  'use strict';
  if (window.__asciiwrapsLakeCache) return;
  // The engine build this was written against: the live build of 13 Dec 2026 (client build 4b156bd0c5b3).
  // Carried over from the build of 8-10 Dec 2026 (sha256 569864e7..., 986498 bytes) by diffing the two, not
  // by guessing: in the new build every function the mod reaches (the render and frame functions, the
  // terrain query and all it can call, directly or through the table, the screen-to-world function, memcmp,
  // malloc, free) has the same instructions; only the code section starts 14 bytes later, 32 bytes of data
  // were added before address 194576 (so every address from there on, the stack's included, is 32 higher),
  // two functions were added elsewhere and some function indices moved (none the mod uses). The struct
  // offsets (renderer, frame record, the render's own frame) and the table (129, 131) are unchanged.
  // The old build is not taken any more: any other build is left as the game sent it.
  const BUILD = {
    size: 988091,
    sha256: 'c0139aa16fc97f414da22be4d2328d90d53470faa3f46a28b1d6f3cb32708160',
    // "call 285" (10 9d 02) in the render function: the lake view's terrain query and the reflection's.
    terrainCalls: [175128, 185110],
    // "call 276" (10 94 02) in the frame function: the lake's narrow render.
    narrowCall: 203493,
    render: 276, renderType: 33, terrainQuery: 285, memcmp: 97, unproject: 106, hudImport: 29, imports: 39, functions: 1011,
    malloc: 'Q', free: 'P',
  };
  // Addresses in the engine's memory (this build; each 32 higher than in the build of 8-10 Dec).
  const A = { lake: 1370784, narrow: 1370785, needFull: 1370786, cellBox: 1370788, mask: 1370820, lakeEnd: 1370820, sunShading: 1269448, gpuTerrain: 1368892,
    reflecting: 1368820, scissor: 211632, scissorEnd: 211652, mainRenderer: 1369064,
    rW: 11812, rH: 11816, rSamples: 11820, rDepthFlag: 12284, rWater: 12056 };
  const PLANES = 160, ENGINE_KEY_AT = 528, ENGINE_KEY = 208, GENERATION_AT = 8;
  const GATE = 131, TERRAIN = 129, FAR = 0x7fffffff;
  // The second plane of the map, this far above the lake's level (heights are in the level's units).
  const ABOVE = 256;
  const drift0 = () => ({ frames: 0, cells: 0, cellsDiffer: 0, cellsNoticeable: 0, samples: 0, samplesDiffer: 0, samplesNoticeable: 0, colourSamples: 0, colourError: 0, heightSamples: 0, heightError: 0 });
  const st = window.__asciiwrapsLakeCache = { patched: false, note: '', hits: 0, misses: 0, stored: 0, verified: 0, mismatches: 0, verify: false,
    every: 2, maxShift: 24, maxTurn: 6, edge: 24, reused: 0, real: 0, forced: 0, narrowSkipped: 0, measure: false, drift: drift0(),
    forcedWhy: { noKept: 0, size: 0, terrain: 0, renderer: 0, noMap: 0, shift: 0, turn: 0, coverage: 0 },
    driftReport() {
      const d = st.drift, share = (a, b) => (b ? +(a / b).toFixed(4) : 0);
      return { frames: d.frames, cellsNoticeable: share(d.cellsNoticeable, d.cells), samplesNoticeable: share(d.samplesNoticeable, d.samples), cellsDiffer: share(d.cellsDiffer, d.cells), samplesDiffer: share(d.samplesDiffer, d.samples),
        meanColourError: share(d.colourError, d.colourSamples), meanHeightError: share(d.heightError, d.heightSamples) };
    } };
  try { const n = parseInt(localStorage.getItem('asciiwraps.lakeMotionEvery'), 10); if (n >= 1 && n <= 6) st.every = n; } catch {}
  const offAll = () => { const o = window.__asciilandsPerfOff; return !!(o && (o.all || o.lakeRenderCache)); };
  const offMotion = () => { const o = window.__asciilandsPerfOff; return !!(o && (o.all || o.lakeMotion)); };
  const note = text => { st.note = text; console.info('game patches: lake-render-cache: ' + text); };

  const leb = v => { const out = []; do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v); return out; };
  const sleb = v => { const out = []; for (;;) { const b = v & 0x7f; v >>= 7; if ((v === 0 && !(b & 0x40)) || (v === -1 && (b & 0x40))) { out.push(b); return out; } out.push(b | 0x80); } };
  // The added function, with the render function's own type (16 parameters, the fifth the water level):
  //   HudWebUpdateInventory(needFull address, 5, level bits, 131, FAR)     the gate below: it may set the byte
  //   if (the byte at needFull) return;                                    then the engine goes on as after a
  //   render(all 16 parameters)                                            narrow render that asked for full
  function gateFunction() {
    const body = [0x00,
      0x41, ...sleb(A.needFull), 0x41, 5, 0x20, 4, 0xbc, 0x41, ...sleb(GATE), 0x41, ...sleb(FAR), 0x10, BUILD.hudImport,
      0x41, ...sleb(A.needFull), 0x2d, 0x00, 0x00, 0x04, 0x40, 0x0f, 0x0b];
    for (let i = 0; i < 16; i++) body.push(0x20, i);
    body.push(0x10, ...leb(BUILD.render), 0x0b);
    return body;
  }
  // The engine with the three calls pointed elsewhere, the function and the exports added; null when it is not the build above.
  function patchEngine(bytes) {
    const b = BUILD;
    if (bytes.length !== b.size) return null;
    for (const at of b.terrainCalls) if (bytes[at] !== 0x10 || bytes[at + 1] !== 0x9d || bytes[at + 2] !== 0x02) return null;
    if (bytes[b.narrowCall] !== 0x10 || bytes[b.narrowCall + 1] !== 0x94 || bytes[b.narrowCall + 2] !== 0x02) return null;
    const src = bytes.slice();
    // call <import 29>, nop; call <the added function>: each the same three bytes long.
    for (const at of b.terrainCalls) { src[at + 1] = b.hudImport; src[at + 2] = 0x01; }
    const added = leb(b.functions);
    if (added.length !== 2) return null;
    src[b.narrowCall + 1] = added[0]; src[b.narrowCall + 2] = added[1];
    const exportsAdded = [];
    for (const [name, index] of [['awT', b.terrainQuery], ['awC', b.memcmp], ['awU', b.unproject], ['awN', b.functions]]) exportsAdded.push(name.length, ...[...name].map(c => c.charCodeAt(0)), 0, ...leb(index));
    const gate = gateFunction();
    const more = { 3: [1, [b.renderType]], 7: [4, exportsAdded], 10: [1, [...leb(gate.length), ...gate]] };
    const parts = [src.subarray(0, 8)];
    let p = 8, seen = 0;
    const read = () => { let r = 0, s = 0, x; do { x = src[p++]; r += (x & 0x7f) * 2 ** s; s += 7; } while (x & 0x80); return r; };
    while (p < src.length) {
      const start = p, id = src[p++], size = read(), end = p + size;
      if (end > src.length) return null;
      if (more[id]) {
        const count = read(), [n, extra] = more[id], head = leb(count + n), rest = src.subarray(p, end);
        if (id === 3 && count !== b.functions - b.imports) return null;
        parts.push(Uint8Array.of(id, ...leb(head.length + rest.length + extra.length), ...head), rest, Uint8Array.from(extra));
        seen++;
      } else parts.push(src.subarray(start, end));
      p = end;
    }
    if (seen !== 3) return null;
    const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let o = 0;
    for (const part of parts) { out.set(part, o); o += part.length; }
    return out;
  }

  // ---- the engine's memory
  let ex = null, mem = null, u8 = null, i32 = null, f32 = null, scratch = 0, meshPassJS = null;
  const views = () => { if (!u8 || u8.buffer !== mem.buffer) { u8 = new Uint8Array(mem.buffer); i32 = new Int32Array(mem.buffer); f32 = new Float32Array(mem.buffer); } };
  const KEY = 4 + PLANES + ENGINE_KEY + (A.scissorEnd - A.scissor) + (A.lakeEnd - A.lake) + 7 * 4, RKEY = PLANES + (A.scissorEnd - A.scissor);
  const slots = new Map();   // water level bits -> slot (at most SLOTS, the least recently used one is given to a new level)
  const SLOTS = 4;
  let clock = 0;
  let cur = null;            // the lake render in progress: { slot, same, renderer, buf, reuse, measuring, map, approx }
  // A block of the engine's memory, kept in the engine's memory (so its own memcmp compares it).
  const keep = (old, at, n) => {
    if (old && old.n !== n) { ex[BUILD.free](old.at); old = null; }
    const p = old || { at: ex[BUILD.malloc](n), n };
    if (!p.at) return null;
    views(); u8.copyWithin(p.at, at, at + n);
    return p;
  };
  const same = (kept, at) => ex.awC(kept.at, at, kept.n) === 0;
  // What a terrain query writes: the samples (two words each).
  const outputs = r => { views(); return [[i32[(r + A.rSamples) >> 2], i32[(r + A.rW) >> 2] * i32[(r + A.rH) >> 2] * 8]]; };
  function keepOutputs(old, r) {
    const out = [];
    for (const [i, [at, n]] of outputs(r).entries()) { const k = keep(old && old[i], at, n); if (!k) return null; k.from = at; out.push(k); }
    return out;
  }
  const sameOutputs = (kept, r) => outputs(r).every(([at, n], i) => kept[i].from === at && kept[i].n === n && same(kept[i], at));
  const fits = (kept, r) => outputs(r).every(([at, n], i) => kept[i].from === at && kept[i].n === n);
  const restore = kept => { views(); for (const k of kept) u8.copyWithin(k.from, k.at, k.at + k.n); };
  // The lake view's key, written to the scratch block.
  function writeKey(a, b, c, d, r) {
    let o = scratch;
    i32[o >> 2] = 1; o += 4;
    u8.copyWithin(o, c, c + PLANES); o += PLANES;
    u8.copyWithin(o, c + ENGINE_KEY_AT, c + ENGINE_KEY_AT + ENGINE_KEY); o += ENGINE_KEY;
    u8.copyWithin(o, A.scissor, A.scissorEnd); o += A.scissorEnd - A.scissor;
    u8.copyWithin(o, A.lake, A.lakeEnd); o += A.lakeEnd - A.lake;
    for (const v of [a, b, d, r, i32[(r + A.rW) >> 2], i32[(r + A.rH) >> 2], i32[(r + A.rSamples) >> 2]]) { i32[o >> 2] = v; o += 4; }
  }
  function answer(kept, run, r) {
    if (st.verify) {
      run(); st.verified++;
      if (!sameOutputs(kept, r)) { st.mismatches++; return false; }
      return true;
    }
    restore(kept); st.hits++;
    return true;
  }
  function slotFor(level) {
    let slot = slots.get(level);
    if (!slot) {
      if (slots.size >= SLOTS) {
        let old = null;
        for (const [k, s] of slots) if (!old || s.used < old[1].used) old = [k, s];
        slots.delete(old[0]); slot = old[1];
        slot.full = false; slot.rfull = false; slot.fails = 0; slot.skip = 0; slot.phase = ''; slot.lastFull = false; slot.snapOk = false;
        if (slot.key) i32[slot.key.at >> 2] = 0;   // no key starts with 0: it matches nothing
      } else slot = { key: null, out: null, full: false, rkey: null, pre: null, rout: null, rfull: false, fails: 0, skip: 0, used: 0,
        // part 2
        phase: '', plan: '', lastFull: false, gated: 0, since: 0,
        snapOk: false, snap: null, snapInvd: null, snapSun: null, snapG: null, snapBox: null, snapValid: null, snapW: 0, snapH: 0, snapGen: 0 };
      slots.set(level, slot);
    }
    slot.used = ++clock;
    return slot;
  }

  // ---- part 2: where the lake plane's picture went
  // The map from this build's cell coordinates to the lake plane (world x, y at the level), as the 3x3 matrix of
  // the projective map through the engine's own answers at the four corners of `box` (cells x0, y0, x1, y1);
  // null when the engine has no answer there or the centre does not agree with it.
  const solve = (m, n) => {   // Gauss-Jordan with pivoting on an n x (n+1) system; null when singular
    for (let c = 0; c < n; c++) {
      let best = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
      if (!(Math.abs(m[best][c]) > 1e-12)) return null;
      [m[c], m[best]] = [m[best], m[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const k = m[r][c] / m[c][c]; if (k) for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j]; }
    }
    return m.map((row, i) => row[n] / row[i]);
  };
  // The projective map taking four points to four points: [h0..h8], (x, y) -> ((h0 x + h1 y + h2) / w, (h3 x + h4 y + h5) / w), w = h6 x + h7 y + h8.
  function mapOf(from, to) {
    const rows = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [u, v] = to[i];
      rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    const h = solve(rows, 8);
    return h && h.every(Number.isFinite) ? [...h, 1] : null;
  }
  const apply = (h, x, y) => { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w, w]; };
  function unproject(renderer, x, y, z) {
    const p = scratch + 512;
    i32[p >> 2] = x; i32[(p + 4) >> 2] = y; i32[(p + 8) >> 2] = z;
    if (!ex.awU(renderer, p, p + 16)) return null;
    views();
    const out = [f32[(p + 16) >> 2], f32[(p + 20) >> 2]];
    return Number.isFinite(out[0]) && Number.isFinite(out[1]) ? out : null;
  }
  function planeMap(renderer, box, z) {
    const [x0, y0, x1, y1] = box;
    if (!(x1 - x0 >= 2) || !(y1 - y0 >= 2)) return null;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]], world = [];
    for (const [x, y] of corners) { const w = unproject(renderer, x, y, z); if (!w) return null; world.push(w); }
    // Cell coordinates relative to the box's centre keep the numbers small; world ones relative to the first corner.
    const o = world[0], g = mapOf(corners.map(([x, y]) => [x - cx, y - cy]), world.map(([x, y]) => [x - o[0], y - o[1]]));
    if (!g) return null;
    const mx = Math.round(cx), my = Math.round(cy), mid = unproject(renderer, mx, my, z);
    if (!mid) return null;
    const [gx, gy, gw] = apply(g, mx - cx, my - cy), size = Math.hypot(world[3][0] - o[0], world[3][1] - o[1]) || 1;
    if (!(gw > 0) || Math.hypot(gx + o[0] - mid[0], gy + o[1] - mid[1]) > size * 2e-3) return null;
    return { g, cx, cy, ox: o[0], oy: o[1] };
  }
  const invert = m => {
    const [a, b, c, d, e, f, g, h, i] = m, A0 = e * i - f * h, B0 = c * h - b * i, C0 = b * f - c * e, det = a * A0 + d * B0 + g * C0;
    if (!(Math.abs(det) > 1e-18)) return null;
    return [A0, B0, C0, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map(v => v / det);
  };
  const multiply = (p, q) => { const out = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(p[r * 3] * q[c] + p[r * 3 + 1] * q[3 + c] + p[r * 3 + 2] * q[6 + c]); return out; };
  // From this frame's cells to the kept frame's cells: now -> plane -> then. With the checks that it is a small,
  // limited shift over the lake's box; a string says why not (then: render for real).
  function motionMap(now, then, box, loose) {
    const inv = invert(then.g);
    if (!inv) return 'noMap';
    // plane coordinates: now's are relative to (now.ox, now.oy), then's to (then.ox, then.oy)
    const shift = [1, 0, now.ox - then.ox, 0, 1, now.oy - then.oy, 0, 0, 1];
    const h = multiply(inv, multiply(shift, now.g));
    const [x0, y0, x1, y1] = box, pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, (y0 + y1) / 2]], moved = [];
    for (const [x, y] of pts) {
      const [u, v, w] = apply(h, x - now.cx, y - now.cy);
      if (!(w > 0) || !Number.isFinite(u) || !Number.isFinite(v)) return 'noMap';
      const dx = u + then.cx - x, dy = v + then.cy - y;
      if (!loose && !(Math.hypot(dx, dy) <= st.maxShift)) return 'shift';
      moved.push([dx, dy]);
    }
    // No sharp turn or zoom: the corners move within maxTurn cells of the centre. (Walking alone already moves
    // the near edge of the lake more than the far one.)
    if (!loose) for (const [dx, dy] of moved) if (Math.hypot(dx - moved[4][0], dy - moved[4][1]) > st.maxTurn) return 'turn';
    return { h, nowCx: now.cx, nowCy: now.cy, thenCx: then.cx, thenCy: then.cy };
  }
  const scissorNow = (w, h) => [Math.max(0, i32[A.scissor >> 2]), Math.max(0, i32[(A.scissor + 4) >> 2]), Math.min(w, i32[(A.scissor + 8) >> 2]), Math.min(h, i32[(A.scissor + 12) >> 2])];
  const cellBoxNow = () => [i32[A.cellBox >> 2], i32[(A.cellBox + 4) >> 2], i32[(A.cellBox + 8) >> 2], i32[(A.cellBox + 12) >> 2]];
  // For every sample of `rect` (x0, y0, x1, y1 in samples of a w-wide buffer), the index of the kept sample that
  // shows the same point (the nearest one; clamped into `valid`, the kept render's own rect).
  // m maps the lake plane (height z0), m1 the plane dz above it. A first guess through m finds a kept sample; its
  // height says how far between the two planes the point it shows is, and the guess is made again for that
  // height: so what stands above the water (or is mirrored below it) moves by its own parallax.
  // heights: { f32, at (the kept samples, in words), z0, dz }, or null for the plane alone.
  // A cell coordinate c is the sample coordinate 2c + 2 (as in the engine's screen-to-world function).
  function sampleMap(m, m1, rect, valid, w, old, heights) {
    const [x0, y0, x1, y1] = rect, [vx0, vy0, vx1, vy1] = valid, n = (x1 - x0) * (y1 - y0);
    const map = old && old.length >= n ? old : new Int32Array(n), h = m.h, g = m1 ? m1.h : null;
    const hf = heights && g ? heights.f32 : null, hat = hf ? heights.at : 0, z0 = hf ? heights.z0 : 0, kz = hf ? 1 / heights.dz : 0;
    let o = 0;
    for (let y = y0; y < y1; y++) {
      const cy = (y + 0.5 - 2) / 2 - m.nowCy, cxFirst = (x0 + 0.5 - 2) / 2 - m.nowCx;
      let X = h[0] * cxFirst + h[1] * cy + h[2], Y = h[3] * cxFirst + h[4] * cy + h[5], W = h[6] * cxFirst + h[7] * cy + h[8];
      const dX = h[0] / 2, dY = h[3] / 2, dW = h[6] / 2;
      let X1 = 0, Y1 = 0, W1 = 1, dX1 = 0, dY1 = 0, dW1 = 0;
      if (hf) {
        const cy1 = (y + 0.5 - 2) / 2 - m1.nowCy, cx1 = (x0 + 0.5 - 2) / 2 - m1.nowCx;
        X1 = g[0] * cx1 + g[1] * cy1 + g[2]; Y1 = g[3] * cx1 + g[4] * cy1 + g[5]; W1 = g[6] * cx1 + g[7] * cy1 + g[8];
        dX1 = g[0] / 2; dY1 = g[3] / 2; dW1 = g[6] / 2;
      }
      for (let x = x0; x < x1; x++, X += dX, Y += dY, W += dW, X1 += dX1, Y1 += dY1, W1 += dW1) {
        const k = 1 / W, px = (X * k + m.thenCx) * 2 + 2, py = (Y * k + m.thenCy) * 2 + 2;
        let sx = Math.floor(px), sy = Math.floor(py);
        if (!(sx >= vx0)) sx = vx0; else if (sx >= vx1) sx = vx1 - 1;
        if (!(sy >= vy0)) sy = vy0; else if (sy >= vy1) sy = vy1 - 1;
        if (hf) {
          const height = hf[hat + (sy * w + sx) * 2 + 1], t = (height - z0) * kz;
          if (t > 0.004 || t < -0.004) {
            if (t > -4 && t < 4) {
              const k1 = 1 / W1, qx = (X1 * k1 + m1.thenCx) * 2 + 2, qy = (Y1 * k1 + m1.thenCy) * 2 + 2;
              sx = Math.floor(px + (qx - px) * t); sy = Math.floor(py + (qy - py) * t);
              if (!(sx >= vx0)) sx = vx0; else if (sx >= vx1) sx = vx1 - 1;
              if (!(sy >= vy0)) sy = vy0; else if (sy >= vy1) sy = vy1 - 1;
            }
          }
        }
        map[o++] = sy * w + sx;
      }
    }
    return map;
  }
  // The kept samples, put where the map says: two words a sample into dst (an Int32Array at dstAt words).
  function gather2(map, rect, w, src, srcAt, dst, dstAt) {
    const [x0, y0, x1, y1] = rect;
    let o = 0;
    for (let y = y0; y < y1; y++) for (let at = dstAt + (y * w + x0) * 2, end = at + (x1 - x0) * 2; at < end; at += 2) { const s = srcAt + map[o++] * 2; dst[at] = src[s]; dst[at + 1] = src[s + 1]; }
  }
  function gather1(map, rect, w, src, srcAt, dst, dstAt) {
    const [x0, y0, x1, y1] = rect;
    let o = 0;
    for (let y = y0; y < y1; y++) for (let at = dstAt + y * w + x0, end = at + (x1 - x0); at < end; at++) dst[at] = src[srcAt + map[o++]];
  }
  // Keeps the samples of a real render as it stands now (after each of its stages; the last one stays).
  function snapshot(c, frame) {
    const slot = c.slot, r = c.renderer, [[at, n]] = outputs(r), w = i32[(r + A.rW) >> 2], h = i32[(r + A.rH) >> 2];
    slot.snap = keep(slot.snap, at, n);
    if (!slot.snap) { slot.snapOk = false; return; }
    slot.snapW = w; slot.snapH = h; slot.snapValid = scissorNow(w, h);
    if (frame) {
      // The lake view's mesh pass: its sun bytes and fog depth too.
      const sun = i32[frame + 3], invd = i32[frame + 29];
      slot.snapSun = sun ? keep(slot.snapSun, sun, w * h) : null;
      slot.snapInvd = invd ? keep(slot.snapInvd, invd, w * h * 4) : null;
    }
    slot.snapOk = c.snapStart;
  }
  // Whether this lake render can be approximated, and how: { m, m1, rect, w, h, z }; a string says why not.
  function approximation(slot, r, z) {
    if (!slot.snapOk || !slot.snap || !slot.snapG) return 'noKept';
    const w = i32[(r + A.rW) >> 2], h = i32[(r + A.rH) >> 2];
    if (slot.snapW !== w || slot.snapH !== h || slot.snap.n !== w * h * 8) return 'size';
    if (slot.snapGen !== i32[(scratch + 4 + PLANES + GENERATION_AT) >> 2]) return 'terrain';
    const main = i32[A.mainRenderer >> 2];
    if (!main || i32[main >> 2] !== r) return 'renderer';
    const box = cellBoxNow(), now = planeMap(main, box, z);
    if (!now) return 'noMap';
    const m = motionMap(now, slot.snapG.g0, box);
    if (typeof m === 'string') return m;
    // The plane above: when the engine has no answer for it, the lake plane's map alone is used.
    const above = slot.snapG.g1 ? planeMap(main, box, z + ABOVE) : null, m1 = above ? motionMap(above, slot.snapG.g1, box, true) : null;
    // What is asked for must lie in what was kept, give or take `edge` samples (those repeat the kept edge).
    const rect = scissorNow(w, h), [vx0, vy0, vx1, vy1] = slot.snapValid, edge = st.edge;
    if (!(rect[2] > rect[0]) || !(rect[3] > rect[1])) return 'coverage';
    for (const [sx, sy] of [[rect[0], rect[1]], [rect[2], rect[1]], [rect[0], rect[3]], [rect[2], rect[3]]]) {
      const [u, v] = apply(m.h, (sx - 2) / 2 - m.nowCx, (sy - 2) / 2 - m.nowCy), px = (u + m.thenCx) * 2 + 2, py = (v + m.thenCy) * 2 + 2;
      if (!(px >= vx0 - edge && px <= vx1 + edge && py >= vy0 - edge && py <= vy1 + edge)) return 'coverage';
    }
    return { m, m1: m1 && typeof m1 !== 'string' ? m1 : null, rect, w, h, z };
  }
  // Drift: the approximated samples (c.approx, the rect's rows) against the real ones, over the lake's cells.
  function compare(c) {
    const r = c.renderer, w = c.plan.w, [x0, y0, x1, y1] = c.plan.rect, rw = x1 - x0, buf = i32[(r + A.rSamples) >> 2] >> 2, approx = c.approx;
    const mask = i32[A.mask >> 2], cellsW = (w - 4) >> 1, box = cellBoxNow(), d = drift0();
    for (let cy = Math.max(0, box[1]); cy < box[3]; cy++) for (let cx = Math.max(0, box[0]); cx < box[2]; cx++) {
      if (!u8[mask + cy * cellsW + cx]) continue;
      let differs = false, inside = true, noticed = 0;
      for (let k = 0; k < 4 && inside; k++) {
        const sx = cx * 2 + 2 + (k & 1), sy = cy * 2 + 2 + (k >> 1);
        if (sx < x0 || sx >= x1 || sy < y0 || sy >= y1) { inside = false; break; }
        const a = approx[((sy - y0) * rw + (sx - x0)) * 2], a1 = approx[((sy - y0) * rw + (sx - x0)) * 2 + 1];
        const b = i32[buf + (sy * w + sx) * 2], b1 = i32[buf + (sy * w + sx) * 2 + 1];
        d.samples++;
        if (a !== b) { d.samplesDiffer++; differs = true; }
        // Mesh samples (bit 27) carry a 15-bit colour; the others a material (16 bits) and a light byte.
        let seen = false;
        if ((a >>> 24) & 8 && (b >>> 24) & 8) {
          const error = (Math.abs((a & 31) - (b & 31)) + Math.abs(((a >> 5) & 31) - ((b >> 5) & 31)) + Math.abs(((a >> 10) & 31) - ((b >> 10) & 31))) / 3 * (255 / 31);
          d.colourSamples++; d.colourError += error;
          seen = error > 24 || Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)) > 24;
        } else if (((a ^ b) >>> 24) & 8) seen = true;
        else seen = (a & 0xffff) !== (b & 0xffff) || Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)) > 24;
        if (seen) { d.samplesNoticeable++; noticed++; }
        HEIGHT[0] = a1; const ha = HEIGHT_F[0]; HEIGHT[0] = b1; const hb = HEIGHT_F[0];
        if (Number.isFinite(ha) && Number.isFinite(hb) && Math.abs(ha) < 1e6 && Math.abs(hb) < 1e6) { d.heightSamples++; d.heightError += Math.abs(ha - hb); }
      }
      if (!inside) continue;
      d.cells++; if (differs) d.cellsDiffer++;
      if (noticed >= 2) d.cellsNoticeable++;
    }
    c.drift = d;
  }
  const HEIGHT = new Int32Array(1), HEIGHT_F = new Float32Array(HEIGHT.buffer);
  function commitDrift() {
    const c = cur;
    if (!c || !c.drift) return;
    st.drift.frames++;
    for (const k of Object.keys(c.drift)) if (k !== 'frames') st.drift[k] += c.drift[k];
    c.drift = null;
  }

  // The gate before a lake's narrow render (the added function calls it with the level's bits): a new frame for
  // that lake. Sets the byte that makes the engine skip to its full render when the last one ended in full.
  function gate(level) {
    views();
    if (offAll() || !scratch) return;
    const slot = slotFor(level);
    slot.phase = 'gated';
    if (offMotion() || u8[A.sunShading]) return;
    if (slot.lastFull && (slot.gated = (slot.gated + 1) % 30)) { u8[A.needFull] = 1; st.narrowSkipped++; }
  }

  function terrain(a, b, c, d, r) {
    const run = () => ex.awT(a, b, c, d, r);
    views();
    if (offAll() || !scratch || u8[A.lake] !== 1 || u8[A.sunShading] || u8[A.gpuTerrain] || u8[r + A.rDepthFlag]) { commitDrift(); cur = null; return run(); }
    if (u8[A.reflecting] !== 1) {
      // The lake view.
      commitDrift();
      const level = i32[(r + A.rWater) >> 2], slot = slotFor(level), narrow = u8[A.narrow] === 1;
      // A full render right after this lake's narrow render belongs to the same frame.
      const newFrame = narrow || slot.phase !== 'narrow';
      slot.phase = narrow ? 'narrow' : 'done';
      slot.lastFull = !narrow;
      writeKey(a, b, c, d, r);
      const matched = !!slot.key && ex.awC(scratch, slot.key.at, KEY) === 0;
      cur = { slot, same: matched, renderer: r, buf: i32[(r + A.rSamples) >> 2], reuse: false, measuring: false, snapStart: false, plan: null, map: null, approx: null, drift: null };
      if (matched) {
        // Camera still: exact.
        slot.plan = 'real'; slot.since = 0; slot.snapOk = false;
        if (slot.full && fits(slot.out, r)) { if (!answer(slot.out, run, r)) slot.full = false; return; }
        run();
        slot.out = keepOutputs(slot.out, r); slot.full = !!slot.out;
        st.misses++; if (slot.full) st.stored++;
        return;
      }
      // The camera moved (or something the terrain depends on changed).
      const keyWas = !!slot.key;
      slot.key = keep(slot.key, scratch, KEY); slot.full = false; slot.rfull = false; slot.fails = 0; slot.skip = 0;
      st.misses++;
      if (offMotion()) { slot.snapOk = false; return run(); }
      const every = Math.max(1, Math.min(6, st.every | 0));
      if (newFrame) slot.plan = keyWas && slot.snapOk && slot.since < every - 1 ? 'reuse' : 'real';
      const z = Math.trunc(f32[(r + A.rWater) >> 2]);
      if (slot.plan === 'reuse') {
        const plan = approximation(slot, r, z);
        if (typeof plan !== 'string') {
          if (newFrame) slot.since++;
          cur.plan = plan;
          cur.map = sampleMap(plan.m, plan.m1, plan.rect, slot.snapValid, plan.w, slot.map, { f32, at: slot.snap.at >> 2, z0: plan.z, dz: ABOVE });
          slot.map = cur.map;
          if (st.measure) {
            // Not shown: only compared with the real render that runs now (which does not replace what is kept).
            const [x0, y0, x1, y1] = plan.rect, approx = new Int32Array((x1 - x0) * (y1 - y0) * 2), shifted = [0, 0, x1 - x0, y1 - y0];
            gather2(cur.map, shifted, x1 - x0, i32, slot.snap.at >> 2, approx, 0);
            cur.approx = approx; cur.measuring = true;
            run(); compare(cur);
            return;
          }
          gather2(cur.map, plan.rect, plan.w, i32, slot.snap.at >> 2, i32, cur.buf >> 2);
          cur.reuse = true;
          if (newFrame) st.reused++;
          return;
        }
        // The checks say no: this frame is a real one after all.
        slot.plan = 'real';
        if (newFrame) { st.forced++; st.forcedWhy[plan] = (st.forcedWhy[plan] || 0) + 1; }
      }
      // A real render: what it shows is kept for the next frames.
      slot.since = 0;
      if (newFrame) st.real++;
      const main = i32[A.mainRenderer >> 2];
      const g0 = main && i32[main >> 2] === r ? planeMap(main, cellBoxNow(), z) : null;
      slot.snapG = g0 ? { g0, g1: planeMap(main, cellBoxNow(), z + ABOVE) } : null;
      slot.snapGen = i32[(scratch + 4 + PLANES + GENERATION_AT) >> 2];
      cur.snapStart = !!slot.snapG;
      run();
      snapshot(cur, 0);
      return;
    }
    // The reflection.
    const c0 = cur;
    if (!c0 || c0.renderer !== r) return run();
    if (c0.reuse) return;                       // approximated frame: the samples are already there
    if (c0.measuring) { run(); compare(c0); return; }
    const slot = c0.slot;
    if (!c0.same) { slot.rfull = false; run(); if (c0.snapStart) snapshot(c0, 0); return; }
    const samples = outputs(r)[0];
    u8.copyWithin(scratch, c, c + PLANES); u8.copyWithin(scratch + PLANES, A.scissor, A.scissorEnd);
    if (slot.rfull && ex.awC(scratch, slot.rkey.at, RKEY) === 0 && slot.pre.from === samples[0] && slot.pre.n === samples[1] && same(slot.pre, samples[0]) && fits(slot.rout, r)) {
      slot.fails = 0;
      if (!answer(slot.rout, run, r)) slot.rfull = false;
      return;
    }
    st.misses++;
    if (slot.rfull) slot.fails++;
    slot.rfull = false;
    // Samples that keep changing under a still camera (something moving in the lake view): keep trying, but rarely.
    if (slot.fails >= 8 && (slot.skip = (slot.skip + 1) % 32)) return run();
    slot.rkey = keep(slot.rkey, scratch, RKEY);
    slot.pre = keep(slot.pre, samples[0], samples[1]);
    if (slot.pre) slot.pre.from = samples[0];
    run();
    slot.rout = slot.rkey && slot.pre ? keepOutputs(slot.rout, r) : null;
    slot.rfull = !!slot.rout;
    if (slot.rfull) st.stored++;
  }

  // The GPU mesh pass (GpuMeshPassJS(frame record)): skipped on an approximated lake render, kept after a real one.
  function meshPass(framePtr) {
    const c = cur;
    if (!c || !ex) return meshPassJS(framePtr);
    views();
    const f = framePtr >> 2;
    if (u8[A.lake] !== 1 || i32[f + 2] !== c.buf || offAll()) return meshPassJS(framePtr);
    const refl = i32[f + 4] !== 0;
    if (c.reuse) {
      if (!refl) {
        const slot = c.slot, plan = c.plan, sun = i32[f + 3], invd = i32[f + 29];
        if (sun && slot.snapSun) gather1(c.map, plan.rect, plan.w, u8, slot.snapSun.at, u8, sun);
        if (invd && slot.snapInvd) gather1(c.map, plan.rect, plan.w, i32, slot.snapInvd.at >> 2, i32, invd >> 2);
      }
      return 1;
    }
    const done = meshPassJS(framePtr);
    views();
    if (c.measuring) { if (done === 1) compare(c); return done; }
    if (!c.same && c.snapStart) { if (done === 1) snapshot(c, refl ? 0 : f); else c.slot.snapOk = false; }
    return done;
  }

  // For the tests only (scripts/builtin-mods-tests.js sets the name before this script runs): the map's parts.
  if (window.__asciiwrapsLakeCacheTest) window.__asciiwrapsLakeCacheTest = { planeMap, motionMap, sampleMap, apply, engine(e, m, s) { ex = e; mem = m; scratch = s; views(); } };

  // ---- the engine's load
  const instantiate = WebAssembly.instantiate;
  const isBytes = v => v instanceof ArrayBuffer || ArrayBuffer.isView(v);
  WebAssembly.instantiate = function (source, imports) {
    if (!isBytes(source) || st.patched || st.note) return instantiate.apply(this, arguments);
    const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    const plain = () => instantiate.call(WebAssembly, source, imports);
    const hud = imports && imports.a && imports.a.D, mesh = imports && imports.a && imports.a.l;
    if (bytes.length !== BUILD.size || typeof hud !== 'function' || typeof mesh !== 'function') { note('not the engine build it was written for; left as it is'); return plain(); }
    return crypto.subtle.digest('SHA-256', bytes).then(digest => {
      const hex = [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, '0')).join('');
      const patched = hex === BUILD.sha256 ? patchEngine(bytes) : null;
      if (!patched) { note('not the engine build it was written for; left as it is'); return plain(); }
      // HudWebUpdateInventory(items, capacity, wood, stone, visible): visible is 0 or 1. The terrain query's last
      // argument is the renderer's address, its fourth the patch callback's table index (129), its second 5;
      // the gate's are FAR, 131 and 5.
      meshPassJS = mesh;
      const a = Object.assign({}, imports.a, {
        D(p0, p1, p2, p3, p4) {
          if (p4 > 65535 && p1 === 5) { if (p3 === TERRAIN) return terrain(p0, p1, p2, p3, p4); if (p3 === GATE && p4 === FAR) return gate(p2); }
          return hud(p0, p1, p2, p3, p4);
        },
        l(frame) { return meshPass(frame); },
      });
      return instantiate.call(WebAssembly, patched, Object.assign({}, imports, { a })).then(result => {
        const e = result.instance.exports;
        mem = Object.values(e).find(v => v instanceof WebAssembly.Memory) || null;
        if (['awT', 'awC', 'awU', BUILD.malloc, BUILD.free].some(k => typeof e[k] !== 'function') || !mem) throw new Error('lake-render-cache: exports missing');
        ex = e; st.patched = true;
        note('applied');
        return result;
      });
    }).catch(err => {
      // Anything unexpected: the engine as the game sent it.
      ex = null; st.patched = false;
      note('could not be applied (' + String(err && err.message || err).slice(0, 120) + '); left as it is');
      return plain();
    });
  };
  // The scratch block for keys, asked for once the engine runs (never during its start-up).
  const ready = setInterval(() => {
    if (st.note && !st.patched) return clearInterval(ready);
    if (!ex || window.Web_IsInGameReady?.() !== 1) return;
    clearInterval(ready);
    scratch = ex[BUILD.malloc](1024);
  }, 500);
})();
