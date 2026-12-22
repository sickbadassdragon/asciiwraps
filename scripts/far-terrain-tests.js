'use strict';
/* Tests for far-terrain's camera (builtin-mods/far-terrain/page.js, the block
   between "// <camera>" and "// </camera>": treeRows and modelRows). Since
   1.5.1 a mesh pass with no tree in it (a bare mountainside: measured Dec 10,
   no mesh at all in the pass for every yaw from 100 to 250 degrees) takes the
   camera from the engine's camera values instead of drawing nothing. The
   fixtures are camera rows a tree gave in the world (region 21,-13, telescope,
   three yaws and pitches 8 to 18, two window sizes), with the camera values of
   the same pass. Also the clearings (1.6.1) and the torch placement (1.7.0).
   Since far-terrain 2.0.0 also the Screenshot camera mod
   (builtin-mods/screenshot-camera), which was far-terrain 1.9.0's camera:
   its patches and pure helpers, and the small contract between the two
   page scripts (each works without the other). Plain node, no Electron.
   Run by scripts/check.js. */
const fs = require('fs');
const path = require('path');

const results = { passed: 0, failed: 0 };
function test(name, fn) {
  try { fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }

function camera() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'builtin-mods', 'far-terrain', 'page.js'), 'utf8');
  const a = src.indexOf('// <camera>'), b = src.indexOf('// </camera>');
  assert(a > 0 && b > a, 'page.js has the camera block');
  return new Function(src.slice(a, b) + '\nreturn { treeRows, modelRows, DRAW_WORDS, LENS, FOCAL };')();
}

// Tree rows from the world (k = |pose - E|, the calibrated K of that session).
const SEEN = [
  { h: 214, ofs: [178, 107], pose: { x: -327.2536316, y: -647.0632324, z: 4109.356445 }, cam: [1, 8, -327.2536316, -551.0632324, 4237.356445, 0, 0.6299999952],
    P0: [1.890000017, 1.309022291e-8, 796.5093775], P1: [4.52507283e-9, 0.2630371668, 0.1169754132, -243.5736439], D: [-3.940922109e-11, 0.004731308025, 3.600824566], E: [-327.2536306, -761.0632324] },
  { h: 214, ofs: [178, 107], pose: { x: -327.2536316, y: -647.0632324, z: 4109.356445 }, cam: [1, 14, -343.9238586, -552.5216675, 4237.356445, 10, 0.6299999952],
    P0: [1.861286617, 0.3281950316, 999.4757434], P1: [-0.07939757371, 0.4502859801, 0.1146161782, -157.304472], D: [-0.0008215829619, 0.004659428853, 3.285448204], E: [-307.4577407, -759.3313165] },
  { h: 214, ofs: [178, 107], pose: { x: -327.2536316, y: -647.0632324, z: 4109.356445 }, cam: [1, 18, -279.2530518, -563.9251099, 4237.356445, 329.9996033, 0.6299999952],
    P0: [1.636781503, -0.9450113567, 102.1605933], P1: [0.2920245549, 0.5057932767, 0.1123435481, -2.554536852], D: [0.002365682442, 0.004097416406, 3.964834777], E: [-384.2543179, -745.7897322] },
  { h: 230, ofs: [155, 115], pose: { x: -327.2536316, y: -647.0632324, z: 4109.356445 }, cam: [1, 8, -327.254303, -551.0632324, 4237.356445, 0.0003999999899, 0.6999999881],
    P0: [2.099999886, 0.00001467264329, 842.242087], P1: [-0.000002046599526, 0.2922634872, 0.1299726732, -274.3154503], D: [-3.408920207e-8, 0.004891304452, 3.693232994], E: [-327.2528789, -755.0632324] },
];
// A point's sample x, y and dist (page.js's convention).
function project(p, ofs, x, y, z) {
  const d = p.D[0] * x + p.D[1] * y + p.D[2];
  return [ofs[0] + (p.P0[0] * x + p.P0[1] * y + p.P0[2] - ofs[0]) / d, ofs[1] + (p.P1[0] * x + p.P1[1] * y + p.P1[2] * z + p.P1[3] - ofs[1]) / d, d];
}
const kOf = s => Math.hypot(s.pose.x - s.E[0], s.pose.y - s.E[1]);

