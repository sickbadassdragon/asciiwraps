'use strict';
/* Tests for far-terrain's far buildings, the app half: the bake
   (src/far-buildings-bake.js: the wiki's map feed -> FTB1 runs) and the
   fetch schedule and cache (src/far-buildings.js) with a mocked fetch,
   clock and timers, plus one bake through the real worker thread. Plain
   node, no Electron, no network. Run by scripts/check.js (npm run check). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const B = require('../src/far-buildings-bake.js');
const FB = require('../src/far-buildings.js');

const results = { passed: 0, failed: 0 };
async function test(name, fn) {
  try { await fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }
function eq(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// ---------------------------------------------------------------- fixtures
const N = 129;
// An FTT2 tile: heights from h(i, j) (game units), one biome and foliage density everywhere; colours from rgb(i, j)
// ([r, g, b] or null: black).
function tile({ h = () => 1000, bio = 0, fol = 0, deflate = true, rgb = null } = {}) {
  const b = Buffer.alloc(24 + 7 * N * N);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { lo = Math.min(lo, h(i, j)); hi = Math.max(hi, h(i, j)); }
  if (hi === lo) hi = lo + 1;
  b.write('FTT2', 0, 'latin1'); b.writeUInt16LE(N, 4); b.writeUInt16LE(2, 6); b.writeFloatLE(lo, 16); b.writeFloatLE(hi, 20);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) b.writeUInt16LE(Math.round((h(i, j) - lo) / (hi - lo) * 65535), 24 + 2 * (j * N + i));
  b.fill(bio, 24 + 5 * N * N, 24 + 6 * N * N); b.fill(fol, 24 + 6 * N * N, 24 + 7 * N * N);
  if (rgb) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const c = rgb(i, j); if (c) for (let k = 0; k < 3; k++) b[24 + 2 * N * N + 3 * (j * N + i) + k] = c[k]; }
  return deflate ? zlib.deflateSync(b) : b;
}
const INDEX = {
  regions: { 'explore-p1-m1': { q: 1, r: -1, cx: 0, cy: 0 }, 'explore-p2-m1': { q: 2, r: -1, cx: 0, cy: 0 }, 'explore-p3-m1': { q: 3, r: -1, sea: true } },
  vegetation: { seaLevel: 440, biomes: [{ name: 'none', canopyM: 0 }, { name: 'forest', canopyM: 20 }] },
};
const TYPES = ['wood_foundation', 'wood_wall', 'wood_roof', 'stone_wall', 'campfire', 'townhall', 'stone_floor'];
// Pieces: [zoneIdx, type, x, y, z, yaw].
function feed(pieces, extra = {}) {
  return { realm: 'eu', recordedAt: 1796881925778, pieces: pieces.length,
    zones: [['explore-p1-m1', 'A', 'plains', 1, -1, 0, 0], ['explore-p2-m1', 'B', 'forest', 2, -1, 0, 0], ['explore-p3-m1', 'Sea', 'ocean', 3, -1, 0, 0], ['explore-p9-m9', 'Gone', 'plains', 9, -9, 0, 0]],
    types: TYPES, s: pieces.flat(), ...extra };
}
// One house in region A at (100, 100): a foundation (z 0), a wood wall on it (z 0.5) and a roof (z 6.5, rising north).
const HOUSE = [[0, 0, 102, 102, 0, 0], [0, 1, 99, 102, 0.5, 90], [0, 2, 102, 102, 6.5, 0]];
const tilesOf = map => ({ index: INDEX, tile: id => map[id] || null });

// A fake world for the schedule: a clock, timers that run when the clock passes them, a fetch that answers from a list
// (the map feed's) or, for the towns feed, from its own list (towns; none left: offline) into townCalls.
function world({ answers = [], towns = [], runs = true, dir } = {}) {
  const w = { t: 1_800_000_000_000, timers: [], calls: [], townCalls: [], logs: [], runs, jobs: [] };
  w.now = () => w.t;
  w.setTimer = (fn, ms) => { const tm = { at: w.t + Math.max(0, ms), fn, live: true }; w.timers.push(tm); return tm; };
  w.clearTimer = tm => { if (tm) tm.live = false; };
  w.fetch = async (url, init) => {
    const isTowns = url === FB.TOWNS_URL;
    (isTowns ? w.townCalls : w.calls).push({ url, init, at: w.t });
    const a = (isTowns ? towns : answers).shift();
    if (!a) throw new Error('offline');
    if (a instanceof Error) throw a;
    const hd = a.headers || {};
    return { status: a.status, headers: { get: k => hd[k.toLowerCase()] ?? null }, arrayBuffer: async () => Buffer.from(a.body || '') };
  };
  w.baked = 0;
  // The bake: FTB1-<recordedAt>; the record it returns lists the feeds folded in (as trackTorches would keep them).
  w.bake = async job => {
    w.baked++;
    const text = job.body ? job.body.toString('utf8') : zlib.brotliDecompressSync(job.raw).toString('utf8');
    const f = JSON.parse(text);
    w.jobs.push({ recordedAt: f.recordedAt, towns: job.towns ? job.towns.toString() : null, record: job.record ? job.record.toString() : null, now: job.now });
    if (!f.ok) throw new Error('does not bake');
    const rec = job.record ? JSON.parse(job.record.toString()) : { feeds: [] };
    if (!rec.feeds.includes(f.recordedAt)) rec.feeds.push(f.recordedAt);
    return { bytes: Buffer.from('FTB1-' + f.recordedAt), raw: job.body ? zlib.brotliCompressSync(job.body) : null, recordedAt: f.recordedAt, realm: f.realm, stats: { runs: 1 },
      record: JSON.stringify(rec) };
  };
  // Runs every due timer (in order) until none is due; awaits their work.
  w.advance = async ms => {
    w.t += ms;
    for (;;) {
      const due = w.timers.filter(tm => tm.live && tm.at <= w.t).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false; due.fn();
      for (let k = 0; k < 20; k++) await new Promise(r => setImmediate(r));
    }
  };
  w.make = () => FB.create({ dir, runs: () => w.runs, tiles: () => ({ index: Buffer.from(JSON.stringify(INDEX)), file: () => Buffer.from('t') }),
    fetch: w.fetch, now: w.now, setTimer: w.setTimer, clearTimer: w.clearTimer, bake: w.bake, log: (...a) => w.logs.push(a.join(' ')) });
  return w;
}
const body = (recordedAt, extra = {}) => JSON.stringify({ ok: true, realm: 'eu', recordedAt, ...extra });
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'far-buildings-'));

async function run() {
  // ---------------------------------------------------------------- bake
  await test('bake: a house becomes columns on its floor, with a roof wedge rising north', () => {
    const r = B.bake(feed(HOUSE), tilesOf({ 'explore-p1-m1': tile() }));
    const d = B.decode(r.bytes);
    eq(d.realm, 'eu', 'realm'); eq(d.recordedAt, 1796881925778, 'recordedAt'); eq(d.version, B.BAKE_VERSION, 'version');
    eq(d.regions.size, 1, 'regions'); assert(d.regions.has('1,-1'), 'region A');
    // Foundation 6 x 6 at (102, 102): 99..105, less 0.5 m a side -> cells 280 (96..100), 281, 282 (104..108) each way.
    let cells = 0, maxTop = 0, wedges = 0;
    for (let k = 0; k < d.runs; k++) {
      cells += d.len[k] * d.rows[k];
      assert(d.i[k] >= 280 && d.i[k] + d.len[k] <= 283 && d.j[k] >= 280 && d.j[k] + d.rows[k] <= 283, 'cells under the house');
      eq(d.bottom[k], 1000 - 16, 'bottom: 1 m under the ground');
      maxTop = Math.max(maxTop, d.top[k]);
      if (d.flags[k] & B.F.WEDGE) { wedges++; eq((d.flags[k] >> B.F.DIR_SHIFT) & 3, 1, 'roof rises north (+y)'); assert(d.flags[k] & B.F.TOP_ROOF, 'roof colour'); }
    }
    eq(cells, 9, 'nine 4 m cells'); eq(maxTop, 1000 + (6.5 + 3) * 16, 'top: floor + roof top');
    eq(wedges > 0, true, 'a wedge');
    eq(r.stats.used, 3, 'pieces used'); eq(r.stats.bases, 1, 'one base');
  });
  await test('bake: stations, plots and fires make no column; zones without a tile (sea, unknown) are left out', () => {
    const r = B.bake(feed([[0, 4, 0, 0, 0, 0], [2, 1, 0, 0, 0.5, 0], [3, 1, 0, 0, 0.5, 0], [0, 5, -300, 0, 0, 0]]), tilesOf({ 'explore-p1-m1': tile() }));
    const d = B.decode(r.bytes);
    eq(r.stats.untiled, 2, 'untiled pieces'); eq(r.stats.used, 1, 'only the town hall');
    let top = 0; for (let k = 0; k < d.runs; k++) top = Math.max(top, d.top[k]);
    eq(top, 1000 + 10 * 16, 'town hall 10 m');
  });
  await test('bake: the floor is the ground under the floor pieces near each piece (not one floor for a whole hillside town)', () => {
    // Ground rises 1 game unit a metre eastward; two touching houses 60 m apart in a row of foundations.
    const h = i => 1000 + 16 * i;   // 16 units (1 m) a 16 m point = 1/16 per metre... steep enough to show
    const row = [];
    for (let x = 0; x <= 60; x += 6) row.push([0, 0, x + 3, 3, 0, 0]);
    row.push([0, 1, 3, 3, 0.5, 0], [0, 1, 63, 3, 0.5, 0]);
    const r = B.bake(feed(row), tilesOf({ 'explore-p1-m1': tile({ h: (i) => h(i) }) }));
    const d = B.decode(r.bytes);
    eq(r.stats.bases, 1, 'one base (touching)');
    // Every column's top stays within 2 m of the ground under it plus its pieces (6.5 m), never the far end's floor.
    for (let k = 0; k < d.runs; k++) assert(d.top[k] - d.bottom[k] <= (6.5 + 1 + 2) * 16 + d.len[k] * 4, `column ${k} too tall: ${(d.top[k] - d.bottom[k]) / 16} m`);
  });
  await test('bake: columns under the far canopy are flagged hidden, above it not', () => {
    // Forest 20 m canopy, density 1: the lowest the far mesh puts it is 0.45 x 20 = 9 m above the ground.
    const pieces = [[1, 0, 0, 0, 0, 0], [1, 1, 0, 3, 0.5, 0], [1, 0, 200, 0, 0, 0], ...[0.5, 6.5, 12.5].map(z => [1, 3, 200, 3, z, 0])];
    const r = B.bake(feed(pieces), tilesOf({ 'explore-p2-m1': tile({ bio: 1, fol: 255 }) }));
    const d = B.decode(r.bytes);
    let low = 0, tall = 0;
    for (let k = 0; k < d.runs; k++) {
      const x = -1024 + 4 * d.i[k];
      if (x < 100) { assert(d.flags[k] & B.F.HIDDEN, 'low house hidden'); low++; } else if (d.top[k] > 1000 + 15 * 16) { assert(!(d.flags[k] & B.F.HIDDEN), 'tower above the canopy'); tall++; }
    }
    assert(low && tall, 'both seen');
    eq(B.decode(B.bake(feed(pieces), tilesOf({ 'explore-p2-m1': tile({ bio: 1, fol: 0 }) })).bytes).flags.some(f => f & B.F.HIDDEN), false, 'no canopy, nothing hidden');
  });
  await test('bake: runs merge along x and y, and FTB1 round-trips (deflated or not)', () => {
    const pieces = [];
    for (let x = -30; x <= 30; x += 6) for (let y = -12; y <= 12; y += 6) pieces.push([0, 0, x, y, 0, 0]);
    const r = B.bake(feed(pieces), tilesOf({ 'explore-p1-m1': tile({ deflate: false }) }));
    const d = B.decode(r.bytes), raw = B.decode(zlib.inflateSync(r.bytes));
    eq(d.runs, 1, 'one flat slab is one run'); eq(raw.runs, 1, 'inflated');
    eq(d.len[0] * 4 >= 60 && d.rows[0] * 4 >= 24, true, 'its size');
    eq(r.stats.rawBytes, 32 + 16 + 11 + 16, 'header, one region, one run, an empty light section (version 3: with litAt)');
    eq(d.lights.count, 0, 'no lights');
  });
  await test('bake: lava points of the tiles are lights, in every land region (with pieces or not), none in the sea', () => {
    // Region B (no pieces) has lava at tile points (10, 20) and (11, 20), ground rising 2 units a point eastward; A has
    // lava at (64, 64), where its house is not; a region without lava has none.
    const lava = pts => (i, j) => (pts.some(([a, b]) => a === i && b === j) ? B.LAVA_RGB : [150, 144, 136]);
    const tiles = tilesOf({ 'explore-p1-m1': tile({ rgb: lava([[64, 64]]) }), 'explore-p2-m1': tile({ h: i => 1000 + 2 * i, rgb: lava([[10, 20], [11, 20]]) }) });
    const r = B.bake(feed(HOUSE), tiles);
    const d = B.decode(r.bytes), L = d.lights;
    eq(r.stats.lavaLights, 3, 'three lava points'); eq(r.stats.pieceLights, 0, 'no piece is a light');
    eq(L.count, 3, 'decoded'); eq(L.regions.size, 2, 'two regions');
    const b = L.regions.get('2,-1');
    assert(b && b.count === 2, 'region B (no pieces) has its two');
    for (let k = b.first, n = 0; k < b.first + b.count; k++, n++) {
      eq(L.x[k], -1024 + 16 * (10 + n), 'x'); eq(L.y[k], -1024 + 16 * 20, 'y');
      assert(Math.abs(L.floor[k] - (1000 + 2 * (10 + n))) <= 1, `floor: the ground there (${L.floor[k]})`);
      eq(L.up[k], 8, '8 game units over it, as the game lights lava');
      eq(L.kind[k], B.LIGHT.LAVA | B.intensityOf(24, 1) << 4, 'lava colour, intensity of radius 24 x power 1');
    }
    eq(B.intensityOf(24, 1), 3, 'lava: class 3'); eq(B.intensityOf(22, 0.8), 2, 'a torch would be 2');
    const a = L.regions.get('1,-1');
    eq(a.count, 1, 'region A'); eq(L.x[a.first], 0, 'at its centre');
    eq(B.decode(B.bake(feed(HOUSE), tilesOf({ 'explore-p1-m1': tile() })).bytes).lights.count, 0, 'no lava, no lights');
  });
  await test('bake: no placed piece is a light by default; a light type lights each such piece on its columns\' floor', () => {
    // A campfire beside the house, on the foundation's floor (z 0.5), and a torch-like type on the wall's top.
    const pieces = [...HOUSE, [0, 4, 104, 104, 0.5, 0]];
    const plain = B.bake(feed(pieces), tilesOf({ 'explore-p1-m1': tile({ h: i => 1000 + 4 * i }) }));
    eq(plain.stats.lights, 0, 'LIGHT_TYPES is empty: no lights'); eq(Object.keys(B.LIGHT_TYPES).length, 0, 'empty table');
    const r = B.bake(feed(pieces), tilesOf({ 'explore-p1-m1': tile({ h: i => 1000 + 4 * i }) }),
      { lightTypes: { campfire: { up: 1, colour: B.LIGHT.FLAME, radius: 18, power: 1 } } });
    const d = B.decode(r.bytes), L = d.lights;
    eq(r.stats.pieceLights, 1, 'one light'); eq(L.count, 1, 'decoded');
    eq(L.x[0], 104, 'x'); eq(L.y[0], 104, 'y'); eq(L.up[0], (0.5 + 1) * 16, 'its z and the light\'s own height');
    eq(L.kind[0], B.LIGHT.FLAME | 2 << 4, 'flame, radius 18 x 1: class 2');
    // The floor the house's columns stand on: their top less the roof's height above the floor.
    let top = 0; for (let k = 0; k < d.runs; k++) top = Math.max(top, d.top[k]);
    eq(L.floor[0], top - (6.5 + 3) * 16, 'on the columns\' floor');
  });
  await test('bake: a version 1 file (no light section) decodes with no lights', () => {
    const r = B.bake(feed(HOUSE), tilesOf({ 'explore-p1-m1': tile() }));
    const raw = zlib.inflateSync(r.bytes);
    raw.writeUInt32LE(0, 28); raw.writeUInt16LE(1, 4);
    const d = B.decode(raw);
    eq(d.version, 1, 'version'); eq(d.lights.count, 0, 'no lights'); eq(d.runs, B.decode(r.bytes).runs, 'same runs');
    eq(B.BAKE_VERSION, 3, 'bake version 3 (torches): caches bake again from their raw copy');
  });
  // ---------------------------------------------------------------- torches (bake version 3)
  // Torch fixtures: a feed of one region (A) with walls, posts and wall torches; types beside TYPES.
  const TT = [...TYPES, 'wall_torch', 'torch_post', 'wood_flat_roof'];
  const WT = TT.indexOf('wall_torch'), TP = TT.indexOf('torch_post'), FR = TT.indexOf('wood_flat_roof');
  const tfeed = (pieces, recordedAt = 1796881925778) => feed(pieces, { types: TT, recordedAt });
  const H = 3600 * 1000;
  await test('torches: a wall torch 0.85 m in front of a wall on its line is on a face (facing kept); else on a top', () => {
    // Wall (yaw 0: along x) at (0, 0); torches at yaw 0 (faces +y) 0.85 m in front, at yaw 180 behind it (faces -y),
    // one 2 m off the face (a top: no wall 0.85 m behind), one at yaw 90 (another line), one past the wall's end.
    const pieces = [[0, 1, 0, 0, 0.5, 0], [0, WT, 0, 0.85, 2.5, 0], [0, WT, 1, -0.85, 2.5, 180], [0, WT, 0, 2, 2.5, 0], [0, WT, 0.85, 0, 2.5, 90], [0, WT, 4, 0.85, 2.5, 0]];
    const f = tfeed(pieces), lt = B.litTorches(f, null, null, f.recordedAt), kind = [];
    // A record that saw them all appear an hour ago: all young, so all are shown.
    const rec = { v: 1, realm: 'eu', since: f.recordedAt - 5 * H, at: f.recordedAt, seen: {} };
    pieces.forEach(p => { if (p[1] === WT) rec.seen[B.torchKey('explore-p1-m1', true, p[2], p[3], p[4], p[5])] = [f.recordedAt, f.recordedAt - H]; });
    const all = B.litTorches(f, null, rec, f.recordedAt);
    for (let i = 1; i < pieces.length; i++) kind.push(all.lit.get(i) && all.lit.get(i).kind);
    eq(kind.join(','), 'sconce,sconce,top,top,top', 'face, back face, off the wall, other line, past the end');
    eq(all.stats.young, 5, 'all young (first seen an hour ago)');
    eq(lt.stats.torches, 5, 'five torches');
    eq(B.facingByte(0), 0, 'yaw 0'); eq(B.facingByte(180), 90, 'yaw 180'); eq(B.facingByte(-90), 135, 'yaw -90 = 270'); eq(B.facingByte(359), 0, 'yaw 359 rounds to 0');
    // Baked: brightness from p (young: 0.98 -> 0.35 + 0.65 x 0.98), facing yaw / 2 for faces, 255 for tops, height by kind.
    const d = B.decode(B.bake(f, tilesOf({ 'explore-p1-m1': tile() }), { record: rec }).bytes), L = d.lights;
    eq(L.count, 5, 'five torch lights'); eq(L.litAt, f.recordedAt, 'lit for the feed\'s time by default');
    const at = (x, y) => { let best = -1, bd = Infinity; for (let k = 0; k < L.count; k++) { const dd = Math.hypot(L.x[k] - x, L.y[k] - y); if (dd < bd) { bd = dd; best = k; } } return best; };
    const a = at(0, 0.85), b = at(1, -0.85), c = at(0, 2);
    eq(L.face[a], 0, 'front face: yaw 0'); eq(L.face[b], 90, 'back face: yaw 180'); eq(L.face[c], B.FACING_ALL, 'top: all sides');
    eq(L.up[a], Math.round((2.5 + B.TORCH_UP.sconce) * 16), 'face torch: 0.63 m over its z'); eq(L.up[c], Math.round((2.5 + B.TORCH_UP.top) * 16), 'top: 0.81 m');
    eq(L.bright[a], Math.round((0.35 + 0.65 * 0.98) * 255), 'young brightness'); eq(L.kind[a], B.TORCH_KIND, 'flame, class 3');
    eq(L.floor[a], 1000, 'on the ground floor');
  });
  await test('torches: dither shows about p of the groups; halls raise old wall torches, posts less; roofed posts left out', () => {
    // 300 old posts and 300 old wall torches (tops), each alone (60 m apart), age unknown and over 72 h since the first
    // feed: young 0. No towns: p 0.03 for all.
    const pieces = [];
    for (let k = 0; k < 300; k++) pieces.push([0, TP, -900 + 60 * (k % 30), -900 + 60 * Math.floor(k / 30), 0, 0]);
    for (let k = 0; k < 300; k++) pieces.push([0, WT, -870 + 60 * (k % 30), -870 + 60 * Math.floor(k / 30), 3, 0]);
    const f = tfeed(pieces), rec = B.trackTorches(null, f), later = f.recordedAt + 100 * H;
    const none = B.litTorches(f, null, rec, later);
    eq(none.stats.young, 0, 'none young 100 h after the first feed');
    assert(none.stats.shown >= 6 && none.stats.shown <= 40, `p 0.03: about 18 of 600 shown (${none.stats.shown})`);
    // A 40-resident hall (power sqrt 40 = 6.3) in a block of torches 16 m apart (each cell a wire, each torch its own
    // 15 m group): within 3 cells the current stays over 4 (p 0.8 for wall torches, 0.35 x that for posts).
    const dense = [];
    for (let k = 0; k < 400; k++) dense.push([0, k % 2 ? WT : TP, 16 * (k % 20) - 152, 16 * Math.floor(k / 20) - 152, 3, 0]);
    const g = tfeed(dense), towns = { f: ['name', 'zone', 'x', 'y', 'residents'], eu: [['Big', 'explore-p1-m1', 0, 0, 40]] };
    const lit = B.litTorches(g, towns, B.trackTorches(null, g), g.recordedAt + 100 * H);
    const n = { post: 0, top: 0 }, on = { post: 0, top: 0 };
    dense.forEach((p, i) => { if (Math.max(Math.abs(p[2]), Math.abs(p[3])) > 48) return; const k = p[1] === TP ? 'post' : 'top'; n[k]++; if (lit.lit.has(i)) on[k]++; });
    assert(on.top / n.top > 0.6, `wall torches near a 40-resident hall mostly shown (${on.top} of ${n.top})`);
    assert(on.post / n.post < 0.5, `posts less (${on.post} of ${n.post})`);
    // A post with a flat roof 3 m over it is indoors: never shown, even young.
    const roofed = tfeed([[0, TP, 100, 100, 0, 0], [0, FR, 100, 100, 3, 0]]);
    const rr = B.litTorches(roofed, null, { v: 1, realm: 'eu', since: 1, at: roofed.recordedAt, seen: { [B.torchKey('explore-p1-m1', false, 100, 100, 0, 0)]: [roofed.recordedAt, roofed.recordedAt - H] } }, roofed.recordedAt);
    eq(rr.lit.size, 0, 'roofed post left out'); eq(rr.stats.roofedPosts, 1, 'counted');
  });
  await test('torches: groups within 15 m burn together; the choice is stable', () => {
    const pieces = [];
    for (let k = 0; k < 200; k++) { const x = -900 + 90 * (k % 20), y = -900 + 90 * Math.floor(k / 20); pieces.push([0, TP, x, y, 0, 0], [0, TP, x + 10, y, 0, 0]); }
    const f = tfeed(pieces), rec = B.trackTorches(null, f), now = f.recordedAt + 100 * H;
    const a = B.litTorches(f, { f: ['zone', 'x', 'y', 'residents'], eu: [] }, rec, now), b = B.litTorches(f, null, rec, now);
    for (let k = 0; k < pieces.length; k += 2) eq(a.lit.has(k), a.lit.has(k + 1), 'pair ' + k);
    eq([...a.lit.keys()].join(), [...b.lit.keys()].join(), 'same choice every bake');
  });
  await test('torches: trackTorches keeps first sightings across restarts and gaps; youngChance follows FORMULA.md', () => {
    const T0 = 1796881925778, mk = (at, list) => tfeed(list.map(([x, wall]) => [0, wall ? WT : TP, x, 0, 0, 0]), at);
    const s1 = B.trackTorches(null, mk(T0, [[10], [20, true]]));
    eq(s1.since, T0, 'since'); eq(Object.keys(s1.seen).length, 2, 'two');
    for (const v of Object.values(s1.seen)) eq(v.join(), T0 + ',0', 'first feed: unknown age');
    // Restart: the record goes through JSON (torches-<realm>.json) and on.
    const s2 = B.trackTorches(JSON.parse(JSON.stringify(s1)), mk(T0 + H, [[10], [20, true], [30]]));
    eq(s2.seen[B.torchKey('explore-p1-m1', false, 30, 0, 0, 0)].join(), (T0 + H) + ',' + T0, 'new: first seen, the feed before');
    eq(s2.seen[B.torchKey('explore-p1-m1', false, 10, 0, 0, 0)].join(), T0 + ',0', 'old kept');
    eq(B.trackTorches(s2, mk(T0 + H, [])), s2, 'the same feed changes nothing'); eq(B.trackTorches(s2, mk(T0, [])), s2, 'nor an older one');
    // A gap: the app off for 50 h; a torch placed in it; one gone.
    const s3 = B.trackTorches(JSON.parse(JSON.stringify(s2)), mk(T0 + 51 * H, [[10], [30], [40]]));
    eq(s3.seen[B.torchKey('explore-p1-m1', false, 40, 0, 0, 0)].join(), (T0 + 51 * H) + ',' + (T0 + H), 'after the gap: before = the last feed kept');
    eq(s3.seen[B.torchKey('explore-p1-m1', true, 20, 0, 0, 0)], undefined, 'gone: dropped');
    eq(s3.since, T0, 'since kept');
    const k40 = s3.seen[B.torchKey('explore-p1-m1', false, 40, 0, 0, 0)];
    eq(B.youngChance(k40, s3, T0 + 60 * H, 0.12), 1, 'now within 72 h of the feed before: surely young');
    const mid = B.youngChance(k40, s3, T0 + 100 * H, 0.12);
    assert(Math.abs(mid - (T0 + 51 * H + B.BURN_MS - (T0 + 100 * H)) / (50 * H)) < 1e-9, `between: the share of the gap still burning (${mid})`);
    eq(B.youngChance(k40, s3, T0 + 51 * H + B.BURN_MS, 0.12), 0, '72 h after first seen: burnt out');
    eq(B.youngChance(s3.seen[B.torchKey('explore-p1-m1', false, 10, 0, 0, 0)], s3, T0 + 36 * H, 0.12), 0.06, 'first feed: the prior, half gone after 36 h');
    eq(B.youngChance(null, null, T0, 0.33), 0.33, 'no record: the prior');
    eq(B.trackTorches(s3, { ...mk(T0 + 52 * H, []), realm: 'na' }).since, T0 + 52 * H, 'another realm: a new record');
  });
  await test('torches: a version 2 file reads with full brightness and all-round facing', () => {
    const lava = (i, j) => (i === 10 && j === 10 ? B.LAVA_RGB : [1, 2, 3]);
    const v3 = zlib.inflateSync(B.bake(feed(HOUSE), tilesOf({ 'explore-p1-m1': tile({ rgb: lava }) })).bytes);
    // Rewrite as version 2: an 8-byte light section head and no brightness or facing columns.
    const lo = v3.readUInt32LE(28), LR = v3.readUInt32LE(lo), L = v3.readUInt32LE(lo + 4);
    const v2 = Buffer.concat([v3.subarray(0, lo + 8), v3.subarray(lo + 16, lo + 16 + 12 * LR + 9 * L)]);
    v2.writeUInt16LE(2, 4);
    const d = B.decode(v2);
    eq(d.lights.count, 1, 'one lava light'); eq(d.lights.bright[0], 255, 'brightness'); eq(d.lights.face[0], 255, 'facing'); eq(d.lights.litAt, 0, 'no litAt');
    eq(d.lights.up[0], 8, 'up'); eq(B.decode(v3).lights.bright[0], 255, 'lava in version 3: 255 too');
  });
  await test('bake: a broken feed is refused', () => {
    let threw = false;
    try { B.bake({ zones: [], types: [], s: [1, 2, 3] }, tilesOf({})); } catch { threw = true; }
    eq(threw, true, 'refused');
  });
  await test('bake: the real worker thread bakes a feed and brotli-packs it', async () => {
    const dir = tmpDir();
    try {
      const fb = FB.create({ dir, runs: () => true, tiles: () => null, log: () => {} });
      // workerBake through a check: fetch answers the feed, tiles come from a stub.
      const tilesBytes = tile();
      const f = feed(HOUSE);
      const fb2 = FB.create({ dir, runs: () => true, log: () => {},
        tiles: () => ({ index: Buffer.from(JSON.stringify(INDEX)), file: name => (name === 'explore-p1-m1.bin' ? tilesBytes : null) }),
        fetch: async () => ({ status: 200, headers: { get: () => null }, arrayBuffer: async () => Buffer.from(JSON.stringify(f)) }) });
      fb.stop();
      await fb2._check('eu');
      fb2.stop();
      const d = B.decode(fs.readFileSync(path.join(dir, 'eu.ftb')));
      eq(d.realm, 'eu', 'baked realm'); assert(d.runs > 0, 'runs');
      eq(JSON.parse(zlib.brotliDecompressSync(fs.readFileSync(path.join(dir, 'eu.json.br'))).toString()).recordedAt, f.recordedAt, 'raw kept');
      eq(fb2.state().realms.eu.recordedAt, f.recordedAt, 'state');
      const rec = JSON.parse(fs.readFileSync(path.join(dir, 'torches-eu.json'), 'utf8'));
      eq(rec.v, 1, 'the worker folded the feed into a torch record'); eq(rec.at, f.recordedAt, 'record at');
      // A broken record on disk: the worker starts a new one.
      fs.writeFileSync(path.join(dir, 'torches-eu.json'), '{broken');
      const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); st.realms.eu.bakeVersion = 1; fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(st));
      const fb3 = FB.create({ dir, runs: () => true, log: () => {}, tiles: () => ({ index: Buffer.from(JSON.stringify(INDEX)), file: name => (name === 'explore-p1-m1.bin' ? tilesBytes : null) }) });
      fb3.start(); fb3.request('eu'); await fb3._run(); fb3.stop();
      eq(JSON.parse(fs.readFileSync(path.join(dir, 'torches-eu.json'), 'utf8')).since, f.recordedAt, 'a new record after a broken one');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  // ---------------------------------------------------------------- schedule and cache
  await test('schedule: the first request fetches the whole feed, generic User-Agent, no cookies; then it is served', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(111) }] });
      const fb = w.make(); fb.start();
      eq(w.timers.length, 0, 'no realm known yet: nothing at start');
      eq(fb.request('eu'), null, 'nothing cached yet');
      await w.advance(0);
      eq(w.calls.length, 1, 'one fetch');
      eq(w.calls[0].url, FB.URL_BASE + 'eu', 'whole feed, no since');
      const hd = w.calls[0].init.headers;
      eq(hd['User-Agent'], FB.USER_AGENT, 'user agent');
      assert(!/asciilands|discord|google|@/i.test(JSON.stringify(w.calls[0].init.headers)), 'nothing about the player');
      eq(w.calls[0].init.credentials, 'omit', 'no cookies');
      assert(!('Cookie' in hd) && !('cookie' in hd), 'no cookie header');
      const got = fb.request('eu');
      assert(got && got.bytes.toString() === 'FTB1-111', 'served after the bake');
      eq(fs.readFileSync(path.join(dir, 'eu.ftb')).toString(), 'FTB1-111', 'cached on disk');
      assert(fs.existsSync(path.join(dir, 'eu.json.br')), 'raw feed cached');
      eq(fb.state().realm, 'eu', 'realm kept');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('schedule: at most once an hour; then ?since= and 204 keeps the cache', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(111) }, { status: 204 }, { status: 200, body: body(222) }] });
      const fb = w.make(); fb.start();
      fb.request('eu'); await w.advance(0);
      for (let k = 0; k < 10; k++) { fb.request('eu'); await w.advance(5 * 60 * 1000); }
      eq(w.calls.length, 1, 'no second fetch within the hour (50 min of requests)');
      await w.advance(10 * 60 * 1000 + 1);
      eq(w.calls.length, 2, 'second fetch after an hour');
      eq(w.calls[1].url, FB.URL_BASE + 'eu&since=111', 'since the cached feed');
      eq(fb.request('eu').bytes.toString(), 'FTB1-111', '204: cache stays');
      eq(w.baked, 2, '204 an hour on: baked again from the cached feed (young torches burn out), no download');
      await w.advance(FB.HOUR);
      eq(w.calls.length, 3, 'hourly while running');
      eq(fb.request('eu').bytes.toString(), 'FTB1-222', 'new feed served');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('schedule: failures back off (1, 2, 4, 8, 8 hours) and the cache is still served', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(111) }, { status: 503 }, new Error('offline'), { status: 429 }, { status: 500 }, { status: 500 }, { status: 204 }] });
      const fb = w.make(); fb.start();
      fb.request('eu'); await w.advance(0);
      await w.advance(FB.HOUR); eq(w.calls.length, 2, 'hour 1: 503');
      const gaps = [1, 2, 4, 8];
      for (const g of gaps) {
        const before = w.calls.length;
        await w.advance(g * FB.HOUR - 1000); eq(w.calls.length, before, `not before ${g} h`);
        await w.advance(1000); eq(w.calls.length, before + 1, `after ${g} h`);
        eq(fb.request('eu').bytes.toString(), 'FTB1-111', 'cache served while failing');
      }
      await w.advance(8 * FB.HOUR); eq(w.calls.length, 7, '204 after the failures');
      eq(fb.state().realms.eu.failures, 0, 'failures reset');
      await w.advance(FB.HOUR); eq(w.calls.length, 8, 'back to hourly');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('schedule: offline with no cache serves nothing; a feed that does not bake counts as a failure', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [new Error('offline'), { status: 200, body: JSON.stringify({ ok: false, realm: 'eu', recordedAt: 5 }) }] });
      const fb = w.make(); fb.start();
      eq(fb.request('eu'), null, 'none'); await w.advance(0);
      eq(fb.request('eu'), null, 'still none after the failure');
      await w.advance(FB.HOUR);
      eq(w.calls.length, 2, 'retried after an hour');
      eq(fb.request('eu'), null, 'bad feed: none');
      eq(fb.state().realms.eu.failures, 2, 'two failures');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('schedule: nothing while far-terrain does not run; only well-formed realms; only the realm asked for', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, runs: false, answers: [{ status: 200, body: body(1) }, { status: 200, body: JSON.stringify({ ok: true, realm: 'na', recordedAt: 2 }) }] });
      const fb = w.make(); fb.start();
      eq(fb.request('eu'), null, 'off: nothing'); await w.advance(FB.HOUR * 3);
      eq(w.calls.length, 0, 'off: no fetch');
      w.runs = true;
      for (const bad of ['', 'EU', 'e', '../x', 'eu.bin', 'abcdefghi']) eq(fb.request(bad), null, 'refused ' + bad);
      eq(w.calls.length, 0, 'no fetch for a bad realm');
      fb.request('na'); await w.advance(0);
      eq(w.calls.length, 1, 'fetched'); eq(w.calls[0].url, FB.URL_BASE + 'na', 'the realm asked for only');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('schedule: at start, the cached realm is checked once if older than an hour (after the game starts), else on the hour', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(111) }, { status: 204 }, { status: 204 }] });
      let fb = w.make(); fb.start(); fb.request('eu'); await w.advance(0); fb.stop();
      // Restart 20 minutes later: fresh cache, served at once, next check at the hour.
      w.t += 20 * 60 * 1000; w.timers.length = 0;
      fb = w.make(); fb.start();
      eq(fb.request('eu').bytes.toString(), 'FTB1-111', 'served from disk after a restart');
      await w.advance(39 * 60 * 1000); eq(w.calls.length, 1, 'not yet');
      await w.advance(2 * 60 * 1000); eq(w.calls.length, 2, 'on the hour');
      fb.stop();
      // Restart 3 hours later without any request: the start check runs by itself, a little after start.
      w.t += 3 * FB.HOUR; w.timers.length = 0;
      fb = w.make(); fb.start();
      await w.advance(5000); eq(w.calls.length, 2, 'not in the first seconds');
      await w.advance(20000); eq(w.calls.length, 3, 'start check');
      eq(w.calls[2].url, FB.URL_BASE + 'eu&since=111', 'since');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('cache: a bake from another bake version is baked again from the cached feed, with no download', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(111) }] });
      let fb = w.make(); fb.start(); fb.request('eu'); await w.advance(0); fb.stop();
      const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
      st.realms.eu.bakeVersion = B.BAKE_VERSION - 1;
      fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(st));
      w.timers.length = 0;
      fb = w.make(); fb.start();
      eq(fb.request('eu'), null, 'old bake not served');
      await w.advance(0);
      eq(w.calls.length, 1, 'no download'); eq(w.baked, 2, 'baked again');
      eq(fb.request('eu').bytes.toString(), 'FTB1-111', 'served again');
      eq(fb.state().realms.eu.bakeVersion, B.BAKE_VERSION, 'version');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  const TOWNS = (n = 1) => JSON.stringify({ f: ['name', 'zone', 'x', 'y', 'residents'], at: { eu: n }, eu: [['T', 'explore-p1-m1', 0, 0, n]], na: [] });
  await test('towns: fetched in the map check after the map answers, same User-Agent, no cookies; its copy goes to the bake', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(111) }], towns: [{ status: 200, body: TOWNS(5), headers: { 'cache-control': 'public, max-age=60' } }] });
      const fb = w.make(); fb.start(); fb.request('eu'); await w.advance(0);
      eq(w.townCalls.length, 1, 'one towns fetch'); eq(w.townCalls[0].url, FB.TOWNS_URL, 'url');
      const i = w.townCalls[0].init;
      eq(i.headers['User-Agent'], FB.USER_AGENT, 'user agent'); eq(i.credentials, 'omit', 'no cookies'); assert(!('Cookie' in i.headers), 'no cookie header');
      eq(fs.readFileSync(path.join(dir, 'towns.json'), 'utf8'), TOWNS(5), 'cached');
      eq(w.jobs[0].towns, TOWNS(5), 'the bake got the new towns'); eq(w.jobs[0].record, null, 'and no record yet');
      eq(w.jobs[0].now, w.t, 'lit for now');
      eq(fb.state().towns.maxAge, 60000, 'its max-age kept');
      eq(JSON.parse(fs.readFileSync(path.join(dir, 'torches-eu.json'), 'utf8')).feeds.join(), '111', 'record kept beside the cache');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('towns: not more often than the map feed nor than its max-age; its own back-off; none on a map failure', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir,
        answers: [{ status: 200, body: body(1) }, { status: 200, body: body(2) }, { status: 200, body: body(3) }, { status: 200, body: body(4) }, { status: 503 },
          { status: 200, body: body(5) }, { status: 200, body: body(6) }, { status: 200, body: body(7) }, { status: 200, body: body(8) }],
        towns: [{ status: 200, body: TOWNS(1), headers: { 'cache-control': 'max-age=7200' } }, { status: 500 }, new Error('offline'), { status: 200, body: TOWNS(2) }] });
      const fb = w.make(); fb.start(); fb.request('eu'); await w.advance(0);
      for (let k = 0; k < 30; k++) { fb.request('eu'); await w.advance(2 * 60 * 1000); }   // an hour of requests
      eq(w.calls.length, 2, 'map: hourly'); eq(w.townCalls.length, 1, 'towns: max-age 2 h, not at the 1 h check');
      await w.advance(FB.HOUR); eq(w.calls.length, 3, 'map at 2 h'); eq(w.townCalls.length, 2, 'towns at 2 h (500)');
      await w.advance(FB.HOUR); eq(w.calls.length, 4, 'map at 3 h'); eq(w.townCalls.length, 3, 'towns back off 1 h (offline)');
      await w.advance(FB.HOUR); eq(w.calls.length, 5, 'map at 4 h fails (503)'); eq(w.townCalls.length, 3, 'no towns on a map failure');
      eq(w.jobs[w.jobs.length - 1].towns, TOWNS(1), 'meanwhile the cached towns');
      await w.advance(FB.HOUR); eq(w.calls.length, 6, 'map at 5 h'); eq(w.townCalls.length, 4, 'towns again 2 h after the second failure');
      eq(w.jobs[w.jobs.length - 1].towns, TOWNS(2), 'the new towns in the bake');
      eq(fb.state().towns.failures, 0, 'reset');
      for (const c of w.townCalls) assert(w.calls.some(m => m.at === c.at), 'every towns fetch rides a map check');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('towns: a 204 bakes again from the cached feed when the towns changed; offline with no towns copy: none', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(1) }, { status: 204 }], towns: [new Error('offline'), { status: 200, body: TOWNS(9) }] });
      const fb = w.make(); fb.start(); fb.request('eu'); await w.advance(0);
      eq(w.jobs[0].towns, null, 'no towns copy: the bake gets none'); assert(!fs.existsSync(path.join(dir, 'towns.json')), 'nothing cached');
      eq(fb.request('eu').bytes.toString(), 'FTB1-1', 'buildings served without towns');
      await w.advance(FB.HOUR);
      eq(w.calls.length, 2, '204 at 1 h'); eq(w.townCalls.length, 2, 'towns tried again (its back-off is 1 h)');
      eq(w.baked, 2, 'baked again'); eq(w.jobs[1].recordedAt, 1, 'from the cached feed'); eq(w.jobs[1].towns, TOWNS(9), 'with the new towns');
      eq(fb.state().realms.eu.townsKey, FB.townsKeyOf(JSON.parse(TOWNS(9)), 'eu'), 'what it was baked with');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('torches: the record survives restarts and goes to every bake, also a re-bake from the cached feed', async () => {
    const dir = tmpDir();
    try {
      const w = world({ dir, answers: [{ status: 200, body: body(1) }, { status: 200, body: body(2) }] });
      let fb = w.make(); fb.start(); fb.request('eu'); await w.advance(0); fb.stop();
      // Restart two hours later: the start check fetches feed 2 and bakes it with the record kept from feed 1.
      w.t += 2 * FB.HOUR; w.timers.length = 0;
      fb = w.make(); fb.start(); await w.advance(20000);
      eq(w.calls.length, 2, 'start check'); eq(JSON.parse(w.jobs[1].record).feeds.join(), '1', 'record from before the restart');
      eq(JSON.parse(fs.readFileSync(path.join(dir, 'torches-eu.json'), 'utf8')).feeds.join(), '1,2', 'both feeds folded in');
      fb.stop();
      // A new bake version: baked again from the cached feed with the record, no download.
      const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); st.realms.eu.bakeVersion = 2;
      fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(st)); w.timers.length = 0;
      fb = w.make(); fb.start(); fb.request('eu'); await w.advance(0);
      eq(w.calls.length, 2, 'no download'); eq(JSON.parse(w.jobs[2].record).feeds.join(), '1,2', 'record given'); eq(w.jobs[2].now, w.t, 'lit for now');
      fb.stop();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('towns: the helpers', () => {
    eq(FB.townsDue(null, 5), true, 'never fetched');
    eq(FB.townsDue({ okAt: 10, maxAge: 60000 }, 10 + 59999), false, 'within max-age'); eq(FB.townsDue({ okAt: 10, maxAge: 60000 }, 10 + 60000), true, 'after');
    eq(FB.townsDue({ okAt: 10, attemptAt: 100, failures: 2 }, 100 + 2 * FB.HOUR - 1), false, 'backing off'); eq(FB.townsDue({ okAt: 10, attemptAt: 100, failures: 2 }, 100 + 2 * FB.HOUR), true, 'after the back-off');
    eq(FB.maxAgeOf({ headers: { get: () => 'public, max-age=60' } }), 60000, 'max-age'); eq(FB.maxAgeOf({ headers: { get: () => null } }), 0, 'none');
    eq(FB.townsKeyOf(JSON.parse(TOWNS(1)), 'eu') === FB.townsKeyOf(JSON.parse(TOWNS(2)), 'eu'), false, 'key changes with the realm\'s towns');
    eq(FB.townsKeyOf(JSON.parse(TOWNS(1)), 'ap'), '', 'no rows: no key');
  });
  await test('schedule: the wait helpers', () => {
    eq(FB.waitAfter(0), FB.HOUR, '0'); eq(FB.waitAfter(1), FB.HOUR, '1'); eq(FB.waitAfter(2), 2 * FB.HOUR, '2'); eq(FB.waitAfter(4), 8 * FB.HOUR, '4'); eq(FB.waitAfter(9), 8 * FB.HOUR, 'cap');
    eq(FB.dueAt(null), 0, 'never checked');
    eq(FB.dueAt({ attemptAt: 10, okAt: 10, failures: 0 }), 10 + FB.HOUR, 'ok');
    eq(FB.dueAt({ attemptAt: 10, okAt: 0, failures: 3 }), 10 + 4 * FB.HOUR, 'failing');
  });
  return results;
}

module.exports = { run };
if (require.main === module) {
  run().then(r => {
    console.log(`far buildings tests: ${r.passed} passed, ${r.failed} failed`);
    process.exit(r.failed ? 1 : 0);
  });
}
