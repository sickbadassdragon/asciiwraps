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
// An FTT2 tile: heights from h(i, j) (game units), one biome and foliage density everywhere.
function tile({ h = () => 1000, bio = 0, fol = 0, deflate = true } = {}) {
  const b = Buffer.alloc(24 + 7 * N * N);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { lo = Math.min(lo, h(i, j)); hi = Math.max(hi, h(i, j)); }
  if (hi === lo) hi = lo + 1;
  b.write('FTT2', 0, 'latin1'); b.writeUInt16LE(N, 4); b.writeUInt16LE(2, 6); b.writeFloatLE(lo, 16); b.writeFloatLE(hi, 20);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) b.writeUInt16LE(Math.round((h(i, j) - lo) / (hi - lo) * 65535), 24 + 2 * (j * N + i));
  b.fill(bio, 24 + 5 * N * N, 24 + 6 * N * N); b.fill(fol, 24 + 6 * N * N, 24 + 7 * N * N);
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

// A fake world for the schedule: a clock, timers that run when the clock passes them, a fetch that answers from a list.
function world({ answers = [], runs = true, dir } = {}) {
  const w = { t: 1_800_000_000_000, timers: [], calls: [], logs: [], runs };
  w.now = () => w.t;
  w.setTimer = (fn, ms) => { const tm = { at: w.t + Math.max(0, ms), fn, live: true }; w.timers.push(tm); return tm; };
  w.clearTimer = tm => { if (tm) tm.live = false; };
  w.fetch = async (url, init) => {
    w.calls.push({ url, init });
    const a = answers.shift();
    if (!a) throw new Error('offline');
    if (a instanceof Error) throw a;
    return { status: a.status, headers: { get: () => null }, arrayBuffer: async () => Buffer.from(a.body || '') };
  };
  w.baked = 0;
  w.bake = async job => {
    w.baked++;
    const text = job.body ? job.body.toString('utf8') : zlib.brotliDecompressSync(job.raw).toString('utf8');
    const f = JSON.parse(text);
    if (!f.ok) throw new Error('does not bake');
    return { bytes: Buffer.from('FTB1-' + f.recordedAt), raw: job.body ? zlib.brotliCompressSync(job.body) : null, recordedAt: f.recordedAt, realm: f.realm, stats: { runs: 1 } };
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
    eq(r.stats.rawBytes, 32 + 16 + 11, 'header, one region, one run');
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
      eq(w.baked, 1, 'no bake for 204');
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