function run() {
  const C = camera();

  test('model camera: matches the tree rows seen in the world within 0.25 samples, 0.01 % of distance, 0.4 to 60 km', () => {
    for (const s of SEEN) {
      const m = C.modelRows(s.h, s.ofs[0], s.ofs[1], kOf(s), s.pose, s.cam);
      assert(m && m.src === 'model', 'a camera');
      const len = Math.hypot(s.D[0], s.D[1]), fw = [s.D[0] / len, s.D[1] / len], rt = [fw[1], -fw[0]];
      assert(Math.hypot(m.fwd[0] - fw[0], m.fwd[1] - fw[1]) < 1e-4, `view direction (yaw ${s.cam[5]})`);
      let n = 0;
      for (const r of [400, 1500, 5000, 20000, 60000]) for (const side of [-0.45, 0, 0.45]) for (const dz of [-6000, -1500, 0, 800]) {
        const x = s.E[0] + r * (fw[0] + side * rt[0]), y = s.E[1] + r * (fw[1] + side * rt[1]), z = s.pose.z + dz;
        const a = project(s, s.ofs, x, y, z), b = project(m, s.ofs, x, y, z);
        if (a[1] < -50 || a[1] > s.h + 50) continue;
        n++;
        const e = Math.hypot(a[0] - b[0], a[1] - b[1]);
        assert(e < 0.25, `yaw ${s.cam[5]} pitch ${s.cam[1]} h ${s.h}: ${r} m, side ${side}, dz ${dz}: ${e.toFixed(3)} samples off`);
        assert(Math.abs(a[2] / b[2] - 1) < 1e-4, `distance off by ${a[2] / b[2] - 1}`);
      }
      assert(n > 20, 'enough points on screen');
    }
  });

  // A frame record (words as gpu-renderer.js's F) with the given draws: [data word, 28 instance floats].
  function frame(h, ofs, draws) {
    const words = 64 + draws.length * C.DRAW_WORDS, buf = new ArrayBuffer(words * 4);
    const i32 = new Int32Array(buf), u32 = new Uint32Array(buf), f32 = new Float32Array(buf);
    i32[0] = 356; i32[1] = h; i32[5] = 1; i32[6] = draws.length; u32[7] = 64 * 4; f32[20] = ofs[0]; f32[21] = ofs[1];
    draws.forEach((d, i) => { u32[64 + i * C.DRAW_WORDS] = d[0]; f32.set(d[1], 64 + i * C.DRAW_WORDS + 1); });
    return { i32, u32, f32 };
  }
  // A tree's instance for camera rows p: m = P L + offset, with L = [[a, b, 0], [-b, a, 0], [0, 0, 16 s]] at (tx, ty, tz).
  function tree(p, ofs, ang, s, t) {
    const a = s * Math.cos(ang), b = s * Math.sin(ang);
    const L = [[a, b, 0], [-b, a, 0], [0, 0, 16 * s]];
    const row = (P, w) => [P[0] * L[0][0] + P[1] * L[1][0], P[0] * L[0][1] + P[1] * L[1][1], (P[2] || 0) * L[2][2], P[0] * t[0] + P[1] * t[1] + (P[2] || 0) * t[2] + w];
    const m0 = row([p.P0[0], p.P0[1], 0], p.P0[2]), m1 = row([p.P1[0], p.P1[1], p.P1[2]], p.P1[3]), d = row([p.D[0], p.D[1], 0], p.D[2]);
    const m2 = [0, 0, 16 * s, t[2]];
    return [...m0, ...m1, ...m2, ...d, a, b, 0, 0, -b, a, 0, 0, 0, 0, 16 * s, 0];
  }

  test('tree camera: a tree built from the rows gives them back; a rock (tilted) is passed over', () => {
    const s = SEEN[1], k = kOf(s);
    const rock = new Array(28).fill(0.5);
    const f = frame(s.h, s.ofs, [[0, new Array(28).fill(0)], [7, rock], [9, tree(s, s.ofs, 0.7, 1.3, [-200, -400, 3000])]]);
    const p = C.treeRows(f.i32, f.u32, f.f32, 0, k, s.pose);
    assert(p && p.src === 'tree', 'a camera from the tree');
    for (const [name, i] of [['P0', 3], ['P1', 4], ['D', 3]]) for (let j = 0; j < i; j++)
      assert(Math.abs(p[name][j] - s[name][j]) <= 2e-5 * Math.max(1, Math.abs(s[name][j])), `${name}[${j}] ${p[name][j]} against ${s[name][j]}`);
  });

  test('the bug of 1.5.0: a pass with no tree (none at all, or only rocks) has no tree camera, but a model camera', () => {
    const s = SEEN[0];
    for (const draws of [[], [[0, new Array(28).fill(0)]], [[7, new Array(28).fill(0.5)]]]) {
      const f = frame(s.h, s.ofs, draws);
      assert(C.treeRows(f.i32, f.u32, f.f32, 0, 116, s.pose) === null, 'no tree camera');
      const m = C.modelRows(f.i32[1], f.f32[20], f.f32[21], 116, s.pose, s.cam);
      assert(m && m.src === 'model' && [...m.P0, ...m.P1, ...m.D].every(Number.isFinite), 'a model camera');
    }
  });

  test('model camera: no camera from missing or bad camera values', () => {
    const s = SEEN[0], ok = c => C.modelRows(s.h, s.ofs[0], s.ofs[1], 116, s.pose, c);
    assert(ok(s.cam), 'good values');
    assert(ok(null) === null, 'none');
    assert(ok(s.cam.slice(0, 6)) === null, 'too few');
    assert(ok(s.cam.map((v, i) => i === 6 ? 0 : v)) === null, 'zoom 0');
    assert(ok(s.cam.map((v, i) => i === 3 ? NaN : v)) === null, 'NaN');
    assert(ok(s.cam.map((v, i) => i === 1 ? 85 : v)) === null, 'straight down');
    assert(C.modelRows(0, s.ofs[0], s.ofs[1], 116, s.pose, s.cam) === null, 'no rows');
  });

  test('model camera: the constants as measured (f = 3 zoom, focal = 28/15 h)', () => {
    assert(C.LENS === 3 && Math.abs(C.FOCAL - 28 / 15) < 1e-12, 'constants');
    for (const s of SEEN) {
      const f = Math.hypot(s.P0[0], s.P0[1]), g = Math.hypot(s.D[0], s.D[1]);
      assert(Math.abs(f / s.cam[6] - C.LENS) < 1e-5, `lens ${f / s.cam[6]}`);
      assert(Math.abs(f / (g * s.h) - C.FOCAL) < 1e-5, `focal ${f / (g * s.h)}`);
    }
  });

  // 1.6.1: the towns' clearings (the block between "// <clearing>" and "// </clearing>").
  const src = fs.readFileSync(path.join(__dirname, '..', 'builtin-mods', 'far-terrain', 'page.js'), 'utf8');
  const a = src.indexOf('// <clearing>'), b = src.indexOf('// </clearing>');
  test('page.js has the clearing block', () => assert(a > 0 && b > a, 'clearing marks'));
  const clearingOf = a > 0 && b > a ? new Function(src.slice(a, b) + '\nreturn clearingOf;')() : null;
  // One run of FTB1 columns: 4 m cells from the region's south-west corner.
  const runs = list => ({ i: list.map(r => r[0]), j: list.map(r => r[1]), len: list.map(r => r[2]), rows: list.map(r => r[3]) });
  const N = 129, SP = 16, HALF = 1024, at = (w, x, y) => w[((y + HALF) / SP) * N + (x + HALF) / SP];

  test('clearing: none without runs; full on and next to a building, none past the margin, falling in between', () => {
    if (!clearingOf) throw new Error('no clearingOf');
    assert(clearingOf(null, 0, 0, N, SP, HALF, 8, 24) === null && clearingOf(runs([]), 0, 0, N, SP, HALF, 8, 24) === null, 'no runs: null');
    // A 12 x 8 m house whose south-west corner is region-local (0, 0): cells 256, 256, 3 along x, 2 along y.
    const w = clearingOf(runs([[256, 256, 3, 2]]), 0, 1, N, SP, HALF, 8, 24);
    assert(w && w.length === N * N, 'a mask per tile point');
    assert(at(w, 0, 0) === 255 && at(w, 16, 0) === 255, 'on the house: 255');
    assert(at(w, -32, 0) === 0 && at(w, 0, 32) === 0, '32 m and 24 m off: past the margin (24 m)');
    assert(at(w, 0, 16) === 255, '8 m off: still full');
    assert(at(w, 32, 0) > 0 && at(w, 32, 0) < 255, '20 m off: part way, ' + at(w, 32, 0));
    assert(at(w, -16, 0) === 128 && at(w, 0, -16) === 128, '16 m off: half way (smoothstep), ' + at(w, -16, 0));
    let n = 0; for (const v of w) if (v) n++;
    assert(n > 4 && n < 30, 'only around the house: ' + n + ' points');
  });

  test('clearing: the highest of overlapping runs, the corners of the region kept in range', () => {
    const w = clearingOf(runs([[0, 0, 4, 4], [508, 508, 4, 4], [0, 0, 1, 1]]), 0, 3, N, SP, HALF, 8, 24);
    assert(at(w, -1024, -1024) === 255 && at(w, 1024, 1024) === 255, 'corners');
    assert(at(w, 0, 0) === 0, 'the middle untouched');
  });

  // 1.7.0: where a torch is drawn against the columns (the block between "// <torchPlace>" and "// </torchPlace>").
  const ta = src.indexOf('// <torchPlace>'), tb = src.indexOf('// </torchPlace>');
  test('page.js has the torchPlace block', () => assert(ta > 0 && tb > ta, 'torchPlace marks'));
  const torchPlace = ta > 0 && tb > ta ? new Function(src.slice(ta, tb) + '\nreturn torchPlace;')() : null;
  // Columns on cs m cells: a set of [x0, y0, x1, y1, top] boxes (region-local m, top in game units).
  const tops = (cs, boxes) => ({ cs, at: (x, y) => { let h; for (const [x0, y0, x1, y1, t] of boxes) if (x >= x0 && x < x1 && y >= y0 && y < y1 && !(h >= t)) h = t; return h; } });
  const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1e-6);
  test('torch placement: a face torch on an outer face is pushed out along its facing, at least half a cell + 0.5 m', () => {
    if (!torchPlace) throw new Error('no torchPlace');
    // A 4 m house cell x 0..4, y 0..4 (top 1200); a torch facing +y (yaw 0, face byte 0) 0.85 m out of its north wall,
    // at y 4.85: already clear, so out by 4 / 2 + 0.5 = 2.5 m. Its height is kept.
    const T4 = tops(4, [[0, 0, 4, 4, 1200]]);
    assert(near(torchPlace(T4, 2, 4.85, 1100, 0), [2, 7.35, 1100]), 'outer face, 4 m cells: ' + torchPlace(T4, 2, 4.85, 1100, 0));
    // On 16 m cells the same torch is inside the coarse cell (0..16): pushed out to clear it, by more than 8.5 m.
    const T16 = tops(16, [[0, 0, 16, 16, 1200]]);
    const p = torchPlace(T16, 2, 4.85, 1100, 0);
    assert(Math.abs(p[0] - 2) < 1e-9 && p[1] >= 16 && p[1] - 4.85 >= 8.5 && p[2] === 1100, 'pushed clear of the 16 m cell: ' + p);
    // Facing -x (yaw 90, byte 45) from x -0.85: out to -0.85 - 2.5.
    assert(near(torchPlace(T4, -0.85, 2, 1100, 45), [-3.35, 2, 1100]), 'facing -x');
  });
  test('torch placement: deep in a footprint, and posts or top torches in a column, sit 0.5 m over its top', () => {
    // A block 40 m deep: a face torch in the middle facing +y finds no clear cell within 4 m: lifted to 1200 + 8.
    const B = tops(4, [[0, 0, 40, 40, 1200]]);
    assert(near(torchPlace(B, 20, 20, 1100, 0), [20, 20, 1208]), 'deep face torch lifted');
    assert(near(torchPlace(B, 20, 20, 1100, 255), [20, 20, 1208]), 'post in a column lifted');
    assert(near(torchPlace(B, 20, 20, 1300, 255), [20, 20, 1300]), 'already over the top: kept');
    assert(near(torchPlace(B, 60, 60, 1100, 255), [60, 60, 1100]), 'no column: kept');
  });

  // 1.8.0: the night sky (the block between "// <sky>" and "// </sky>"; SKY.md).
  const sa = src.indexOf('// <sky>'), sb = src.indexOf('// </sky>');
  test('page.js has the sky block', () => assert(sa > 0 && sb > sa, 'sky marks'));
  const K = sa > 0 && sb > sa ? new Function(src.slice(sa, sb) + '\nreturn { SKY_N, starTexel, milkyTexel, cubeDir, skyRotation, skyView, skyRay, skyProject, skyNight,' +
    ' METEOR_SLOT, meteorOf, meteorAt, meteorPath, auroraOf, skyLatitude, skyColours, ungraded, GAL_C };')() : null;
  test('star field: the same stars every time, a real-like spread of magnitudes and colours, more along the Milky Way', () => {
    if (!K) throw new Error('no sky block');
    const n = K.SKY_N, mags = [], tints = [0, 0, 0, 0, 0];
    let inBand = 0, bandCells = 0, offBand = 0, offCells = 0;
    for (let f = 0; f < 6; f++) for (let i = 0; i < n; i += 2) for (let j = 0; j < n; j += 2) {
      const t = K.starTexel(f, i, j, n), u = K.starTexel(f, i, j, n);
      assert(t.every((v, k) => v === u[k]) && t.every(v => Number.isInteger(v) && v >= 0 && v <= 255), 'stable bytes');
      const d = K.cubeDir(f, (i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1);
      // Galactic latitude from the galactic centre's pole: near the band (|b| < 10 degrees) or far from it (> 40).
      const gal = K.milkyTexel(d), band = gal.reduce((a, b) => a + b, 0);
      if (band > 0.5) { bandCells++; if (t[2]) inBand++; } else if (band < 0.02) { offCells++; if (t[2]) offBand++; }
      if (!t[2]) continue;
      mags.push(8 - 9 * t[2] / 255);
      tints[t[3] < 38 ? 0 : t[3] < 128 ? 1 : t[3] < 192 ? 2 : t[3] < 238 ? 3 : 4]++;
    }
    const below = m => mags.filter(v => v < m).length;
    // Each magnitude about 2.6 times as many stars as the one brighter (10^0.42); few bright, many faint.
    const r = below(6) / below(5);
    assert(r > 2.1 && r < 3.2, 'magnitude ratio ' + r.toFixed(2));
    assert(below(1.8) > 0 && below(1.8) < below(3.6) && below(3.6) < below(5) && below(5) < below(7), 'glyph classes in order');
    assert(tints.every(v => v > 0.04 * mags.length), 'every colour present: ' + tints);
    assert(bandCells > 50 && offCells > 50 && inBand / bandCells > offBand / offCells, 'denser along the band');
  });
  test('sky camera: a ray and its projection are the same point; straight ahead at the horizon is the pass centre at pitch 0', () => {
    for (const cam of [[1, 8, 0, 0, 0, 0, 0.63], [1, 14, 0, 0, 0, 120, 0.63], [1, 18, 0, 0, 0, -75, 0.63]]) {
      const v = K.skyView(cam, 28 / 15, 356 / 214);
      for (const [u, w] of [[0.5, 0.5], [0.1, 0.9], [0.8, 0.6], [0.95, 0.99]]) {
        const d = K.skyRay(v, u, w), q = K.skyProject(v, d);
        assert(Math.abs(Math.hypot(...d) - 1) < 1e-9 && q && Math.abs(q[0] - u) < 1e-9 && Math.abs(q[1] - w) < 1e-9, 'round trip ' + cam + ' ' + [u, w]);
      }
    }
    const v0 = K.skyView([1, 0, 0, 0, 0, 0, 0.63], 28 / 15, 1), d = K.skyRay(v0, 0.5, 0.5);
    assert(Math.abs(d[0]) < 1e-9 && Math.abs(d[1] - 1) < 1e-9 && Math.abs(d[2]) < 1e-9, 'yaw 0 looks north: ' + d);
    // Up on screen is up in the sky; right on screen is to the east when facing north.
    assert(K.skyRay(v0, 0.5, 0.8)[2] > 0 && K.skyRay(v0, 0.8, 0.5)[0] > 0, 'up and right');
  });
  test('sky rotation: orthonormal; the galactic centre due south and low at midnight, set at noon (latitude 50)', () => {
    const R = K.skyRotation(50, 0), col = c => [R[3 * c], R[3 * c + 1], R[3 * c + 2]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      const dot = col(a).reduce((s, x, i) => s + x * col(b)[i], 0);
      assert(Math.abs(dot - (a === b ? 1 : 0)) < 1e-9, 'orthonormal');
    }
    // R maps world to sky (column-major: sky = R * world): the world direction of the galactic centre is R^T * GAL_C.
    const world = h => { const M = K.skyRotation(50, h); return [0, 1, 2].map(i => M[3 * i] * K.GAL_C[0] + M[3 * i + 1] * K.GAL_C[1] + M[3 * i + 2] * K.GAL_C[2]); };
    const w0 = world(0), e0 = Math.asin(w0[2]) * 180 / Math.PI;
    assert(w0[1] < -0.9 && Math.abs(w0[0]) < 1e-6 && Math.abs(e0 - (90 - 50 - 28.936)) < 1e-6, 'midnight: ' + w0 + ' el ' + e0);
    assert(world(12)[2] < 0, 'noon: below the horizon');
  });
  test('shooting stars: the same schedule every time, wholly inside their slot, 0.3 to 1 s, now and then', () => {
    let count = 0;
    for (let k = 0; k < 2000; k++) {
      const m = K.meteorOf(k), m2 = K.meteorOf(k);
      assert(JSON.stringify(m) === JSON.stringify(m2), 'stable');
      if (!m) continue;
      count++;
      assert(m.dur >= 0.3 && m.dur <= 1 && m.t0 >= k * K.METEOR_SLOT - 1e-9 && m.t0 + m.dur <= (k + 1) * K.METEOR_SLOT + 1e-9, 'in its slot');
      const mid = K.meteorPath(m, m.t0 + m.dur / 2);
      assert(mid && mid.b > 0 && mid.head[2] < Math.sin(m.el) + 1e-9, 'falls');
      assert(K.meteorAt(m.t0 + m.dur / 2) !== null, 'found by time');
      assert(K.meteorAt(m.t0 + m.dur + 1e-6) === null, 'over after its duration');
    }
    assert(count > 1000 && count < 2000, 'most slots have one: ' + count);
    assert(K.meteorAt(-5) === null || K.meteorAt(-5).k < 0, 'before 0');
  });
  test('aurora: stable per day, more often and stronger to the north; night level 0 by day, 1 at night', () => {
    let south = 0, north = 0;
    for (let d = 20000; d < 20400; d++) {
      const s = K.auroraOf(d, -29320), n = K.auroraOf(d, 58640);
      assert(JSON.stringify(s) === JSON.stringify(K.auroraOf(d, -29320)), 'stable');
      assert(n.strength >= s.strength && s.strength >= 0 && n.strength <= 1, 'north at least as strong');
      if (s.strength > 0.05) south++; if (n.strength > 0.05) north++;
    }
    assert(north > south && north > 100 && south < 60, 'nights with aurora, north ' + north + ' south ' + south);
    assert(K.skyLatitude(0) === 45 && K.skyLatitude(1) === 60, 'latitudes');
    assert(K.skyNight(1) === 0 && K.skyNight(0.35) === 0 && K.skyNight(0) === 1 && K.skyNight(NaN) === 0, 'night level');
  });
  test('far land at night fades to the colour that the grade turns into the sky horizon colour', () => {
    const g = [0.425, 0.493, 0.68], ds = 0.3, target = K.skyColours([0.08, 0.10, 0.20], 0).hor, c = K.ungraded(target, g, ds);
    const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114, back = c.map((v, i) => (v + (l - v) * ds) * g[i]);
    assert(back.every((v, i) => Math.abs(v - target[i]) < 1e-6), 'graded back: ' + back + ' vs ' + target);
  });
  // 1.8.1: the far torches' mask, per cell (the block between "// <torchCells>" and "// </torchCells>").
  const ca = src.indexOf('// <torchCells>'), cb = src.indexOf('// </torchCells>');
  const torchCells = ca > 0 && cb > ca ? new Function(src.slice(ca, cb) + '\nreturn torchCells;')() : null;
  test('torch mask: the strongest of a cell\'s 2 x 2 samples from sample 2, inside the cells only, in the read box', () => {
    assert(torchCells, 'torchCells block in page.js');
    const W = 12, H = 10, cw = (W - 4) >> 1, ch = (H - 4) >> 1, px = new Uint32Array(W * H), at = (x, y, v) => { px[y * W + x] = v | 0xff000000; };
    at(2, 2, 40); at(3, 3, 200); at(3, 2, 90);   // cell (0, 0): 200
    at(9, 7, 30);                                 // cell (3, 2)
    at(1, 5, 255); at(10, 5, 255); at(5, 9, 255); // outside the cells (border samples)
    px[4 * W + 6] = 0xff00ff00;                   // green only: no torch
    const cells = new Uint8Array(cw * ch).fill(7);
    assert(torchCells(px, [0, 0, W, H], cells, cw, ch) === 2, 'two cells');
    assert(cells[0] === 200 && cells[2 * cw + 3] === 30, 'strongest per cell: ' + Array.from(cells));
    assert(cells.reduce((a, v) => a + (v ? 1 : 0), 0) === 2, 'cleared first, nothing else');
    // A read box (the pass's scissor): its samples sit at the box's offset in the pass.
    const box = [4, 3, 6, 5], sub = new Uint32Array(6 * 5);
    sub[1 * 6 + 2] = 0x0000ff80;                  // pass sample (6, 4): cell (2, 1)
    assert(torchCells(sub, box, cells, cw, ch) === 1 && cells[1 * cw + 2] === 0x80, 'box offset');
  });
  // 1.8.1: the night sky patch's backdrop rule and the far torches' glyphs; the sea plane's reach.
  test('sky patch: backdrop all sky with the far land; torches drawn over the cell; the sea reaches the horizon', () => {
    const sky = require('../builtin-mods/far-terrain/patches.src.js').find(p => p.id === 'far-terrain-sky');
    const m = /asciiwrapsSkyGlsl=(\[.*\]);/.exec(sky.edits[0].replace), edits = JSON.parse(m[1]);
    const all = edits.map(e => e[1]).join('\n');
    assert(/awFar>\.5\?awNight\(lightUV,lightSize,\.714\)/.test(all) && /awFar>\.5\?1\.0:\.9/.test(all), 'backdrop rule');
    assert(/awTorchInk\(lightUV,lightSize\)/.test(all) && /s>=\.5\?42\.0:s>=\.22\?43\.0:s>=\.12\?249\.0:250\.0/.test(all), 'torch glyphs');
    assert(edits[edits.length - 1][1].endsWith(edits[edits.length - 1][0]), 'the torch lines go before the game\'s bloom line, which stays');
    const E = /const SEA_E = (\d+);/.exec(src);
    assert(E && +E[1] >= 1e6, 'sea plane at least 1000 km each way');
    // From 4 km up (the highest peaks), the plane's edge is under 0.15 degrees below the horizon.
    assert(Math.atan2(4000, +E[1]) * 180 / Math.PI < 0.15, 'edge near the horizon');
    assert(/if\(fade>0\.985\$\{land \? '&&!u_sea' : ''\}\)discard;/.test(src), 'the sea is not cut at the fade');
  });

  // The camera (CAMERA.md): far-terrain 1.9.0's, the Screenshot camera mod since far-terrain 2.0.0
  // (builtin-mods/screenshot-camera: page.js, patches.src.js).
  const camDir = path.join(__dirname, '..', 'builtin-mods', 'screenshot-camera');
  const camSrc = fs.readFileSync(path.join(camDir, 'page.js'), 'utf8');
  const camPatches = require('../builtin-mods/screenshot-camera/patches.src.js');
  const patchList = require('../builtin-mods/far-terrain/patches.src.js');
  test('camera mask: four corner marks one cell in, everything else clear, symmetric; no shade (the view is the whole window)', () => {
    const corner = eval(camPatches.CORNER);
    for (const [cols, rows] of [[127, 59], [80, 30], [40, 12], [256, 120]]) {
      const marks = [];
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const [kind, ch] = corner(x, y, cols, rows);
        assert(kind === 'scope-clear' || kind === 'scope-rim', 'only clear and rim: ' + kind);
        assert((kind === 'scope-clear') === (ch === ' '), 'clear cells are blank');
        const [k2, c2] = corner(cols - 1 - x, rows - 1 - y, cols, rows), [k3, c3] = corner(cols - 1 - x, y, cols, rows);
        assert(kind === k2 && kind === k3 && ch === c2 && ch === c3, `symmetric at ${x},${y} of ${cols}x${rows}`);
        if (kind === 'scope-rim') marks.push([x, y, ch]);
      }
      const ax = Math.max(3, Math.round(cols * 0.05)), ay = Math.max(2, Math.round(rows * 0.07));
      assert(marks.length === 4 * (1 + (ax - 1) + (ay - 1)), `${cols}x${rows}: ${marks.length} marks`);
      assert(marks.filter(m => m[2] === '+').map(m => m[0] + ',' + m[1]).sort().join(' ') === [`1,1`, `${cols - 2},1`, `1,${rows - 2}`, `${cols - 2},${rows - 2}`].sort().join(' '), 'corners one cell in');
      for (const [x, y] of marks) assert(Math.min(x, cols - 1 - x) <= ax && Math.min(y, rows - 1 - y) <= ay, 'marks only near the corners');
      assert(corner(cols >> 1, rows >> 1, cols, rows)[0] === 'scope-clear' && corner(0, 0, cols, rows)[0] === 'scope-clear', 'centre and edge clear');
    }
  });
  const OFF_RE = key => new RegExp('\\(globalThis\\.__asciilandsPerfOff&&\\(globalThis\\.__asciilandsPerfOff\\.all\\|\\|globalThis\\.__asciilandsPerfOff\\.' + key + '\\)\\)');
  test('camera patch: telescope and camera keep apart; the camera off with its own mod; in screenshot-camera only', () => {
    const p = camPatches.find(x => x.id === 'screenshot-camera-view');
    assert(p && p.file === 'browserlands/camera-lab.js' && p.edits.length === 13, 'the patch');
    const all = p.edits.map(e => e.replace).join('\n');
    assert(new RegExp('camera\\(on\\)\\{if\\(' + OFF_RE('screenshotCamera').source + '\\)return;').test(all), 'camera() off with the mod');
    assert(!/farTerrain/.test(all), 'nothing of far-terrain in it (it works without far-terrain)');
    assert(/else if\(!on&&mode===1&&!asciiwrapsRect\)reset\(\);\},/.test(all), 'the telescope\'s release leaves the camera up');
    // 1.1.0 (held again since 1.2.0): up from play, from the telescope (the oval becomes the rectangle) or from the free camera.
    assert(/if\(on\)\{if\(asciiwrapsUp\(\)\|\|!ready\(\)\)return;/.test(all), 'up only once, only when the game is ready');
    assert(/if\(!mode\)\{asciiwrapsRect=true;setMode\(1\);/.test(all), 'from play: the telescope\'s mode with the rectangle');
    assert(/else if\(mode===1\)\{asciiwrapsRect=true;frame\(\);presentation\(\);\}/.test(all), 'from the telescope: the oval redrawn as the rectangle');
    assert(/else if\(mode===2\)\{asciiwrapsFree=true;presentation\(\);\}/.test(all), 'from the free camera: it stays free');
    assert(/\}else if\(asciiwrapsUp\(\)\)\{\s*if\(mode===2\)\{if\(asciiwrapsHeld\(\)\)asciiwrapsFreePending=true;else\{asciiwrapsFree=false;presentation\(\);\}\}else reset\(\);/.test(all), 'down: back to play, or to the free camera as it was; mid-photo, once it is done');
    assert(/if\(!on&&asciiwrapsFreePending\)\{asciiwrapsFreePending=false;if\(mode===2&&asciiwrapsFree\)\{asciiwrapsFree=false;presentation\(\);\}\}/.test(all), 'a release in the free camera during a photo takes effect when the photo is done');
    // Held (1.2.0): the camera's key's release puts it away (also when camera-lab sees the release before the Controls).
    assert(/if\(asciiwrapsUp\(\)&&window\.__asciiwrapsCamera&&![^\n]*e\.code===\(window\.BrowserlandsBindings\?\.binding\('asciiwrapsCamera'\)\|\|'F7'\)\)\{stopEvent\(e\);window\.BrowserlandsCameraLab\.camera\(false\);return;\}/.test(all), 'release puts it away');
    assert(/keysPanel\.hidden=mode!==2\|\|!photo\.keys\|\|asciiwrapsFree;/.test(all), 'the free camera\'s key list hidden in the camera');
    assert(/\(mode===2&&\(cleanPhoto\|\|asciiwrapsFree\)\)/.test(all), 'the HUD hidden in the camera in the free camera');
    assert(/const asciiwrapsUp=\(\)=>\(mode===1&&asciiwrapsRect\)\|\|\(mode===2&&asciiwrapsFree\);/.test(all), 'up in either mode');
    assert(/if\(next!==1\)asciiwrapsRect=false;if\(next!==2\)\{asciiwrapsFree=false;asciiwrapsFreePending=false;\}asciiwrapsZoom=1;/.test(all), 'any change of mode (Esc, Tab, blur, F9, a crossing) puts the camera down, its zoom back');
    // Zoom (1.3.0: it works): 0.25 to 4 and within the engine's detail limit, only with the camera up; put back after a Resize of the game's.
    assert(/zoom\(z\)\{if\(!\(mode===1&&asciiwrapsRect\)\)return 0;asciiwrapsZoom=z=Math\.max\(\.25,Math\.min\(4,4\/asciiwrapsDetail\(\),\+z\|\|1\)\);asciiwrapsZoomApply\(\);return z;\}/.test(all), 'zoom within limits, only with the camera up in the telescope\'s mode (1.2.0: never in the free camera)');
    assert(!/call\('AK_SetPhotoZoomScale'/.test(all) && /call\('AK_SetRenderDetail',\[Math\.min\(4,d\*asciiwrapsZoom\)\]\);call\('AK_SetGameplayCameraZoom',\[g\]\);call\('AK_SetRenderDetail',\[d\]\);/.test(all), 'the zoom goes through the render detail, which is put back');
    assert(/if\(asciiwrapsZoom!==1&&mode===1&&asciiwrapsRect&&[^\n]*\)asciiwrapsZoomApply\(\);\n    hands\(now,dt\);/.test(all), 'applied again when the game put its own zoom back');
    assert(/zoomNow:\(\)=>mode===1&&asciiwrapsRect\?asciiwrapsZoom:0,/.test(all) && !/photo\.zoom=z/.test(all), 'the free camera\'s own zoom is never set by the camera');
    // The key hook: right after Esc and Tab (they still leave), before F8, F9, F10 and the free camera's own keys.
    const key = p.edits.find(e => /__asciiwrapsCamera\.key\(/.test(e.replace));
    assert(key && key.find.includes("e.code==='Escape'||e.code==='Tab'") && key.replace.indexOf(key.find) === 0, 'after Esc and Tab');
    assert(/if\(mode&&window\.__asciiwrapsCamera&&!/.test(key.replace) && /__asciiwrapsCamera\.key\(e,asciiwrapsUp\(\),mode===2\)/.test(key.replace), 'any camera mode, told whether the camera is up and free');
    assert(/if\(mode===1&&!asciiwrapsRect&&e\.code===/.test(all), 'the telescope key\'s own release check skips the camera');
    assert(/if\(mode&&asciiwrapsHeld\(\)\)\{asciiwrapsPending=true;return;\}/.test(all) && /asciiwrapsHeld=\(\)=>!!asciiwrapsHold&&performance\.now\(\)-asciiwrapsHold<20000;/.test(all), 'a reset waits for a photo, 20 s at most');
    // 1.3.0: F9 calls setMode itself, not reset(): it waits too, and does nothing with the camera up over the telescope's view.
    assert(/function setMode\(next\) \{\n[^\n]*\n    if\(mode&&asciiwrapsHeld\(\)\)\{if\(!next\)asciiwrapsPending=true;return;\}/.test(all), 'no change of mode during a photo');
    assert(/if\(e\.code==='F9'&&mode===1&&asciiwrapsRect\)\{stopEvent\(e\);return;\}/.test(all), 'F9 with the camera up');
    assert(/if\(mode!==1\)asciiwrapsRect=false;/.test(all), 'a camera that could not come up leaves no rectangle for the telescope');
    // Applied to a stand-in with the anchors in camera-lab's order: the hook comes before F8, F9 and the free camera's keys.
    const lab = ["    if(mode && (e.code==='Escape'||e.code==='Tab')){stopEvent(e);swallowUp=e.code;if(!e.repeat)reset();return;}",
      "      if(e.code==='F8'&&x){}", "    if(mode===2&&photoKey(e)){stopEvent(e);return;}", '    if(mode){held.add(e.code);stopEvent(e);}'].join('\n');
    const out = lab.replace(key.find, key.replace);
    assert(out.indexOf('__asciiwrapsCamera.key') < out.indexOf("e.code==='F8'") && out.indexOf('__asciiwrapsCamera.key') > out.indexOf("e.code==='Tab'"), 'hook order');
    assert(!patchList.some(x => x.file === 'browserlands/camera-lab.js'), 'far-terrain 2.0.0 no longer patches camera-lab.js');
  });
  test('photo frames: far-terrain\'s trial and parity and screenshot-camera\'s own checks all leave them out', () => {
    for (const id of ['far-terrain-trial', 'far-terrain-parity']) {
      const q = patchList.find(x => x.id === id);
      assert(/window\.__asciiwrapsCameraBusy === true\) return true;/.test(q.edits[0].replace), id + ' leaves a photo\'s frames out');
    }
    const c = camPatches.find(x => x.id === 'screenshot-camera-checks');
    assert(c && c.file === 'browserlands/gpu-renderer.js' && c.edits.length === 5, 'screenshot-camera-checks');
    const r = c.edits.map(e => e.replace).join('\n');
    assert(new RegExp("window\\.__asciiwrapsCameraBusy === true && !" + OFF_RE('screenshotCamera').source).test(r), 'busy, unless the mod is off');
    assert(/else if \(!asciiwrapsPhotoBusy\(\) && meshMoves\(\) && !inside\(\) && guard\.add\(readMs\)\) startMeshTrial\(\);/.test(r), 'no trial from a photo\'s frames');
    // 1.3.0: a photo's frames are a throttled world's, for the mesh, glyph and light trials alike.
    const light = camPatches.find(x => x.id === 'screenshot-camera-light');
    assert(light && light.file === 'browserlands/gpu-light.js' && light.edits.length === 1, 'screenshot-camera-light');
    for (const [name, text] of [['renderer', r], ['light', light.edits[0].replace]])
      assert(new RegExp('const worldThrottled = \\(\\) => [^\\n]*\\(window\\.__asciiwrapsCameraBusy === true && !' + OFF_RE('screenshotCamera').source + '\\) \\|\\|').test(text), 'a running trial set aside: ' + name);
    assert(/if \(asciiwrapsPhotoBusy\(\)\) \{ setTimeout\(checkTerrain, 5000\); return; \}\n    const asciiwrapsShots = asciiwrapsPhotoCount\(\);\n    Module\._AK_GpuParityRequest\(1\);/.test(r), 'no misdraw check starts');
    assert(/if \(asciiwrapsPhotoBusy\(\) \|\| asciiwrapsPhotoCount\(\) !== asciiwrapsShots\) \{ setTimeout\(checkTerrain, 5000\); return; \}/.test(r), 'one that a photo fell in is dropped');
    assert(/function asciiwrapsPhotoBusy\(\)/.test(r) && /function asciiwrapsPhotoCount\(\)/.test(r), 'hoisted helpers (checkTerrain comes first in the file)');
    // No two patches edit the same text (as scripts/builtin-mods-tests.js checks against the live client).
    const ft = patchList.filter(x => x.file === c.file);
    for (const [p, q] of [[c, ft], ...ft.map(f => [f, [c]])]) for (const e of p.edits) for (const o of q) for (const t of o.edits.map(x => x.replace)) assert(!t.includes(e.find), `${p.id}'s find is in ${o.id}'s replacement`);
  });
  function cameraPure() {
    const a = camSrc.indexOf('// <cameraPure>'), b = camSrc.indexOf('// </cameraPure>');
    assert(a > 0 && b > a, 'screenshot-camera page.js has the cameraPure block');
    return new Function(camSrc.slice(a, b) + '\nreturn { cameraScale, cameraStep, keyName, storedScale, CAM_SCALES, CAM_DEFAULT, CAM_SCALE_KEY, CAM_SCALE_OLD,' +
      ' photoPlan, zoomStep, camKeyAction, camOverride, CAM_ZOOM_MIN, CAM_ZOOM_MAX, CAM_ZOOM_STEP };')();
  }
  // far-terrain's half of the photo contract (the block between "// <glyphScale>" and "// </glyphScale>").
  function glyphScale() {
    const a = src.indexOf('// <glyphScale>'), b = src.indexOf('// </glyphScale>');
    assert(a > 0 && b > a, 'far-terrain page.js has the glyphScale block');
    return new Function(src.slice(a, b) + '\nreturn { camGlyph, torchGlyphCells };')();
  }
  // The camera's half (the block between "// <farLink>" and "// </farLink>").
  function farLinkOf() {
    const a = camSrc.indexOf('// <farLink>'), b = camSrc.indexOf('// </farLink>');
    assert(a > 0 && b > a, 'screenshot-camera page.js has the farLink block');
    return new Function(camSrc.slice(a, b) + '\nreturn farLink;')();
  }
  test('camera scale: the chosen one, capped by texture, renderbuffer, viewport and pixel limits; steps within 1 to 4', () => {
    const C = cameraPure(), big = { maxTexture: 16384, maxRenderbuffer: 16384, maxViewport: [32767, 32767] };
    assert(C.CAM_DEFAULT === 2, 'default 2x');
    const s = (want, w, h, l) => C.cameraScale(want, w, h, l);
    // This machine's window (1769 x 1057): 4x is 7076 x 4228, 30 Mpx.
    assert(JSON.stringify(s(4, 1769, 1057, big)) === JSON.stringify({ scale: 4, max: 4, capped: false }), '4x fits');
    assert(s(2, 1769, 1057, big).scale === 2 && !s(2, 1769, 1057, big).capped, 'the chosen 2x');
    // An 8192 limit: 1769 x 4 = 7076 fits, 2560 x 4 = 10240 does not.
    assert(s(4, 2560, 1440, { maxTexture: 8192, maxRenderbuffer: 16384, maxViewport: [16384, 16384] }).scale === 3, 'texture limit (2560 x 3 = 7680 fits)');
    assert(s(4, 2560, 1440, { maxTexture: 16384, maxRenderbuffer: 4096, maxViewport: [16384, 16384] }).scale === 1, 'renderbuffer limit');
    const vp = s(3, 3000, 1000, { maxTexture: 16384, maxRenderbuffer: 16384, maxViewport: [8000, 16384] });
    assert(vp.scale === 2 && vp.capped && vp.max === 2, 'viewport width limit');
    // 4K: 3840 x 2160 x 4 = 133 Mpx is over the 64 Mpx budget; 2x (33 Mpx) is the most.
    const k4 = s(4, 3840, 2160, big);
    assert(k4.scale === 2 && k4.capped && k4.max === 2, '4K capped at 2x by pixels: ' + JSON.stringify(k4));
    assert(s(4, 1769, 1057, {}).scale === 2, 'unknown limits count as 4096 (1769 x 2 = 3538)');
    assert(s(7, 800, 600, big).scale === 2 && s(0, 800, 600, big).scale === 2 && s(NaN, 800, 600, big).scale === 2, 'odd wishes: the default');
    assert(s(1, 20000, 100, big).scale === 1, 'never under 1');
    assert(C.cameraStep(2, 1) === 3 && C.cameraStep(4, 1) === 4 && C.cameraStep(1, -1) === 1 && C.cameraStep(3, -1) === 2, 'steps');
    assert(C.keyName('Space') === 'Space' && C.keyName('Minus') === '-' && C.keyName('Equal') === '=' && C.keyName('BracketLeft') === '[' && C.keyName('BracketRight') === ']' && C.keyName('KeyP') === 'P' && C.keyName('') === 'unbound', 'key names');
  });
  // 1.3.0: the two broken photos players sent (Finest glyphs, 1920 x 1080): 4x asked for 1280 columns (the engine draws
  // 1024 at most: noise) and 3x for a detail of 4.5 (over 4 it takes 1: a view 4.5 times as wide).
  test('camera photo plan (1.3.0): the same view, never more cells, detail or zoom than the engine takes, for every window, scale and setting', () => {
    const C = cameraPure(), size = (w, h, r) => [Math.floor(w * r), Math.floor(h * r)], none = c => c;
    const fonts = [6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40], snapTo = c => fonts.reduce((a, b) => (Math.abs(b - c) <= Math.abs(a - c) ? b : a));
    const at = (w, h, dpr, detail, mag, snap, half) => {
      let cell = snap(Math.max(1, Math.ceil(h * dpr * mag / (124 * detail)))), ratio = dpr;
      if (half) { const c = snap(Math.max(1, Math.round(cell / 2))); if (c < cell) { ratio = dpr * c / cell; cell = c; } }
      return { width: w, height: h, dpr, detail, mag, cell, ratio, factor: Math.max(1, Math.ceil(h * ratio * mag / 124)) / cell };
    };
    const old = at(1920, 1080, 1, 2, 1, snapTo);
    assert(old.cell === 6 && old.factor === 1.5 && 1920 * 4 / 6 === 1280 && old.factor * 3 === 4.5, 'the players\' cases');
    for (const [F, cell] of [[2, 6], [3, 8], [4, 10]]) assert(C.photoPlan({ ...old, scale: F }, size, snapTo).cell === cell, F + 'x: ' + JSON.stringify(C.photoPlan({ ...old, scale: F }, size, snapTo)));
    let n = 0, low = 0, worst = 1;
    for (const [w, h] of [[1280, 720], [1366, 768], [1769, 1057], [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160], [900, 1400]])
      for (const dpr of [1, 1.25, 1.75]) for (const detail of [1, 1.5, 2]) for (const mag of [1, 2]) for (const snap of [none, snapTo]) for (const half of [false, true])
        for (const scale of [1, 2, 3, 4]) for (const zoom of [0.25, 1, 2.5]) {
          const p = { ...at(w, h, dpr, detail, mag, snap, half), scale, zoom };
          const s = p.factor * zoom > 4 ? 4 / p.factor : zoom, q = { ...p, zoom: s, views: [Math.min(8, 2.4 * p.factor)] }, r = C.photoPlan(q, size, snap), why = JSON.stringify([q, r]);
          if (scale === 1 && !half) continue;   // nothing is raised
          if (w * dpr * scale > 16384 || h * dpr * scale > 16384 || w * h * dpr * dpr * scale * scale > 64e6) continue;
          // No authored glyph size between 40 and 80: rather a lower scale than glyphs larger than the screen's.
          if (!r) { low++; assert(snap === snapTo && scale > 1 && [3, 2, 1].some(x => x < scale && (x === 1 || C.photoPlan({ ...q, scale: x }, size, snap))), 'a plan at a lower scale: ' + why); continue; }
          n++;
          assert(snap === none || fonts.includes(r.cell) || r.cell % 40 === 0, 'an authored glyph size, or 40 a whole number of times: ' + why);
          assert(r.cols <= 1024 && r.rows <= 1024 && r.cols === Math.floor(Math.floor(w * dpr * scale) / r.cell), 'cells: ' + why);
          assert(r.factor > 0 && r.factor * Math.max(1, s) <= 4 + 1e-8 && q.views[0] * r.factor / p.factor <= 8.01, 'detail and zoom: ' + why);
          assert(Math.abs((r.factor * r.cell / (dpr * scale)) / (p.factor * p.cell / p.ratio) - 1) < 1e-9, 'the same view: ' + why);
          const finer = (p.cell / p.ratio) / (r.cell / (dpr * scale)); if (finer < worst) { worst = finer; at.worst = why; }
          assert(Number.isInteger(r.glyph) && r.glyph >= 1 && r.glyph <= 4, 'glyph scale: ' + why);
        }
    assert(n > 1500 && low < n / 20 && worst > 0.799, n + ' (' + low + ' lower)' + ' cases, glyphs never clearly larger than the screen\'s (' + worst.toFixed(3) + ' ' + at.worst + ')');
    assert(C.photoPlan({ ...old, scale: 2, views: [7.9] }, size, snapTo).cell >= 12, 'a view already near the zoom limit: no finer cells');
    // Etched: its own pixel limit.
    const big = { maxTexture: 16384, maxRenderbuffer: 16384, maxViewport: [32767, 32767] };
    assert(C.cameraScale(4, 1920, 1080, big, 24e6).scale === 3 && C.cameraScale(4, 1920, 1080, big).scale === 4, 'Etched: 3x at 1920 x 1080');
  });
  test('camera zoom (1.1.0): steps of 1.25 on its grid, 1x always on the way, 0.25 to 4, never past the ends', () => {
    const C = cameraPure();
    assert(C.CAM_ZOOM_MIN === 0.25 && C.CAM_ZOOM_MAX === 4 && C.CAM_ZOOM_STEP === 1.25, 'limits');
    assert(C.zoomStep(1, 1) === 1.25 && C.zoomStep(1, -1) === 0.8 && C.zoomStep(1.25, -1) === 1 && C.zoomStep(0.8, 1) === 1, 'one step each way and back to exactly 1');
    let z = 1;
    for (let i = 0; i < 20; i++) z = C.zoomStep(z, 1);
    assert(z === 4, 'in: stops at 4 (' + z + ')');
    for (let i = 0; i < 40; i++) z = C.zoomStep(z, -1);
    assert(z === 0.25, 'out: stops at 0.25 (' + z + ')');
    for (let i = 0; i < 7; i++) z = C.zoomStep(z, 1);
    assert(Math.abs(z - Math.pow(1.25, Math.round(Math.log(z) / Math.log(1.25)))) < 1e-12, 'on the grid');
    for (const bad of [0, -1, NaN, undefined, 'x']) assert(C.zoomStep(bad, 0) === 1, 'bad zoom: 1');
    for (const v of [0.25, 0.3, 1, 2, 3.9, 4]) for (const d of [-1, 1]) { const n = C.zoomStep(v, d); assert(n >= 0.25 && n <= 4 && (d > 0 ? n >= v - 1e-12 : n <= v + 1e-12), 'monotone ' + v + ' ' + d); }
  });
  test('camera keys (1.2.0): F7 held in any camera mode; the rest are the camera\'s only while it is up, whatever else uses them; no zoom in freecam', () => {
    const C = cameraPure();
    const b = { camera: 'F7', shot: 'Space', bigger: 'BracketRight', smaller: 'BracketLeft', zoomIn: 'Equal', zoomOut: 'Minus' };
    // Up: every key of the camera's, world controls or not.
    const up = { F7: 'hold', Space: 'shot', BracketRight: 'bigger', BracketLeft: 'smaller', Equal: 'in', Minus: 'out', NumpadAdd: 'in', NumpadSubtract: 'out', KeyW: '', Escape: '', Tab: '', F8: '' };
    for (const [code, act] of Object.entries(up)) assert(C.camKeyAction(code, b, true) === act, 'up: ' + code + ' -> ' + C.camKeyAction(code, b, true));
    // Down (telescope, free camera or play): only the toggle; nothing else is overridden.
    for (const code of Object.keys(up)) assert(C.camKeyAction(code, b, false) === (code === 'F7' ? 'hold' : ''), 'down: ' + code);
    // Up in the free camera (1.2.0): photo and scale keys the camera's, the zoom keys left to the game and the free camera.
    for (const [code, act] of Object.entries(up)) assert(C.camKeyAction(code, b, true, true) === (act === 'in' || act === 'out' ? '' : act), 'free: ' + code + ' -> ' + C.camKeyAction(code, b, true, true));
    assert(C.camOverride(b, true).join(' ') === 'Space BracketRight BracketLeft', 'free: override ' + C.camOverride(b, true).join(' '));
    assert(C.camKeyAction('', b, true) === '' && C.camKeyAction(undefined, b, true) === '', 'no code');
    // Rebound: the rows' keys win over the numpad's defaults.
    const r = { ...b, shot: 'NumpadAdd', zoomIn: 'KeyI' };
    assert(C.camKeyAction('NumpadAdd', r, true) === 'shot' && C.camKeyAction('KeyI', r, true) === 'in' && C.camKeyAction('Equal', r, true) === '', 'rebound');
    // The keys the app's preload keeps from the game while the camera is up: never the toggle, Esc or Tab.
    assert(C.camOverride(b).join(' ') === 'Space BracketRight BracketLeft Equal Minus NumpadAdd NumpadSubtract', 'override ' + C.camOverride(b).join(' '));
    assert(!C.camOverride({ ...b, shot: 'Escape', zoomIn: 'F7', zoomOut: '' }).some(k => ['Escape', 'F7', ''].includes(k)), 'not Esc, the toggle or unbound');
    assert(!C.camOverride({ ...b, shot: 'a b' }).includes('a b'), 'plain codes only');
    assert(C.keyName('Equal') === '=' && C.keyName('Minus') === '-', 'hint names');
  });
  test('camera keys reach the camera first (1.1.0): the app\'s preload keeps the listed keys from the game and hands them back', () => {
    const pre = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
    assert(/getAttribute\('data-asciiwraps-camera-keys'\)/.test(pre) && /new Event\('asciiwraps-camera-key'\)/.test(pre), 'preload gate');
    assert(/if \(event\.ctrlKey \|\| event\.altKey \|\| event\.metaKey \|\| !event\.isTrusted\) return;/.test(pre), 'no Ctrl, Alt or Meta; trusted presses only');
    assert(/input,select,textarea/.test(pre) && /\/\^\[A-Za-z0-9\]\{1,24\}\$\//.test(pre), 'not in text fields; plain codes only');
    // The gate is listed only while the camera is up (shown) and cleared when the mod stops.
    assert(/camGate\(cam\.up\);/.test(camSrc) && /function stop\(\) \{\s*cam\.stopped = true; cam\.up = false;\s*camGate\(false\);/.test(camSrc), 'page side');
    assert(/key: 'Equal', context: true/.test(camSrc) && /key: 'Minus', context: true/.test(camSrc), 'zoom rows: = and -, context rows');
    assert(/register\(CAM_ROWS\.camera, \{ title: 'Camera \(hold; screenshot camera\)', key: 'F7', down: \(\) => camHold\(true\), up: \(\) => camHold\(false\) \}\)/.test(camSrc) && /camera: 'asciiwrapsCamera'/.test(camSrc), 'F7 held (1.2.0), same row id');
    assert(!/camToggle/.test(camSrc), 'no toggle left');
  });
  test('camera scale kept: its own key first, else the one far-terrain 1.9.x kept (moved once), else 2x', () => {
    const C = cameraPure(), at = o => k => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
    assert(C.CAM_SCALE_OLD === 'asciiwraps.farTerrain.cameraScale' && C.CAM_SCALE_KEY === 'asciiwraps.screenshotCamera.scale', 'the keys');
    const j = v => JSON.stringify(v);
    assert(j(C.storedScale(at({}))) === j({ scale: 2, migrate: false }), 'nothing kept: 2x');
    assert(j(C.storedScale(at({ [C.CAM_SCALE_OLD]: '4' }))) === j({ scale: 4, migrate: true }), 'far-terrain 1.9.x kept 4x: kept, moved');
    assert(j(C.storedScale(at({ [C.CAM_SCALE_KEY]: '3', [C.CAM_SCALE_OLD]: '4' }))) === j({ scale: 3, migrate: false }), 'its own key wins');
    assert(j(C.storedScale(at({ [C.CAM_SCALE_KEY]: '9', [C.CAM_SCALE_OLD]: 'x' }))) === j({ scale: 2, migrate: false }), 'odd values: 2x');
    assert(/localStorage\.setItem\(CAM_SCALE_KEY, String\(s\.scale\)\); localStorage\.removeItem\(CAM_SCALE_OLD\);/.test(camSrc), 'page.js moves it');
  });
  test('camera: torch glyph cells keep the strongest of each G x G block, ragged edges included (far-terrain)', () => {
    const C = glyphScale(), cw = 7, ch = 5, cells = new Uint8Array(cw * ch);
    cells[0] = 10; cells[1] = 200; cells[cw + 1] = 50;   // block (0, 0): 200
    cells[2 * cw + 6] = 90;                               // block (3, 1) at G 2: the ragged last column
    cells[4 * cw + 4] = 30;                               // block (2, 2): the ragged last row
    const g = C.torchGlyphCells(cells, cw, ch, 2);
    assert(g.w === 4 && g.h === 3, 'ceil sizes: ' + g.w + 'x' + g.h);
    assert(g.cells[0] === 200 && g.cells[1 * 4 + 3] === 90 && g.cells[2 * 4 + 2] === 30, 'strongest per block: ' + Array.from(g.cells));
    assert(g.cells.reduce((a, v) => a + (v ? 1 : 0), 0) === 3, 'nothing else');
    const one = C.torchGlyphCells(cells, cw, ch, 1);
    assert(one.w === cw && one.h === ch && Buffer.from(one.cells).equals(Buffer.from(cells)), 'G 1: the cells as they are');
  });
  test('sky patch: stars, shooting stars and torches in glyph cells of G (1: as before), scaled glyphs read smoothly', () => {
    const sky = patchList.find(p => p.id === 'far-terrain-sky');
    const edits = JSON.parse(/asciiwrapsSkyGlsl=(\[.*\]);/.exec(sky.edits[0].replace)[1]), glsl = edits[0][1];
    assert(/float awInkG\(float code,vec2 r,float G\)\{if\(G<1\.5\|\|!snowReady\)return awInk\(code,r\);/.test(glsl), 'awInkG: G 1 is awInk');
    assert(/\/192\.0\)\.r/.test(glsl) && /smoothstep\(\.3,\.7,mix\(mix\(a,b,f\.x\),mix\(c,d,f\.x\),f\.y\)\)/.test(glsl), 'bilinear 12 x 12 font, soft threshold');
    assert(/float G=max\(awT\.z,1\.0\);vec2 lS=ls,cS=cell,rS=r;vec3 dsS=ds;float eS=e,amS=am;\n if\(G>1\.5\)\{/.test(glsl), 'stars: fine values unless G > 1');
    assert(/\*lS\)!=cS\)continue;/.test(glsl) && /awMet\.xy\*lS,b=awMet\.zw\*lS,c=cS\+\.5/.test(glsl), 'stars and the shooting star placed in glyph cells');
    assert(/float G=max\(awTor\.z,1\.0\);vec2 lS=ls\/G,n=ceil\(lS-\.001\);/.test(glsl) && /texture2D\(awTorch,\(cell\+\.5\)\/n\)/.test(glsl), 'torches in glyph cells');
    assert(/awT: \[secs % 600, SKY_N, camGlyph\(window\), veil\]/.test(src) && /const G = camGlyph\(window\);/.test(src) && /return \[1, \(Date\.now\(\) \/ 1000\) % 600, G, 0\];/.test(src), 'page.js sends G from the camera (1 in play)');
    assert(!/\bcam\.(glyph|lw|lh)\b/.test(src), 'no camera state left in far-terrain');
  });
  // The contract between the two page scripts (CAMERA.md, With far-terrain): neither needs the other.
  test('photo contract, far-terrain side: no camera, glyph scale 1 (as in play); a camera\'s scale is honoured', () => {
    const { camGlyph } = glyphScale();
    assert(camGlyph({}) === 1 && camGlyph(undefined) === 1 && camGlyph(null) === 1, 'no camera: 1');
    for (const G of [2, 3, 4]) assert(camGlyph({ __asciiwrapsCameraGlyph: G }) === G, 'camera at ' + G);
    for (const bad of [1, 0, -2, 5, 2.5, '3', NaN, Infinity, {}, true]) assert(camGlyph({ __asciiwrapsCameraGlyph: bad }) === 1, 'odd value ' + String(bad) + ': 1');
    // What the camera sets is what far-terrain reads.
    assert(/window\.__asciiwrapsCameraGlyph = G;/.test(camSrc) && /delete window\.__asciiwrapsCameraGlyph;/.test(camSrc), 'the camera sets the scale and deletes it after');
    assert(/const g = w \? w\.__asciiwrapsCameraGlyph : undefined;/.test(src), 'far-terrain reads the same name');
    // The camera's scales are the ones far-terrain honours.
    const C = cameraPure();
    assert(C.CAM_SCALES.filter(s => s > 1).every(s => camGlyph({ __asciiwrapsCameraGlyph: s }) === s), 'every camera scale above 1');
    // The camera publishes its scale only while raised and puts it back to 1 in the restore.
    assert(/setGlyph\(plan\.glyph\); raised = true;/.test(camSrc) && /setGlyph\(1\);/.test(camSrc), 'raised, then restored');
  });
  test('photo contract, camera side: no far-terrain, nothing to wait for; with it, its answers', () => {
    const farLink = farLinkOf();
    for (const ft of [undefined, null, {}, { photo: null }, { photo: { loading: 1 } }, { draw() {} }]) {
      const l = farLink(ft);
      assert(l.loading() === null && l.begin().far === false && l.ready({ far: true }, true) === true, 'absent: ' + JSON.stringify(ft));
      l.redraw();
    }
    const calls = [];
    const ft = { photo: { loading: () => ({ done: 3, chunks: 9 }), begin: () => ({ far: true, torches: 4 }), ready: (b, r) => { calls.push([b, r]); return false; }, redraw: () => calls.push('redraw') } };
    const l = farLink(ft);
    assert(JSON.stringify(l.loading()) === '{"done":3,"chunks":9}' && l.begin().far === true && l.begin().torches === 4, 'loading and begin');
    assert(l.ready('b', true) === false && calls[0][0] === 'b' && calls[0][1] === true, 'ready passed through');
    l.redraw(); assert(calls.includes('redraw'), 'redraw');
    const thrower = farLink({ photo: { loading() { throw 1; }, begin() { throw 1; }, ready() { throw 1; }, redraw() { throw 1; } } });
    assert(thrower.loading() === null && thrower.begin().far === false && thrower.ready({}, true) === true, 'a failing far-terrain does not stop a photo');
    thrower.redraw();
    // far-terrain publishes it under that name, with those four.
    assert(/photo,\n/.test(src) && /const photo = \{/.test(src) && ['loading()', 'begin()', 'ready(b, raised)', 'redraw()'].every(n => src.includes('    ' + n + ' {')), 'far-terrain api.photo');
    assert(/farLink\(window\.__asciiwrapsFarTerrain\)/.test(camSrc), 'the camera reads window.__asciiwrapsFarTerrain');
  });
  test('photo channel: whole 8-bit RGB(A) PNGs only, within limits; a stamped name with nothing personal; never overwritten', () => {
    const P = require('../src/photo-save.js'), zlib = require('zlib'), os = require('os');
    const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type, 'latin1'), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(P.crc32(t)); return Buffer.concat([len, t, crc]); };
    const png = (w, h, colour = 6, depth = 8) => {
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = colour;
      const bpp = colour === 6 ? 4 : 3, raw = Buffer.alloc((w * bpp + 1) * h);
      return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    };
    const ok = P.checkPng(new Uint8Array(png(3, 2)));
    assert(ok.ok && ok.width === 3 && ok.height === 2, 'a small RGBA PNG: ' + JSON.stringify(ok));
    assert(P.checkPng(png(5, 4, 2)).ok, 'RGB, as a Buffer');
    const no = (data, why) => { const r = P.checkPng(data); assert(!r.ok, why + ' refused'); return r.reason; };
    no('not bytes', 'a string'); no([1, 2, 3], 'an array'); no(new ArrayBuffer(64), 'an ArrayBuffer');
    no(Buffer.from('GIF89a........................................................'), 'a GIF');
    const bad = png(3, 2); bad[20] ^= 1; no(bad, 'a header with a wrong CRC');
    no(png(3, 2).subarray(0, png(3, 2).length - 12), 'no IEND (cut short)');
    no(png(16385, 1), 'over 16384 wide'); no(png(12000, 12000), 'over 120 Mpx'); no(png(0, 4), 'zero wide');
    no(png(3, 2, 3), 'a palette PNG'); no(png(3, 2, 6, 16), '16-bit');
    const big = { length: P.MAX_BYTES + 1 }; assert(P.MAX_BYTES === 256 * 1024 * 1024 && big.length > P.MAX_BYTES, 'size cap 256 MB');
    const d = new Date(2026, 11, 11, 9, 5, 7);
    assert(P.photoName(d) === 'Asciilands_2026-12-11_09-05-07.png' && P.photoName(d, 3) === 'Asciilands_2026-12-11_09-05-07_3.png', 'names: ' + P.photoName(d));
    assert(/^Asciilands_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(_\d+)?\.png$/.test(P.photoName(new Date())), 'only a stamp');
    const fakeApp = packaged => ({ isPackaged: packaged, getPath: k => (k === 'pictures' ? path.join('C:', 'Pics') : '') });
    assert(P.photoDir(fakeApp(true), { ASCIIWRAPS_PHOTO_DIR: 'C:/elsewhere' }) === path.join('C:', 'Pics', 'Asciilands'), 'packaged: Pictures\\Asciilands, the switch ignored');
    assert(P.photoDir(fakeApp(false), { ASCIIWRAPS_PHOTO_DIR: path.join(os.tmpdir(), 'x') }) === path.resolve(path.join(os.tmpdir(), 'x')), 'from source: the test folder');
    assert(P.photoDir(fakeApp(false), {}) === path.join('C:', 'Pics', 'Asciilands'), 'from source without the switch: Pictures');
    // Never overwritten: writePhoto writes with flag wx and takes the next name (_2, _3, ...) when one is taken.
    const ws = P.writePhoto.toString();
    assert(/flag: 'wx'/.test(ws) && /EEXIST/.test(ws) && /photoName\(now, n\)/.test(ws), 'wx and the next name');
  });
  // The free camera (far-terrain 2.1.0). Freecam in the client at hand (11 Dec 2026) is camera-lab's free mode (2):
  // it moves, turns all the way round and tilts; its limits are not in the scripts, so the far land's camera has
  // to hold for every yaw, every pitch up to straight up and down, and anywhere the camera flies to.
  const pageSrc = fs.readFileSync(path.join(__dirname, '..', 'builtin-mods', 'far-terrain', 'page.js'), 'utf8');
  const blockOf = (tag, names) => {
    const a = pageSrc.indexOf('// <' + tag + '>'), b = pageSrc.indexOf('// </' + tag + '>');
    assert(a > 0 && b > a, 'page.js has the ' + tag + ' block');
    return new Function(pageSrc.slice(a, b) + '\nreturn { ' + names + ' };')();
  };
  test('free camera: drawn in the telescope and in freecam (camera-lab akCameraInspect, mask hidden), never in play', () => {
    const { viewKind } = blockOf('viewKind', 'viewKind');
    assert(viewKind(true, true) === 'telescope' && viewKind(true, false) === 'telescope', 'mask shown: telescope');
    assert(viewKind(false, true) === 'free', 'inspect, no mask: free camera');
    assert(viewKind(false, false) === '' && viewKind(false, undefined) === '' && viewKind(false, 1) === '', 'play: nothing');
    // camera-lab sets the flag for every mode; the patches treat it as the telescope; draw() looks the eye up per view.
    assert(/window\.akCameraInspect/.test(pageSrc) && /calibrateFree\(/.test(pageSrc) && /kind === 'free'/.test(pageSrc), 'page wiring');
    const P = require(path.join(__dirname, '..', 'builtin-mods', 'far-terrain', 'patches.src.js'));
    const text = JSON.stringify(P);
    assert((text.match(/akCameraInspect === true\) return true/g) || []).length === 2, 'trial and parity checks both see freecam');
  });
  test('free camera: model rows for every yaw, pitch to +-89 and anywhere; ground points round-trip; past the limit none', () => {
    const { backProject } = blockOf('backProject', 'backProject');
    const s = SEEN[0];
    let n = 0;
    for (const at of [[0, 0], [-327, -647], [2400, -1800], [-5200, 4100]]) {
      for (let yaw = 0; yaw < 360; yaw += 15) for (const pitch of [-89, -60, -30, -5, 0, 5, 30, 60, 80, 85, 89]) {
        const cam = [2, pitch, at[0], at[1], 4237, yaw, 0.63], pose = { x: at[0], y: at[1], z: 4109 };
        assert(C.modelRows(s.h, s.ofs[0], s.ofs[1], 116, pose, cam, C.LENS, C.FOCAL, 89.5) !== null || Math.abs(pitch) >= 89.5, 'rows ' + [yaw, pitch]);
        const p = C.modelRows(s.h, s.ofs[0], s.ofs[1], 116, pose, cam, C.LENS, C.FOCAL, 89.5);
        assert([...p.P0, ...p.P1, ...p.D, ...p.E].every(Number.isFinite), 'finite ' + [yaw, pitch]);
        // Ground points ahead (and to either side) back-project to themselves.
        const fw = p.fwd;
        for (const [ahead, side, z] of [[600, 0, 4000], [5000, -1200, 3800], [40000, 9000, 4500]]) {
          const x = p.E[0] + fw[0] * ahead + fw[1] * side, y = p.E[1] + fw[1] * ahead - fw[0] * side;
          const [X, Y, d] = project(p, s.ofs, x, y, z);
          assert(d > 0, 'ahead is in front ' + [yaw, pitch, ahead]);
          const q = backProject(p, X, Y, z, s.ofs[0], s.ofs[1]);
          assert(Math.hypot(q[0] - x, q[1] - y) < 1e-6 * ahead + 1e-3, 'round trip ' + [yaw, pitch, ahead] + ' ' + q);
          n++;
        }
      }
    }
    assert(n === 4 * 24 * 11 * 3, 'sweep ' + n);
    // The telescope keeps its measured limit (80); the free camera stops short of exactly straight up or down.
    const cam = p => [2, p, 0, 0, 4237, 0, 0.63];
    assert(C.modelRows(s.h, 178, 107, 116, s.pose, cam(85)) === null, 'telescope: 85 none');
    assert(C.modelRows(s.h, 178, 107, 116, s.pose, cam(90), C.LENS, C.FOCAL, 89.5) === null, 'free: 90 none (nothing drawn, never wrong)');
  });
  test('free camera: the sectors in view follow any yaw all the way round, wrapping at south; never none', () => {
    const { bandSpans } = blockOf('bandSpans', 'bandSpans');
    const n = 64, step = 2 * Math.PI / n;
    for (let deg = -360; deg <= 360; deg += 5) {
      const ac = Math.atan2(Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180));
      for (const [half, rE, dmin] of [[0.3, 100, 6000], [0.6, 3000, 20000], [1.2, 200, 3000], [0.1, 0, 90000]]) {
        const spans = bandSpans(ac, half, rE, dmin, n);
        assert(spans.length >= 1 && spans.every(([a, b]) => a >= 0 && b < n && a <= b), 'valid spans ' + [deg, half]);
        const covered = new Set();
        for (const [a, b] of spans) for (let i = a; i <= b; i++) covered.add(i);
        // Every bearing within half (+ margin) of the centre is in a covered sector.
        for (let t = -half; t <= half; t += half / 8) {
          let b = ac + t; b = Math.atan2(Math.sin(b), Math.cos(b));
          assert(covered.has(Math.min(n - 1, Math.floor((b + Math.PI) / step))), 'bearing in view covered ' + [deg, half, t]);
        }
      }
    }
    assert(JSON.stringify(bandSpans(0, 3, 0, 5000, n)) === JSON.stringify([[0, n - 1]]), 'wide: all');
  });
  test('free camera: the sky\'s camera round-trips for every yaw and steep pitches up and down', () => {
    const K = blockOf('sky', 'skyView, skyRay, skyProject');
    for (let yaw = 0; yaw < 360; yaw += 30) for (const pitch of [-89, -70, -45, 0, 45, 70, 86, 89]) {
      const v = K.skyView([2, pitch, 0, 0, 0, yaw, 0.63], 28 / 15, 16 / 9);
      assert(v && Number.isFinite(v.sp) && v.cp > 0, 'view ' + [yaw, pitch]);
      for (const [u, w] of [[0.5, 0.5], [0.1, 0.9], [0.9, 0.2]]) {
        const d = K.skyRay(v, u, w), q = K.skyProject(v, d);
        assert(d.every(Number.isFinite) && Math.abs(Math.hypot(...d) - 1) < 1e-9, 'ray ' + [yaw, pitch, u, w]);
        assert(q && Math.abs(q[0] - u) < 1e-6 && Math.abs(q[1] - w) < 1e-6, 'round trip ' + [yaw, pitch, u, w]);
      }
    }
  });
  return results;
}

module.exports = { run };
if (require.main === module) {
  const r = run();
  console.log(`far terrain tests: ${r.passed} passed, ${r.failed} failed`);
  process.exit(r.failed ? 1 : 0);
}
