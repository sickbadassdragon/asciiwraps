'use strict';
/* far-terrain buildings: the bake (far-terrain 1.5.0; see
   builtin-mods/far-terrain/BUILDINGS.md). Plain Node, no Electron: the app
   runs it in a worker thread (far-buildings.js), the tests call it directly.

   In: the wiki's map feed of one realm (https://wiki.asciilands.io/api/map,
   JSON { realm, recordedAt, zones: [[id, name, biome, q, r, count, at]],
   types: [names], s: [zoneIdx, typeIdx, x, y, z, yawDeg] * pieces }: x, y
   region-local metres (the tiles' frame), z metres above the base's own
   floor, yaw compass degrees) and the far-terrain tiles (FTT2, TILES.md).
   Out: FTB1, one file a realm (deflated, layout in BUILDINGS.md): per region
   runs of 4 m columns, each with its bottom and top in game z units, its
   colour class and a roof wedge where the top piece is a roof.

   Steps, per region with a tile:
   1. Bases: pieces whose 6 m buckets touch (8-neighbourhood) are one base.
   2. Floor of a base: the highest ground (tile heights, bilinear) under its
      pieces at z < 0.6 m (foundations stand on the ground), and never below
      the sea surface (27.5 m: piers). The feed has no absolute heights.
      Taken near each piece (its own 6 m bucket and the ones around it), not
      once a base: bases that touch are one base here, and one floor for a
      town on a hillside put all of it at its highest point (columns of
      hundreds of metres down the slope).
   3. Columns: every structural piece (walls, floors, roofs, foundations,
      stairs, posts, doors, gables, town halls, market stalls; no small
      stations, plots, fences or boats) covers the 4 m cells its footprint
      (turned by its yaw, sizes as the wiki's PIECE / STN tables) overlaps by
      more than 0.5 m. A cell keeps its highest top; its colour class comes
      from its highest body piece (wood or stone) and its top piece (a roof
      piece: roof colour, and a wedge rising the way the roof rises).
      Bottom: the lowest ground under the cell, less 1 m.
   4. Hidden: a cell whose top is under the far canopy surface there (ground
      plus 0.45 of the biome's canopy height times the foliage density, the
      lowest the far mesh ever puts it, at all four 16 m points around it)
      is flagged; past the first ring the page leaves those out.
   5. Runs: cells of one row with the same flags and tops within 0.5 m
      merge along x (not where the roof rises along x), then runs of the
      same columns, flags and tops in consecutive rows merge along y (not
      where the roof rises along y). */
const zlib = require('zlib');

const BAKE_VERSION = 1;
const N = 129, SP = 16, HALF = 1024, CELL = 4, CELLS = 512, Z = 16;
const SEA = 440;           // game units: the sea surface (27.5 m)
const ROOF_RISE = 2;       // m: a roof wedge's rise over one 4 m cell (a 6 m roof piece rises 3 m)
// Metres: [along, thickness, height] (the wiki's PIECE); stations [w, d, height in 1/16 m] (STN).
const PIECE = { foundation: [6, 6, 0.5], floor: [6, 6, 0.25], flat_roof: [6, 6, 0.3], roof: [6, 6, 3], roof_inner: [6, 6, 3], roof_outer: [6, 6, 3],
  stairs: [6, 6, 6], wall: [6, 0.3, 6], window_wall: [6, 0.3, 6], doorway: [6, 0.3, 6], gable: [6, 0.3, 3], door: [1.4, 0.28, 5.6], post: [0.4, 0.4, 6] };
const STATIONS = { townhall: [5, 5, 160], market_stall: [3.4, 2.35, 100] };
// Flag bits of a run (and of a GPU instance).
const F = { BODY_STONE: 1, TOP_ROOF: 2, TOP_STONE: 4, WEDGE: 8, DIR_SHIFT: 4, HIDDEN: 64 };

// A type name: its size (m) and role, or null when it makes no column.
function typeInfo(name) {
  const t = String(name);
  const m = /^(wood|stone)_(.+)$/.exec(t);
  if (m && PIECE[m[2]]) {
    const p = m[2], stone = m[1] === 'stone';
    const roof = p === 'roof' || p === 'roof_inner' || p === 'roof_outer' || p === 'flat_roof';
    return { dim: PIECE[p], stone, roof, wedge: roof && p !== 'flat_roof', top: p === 'floor' || p === 'foundation' };
  }
  if (STATIONS[t]) { const s = STATIONS[t]; return { dim: [s[0], s[1], s[2] / 16], stone: false, roof: t === 'townhall', wedge: false, top: false, station: t }; }
  return null;
}

// A far-terrain tile (FTT1 / FTT2, deflated or raw) -> heights (game units), biome, foliage.
function readTile(bytes) {
  let b = Buffer.from(bytes.buffer ? bytes.buffer : bytes, bytes.byteOffset || 0, bytes.byteLength);
  const magic = () => b.toString('latin1', 0, 3);
  if (magic() !== 'FTT') b = zlib.inflateSync(b);
  if (magic() !== 'FTT' || b.readUInt16LE(4) !== N) throw new Error('not a far-terrain tile');
  const hMin = b.readFloatLE(16), hMax = b.readFloatLE(20), h = new Float32Array(N * N);
  for (let k = 0; k < N * N; k++) h[k] = hMin + b.readUInt16LE(24 + 2 * k) / 65535 * (hMax - hMin);
  const v2 = b[3] === 0x32 && b.length >= 24 + 7 * N * N;
  return { h, bio: v2 ? b.subarray(24 + 5 * N * N, 24 + 6 * N * N) : null, fol: v2 ? b.subarray(24 + 6 * N * N, 24 + 7 * N * N) : null };
}
// Ground (game units) at region-local (x, y), bilinear on the 16 m points.
function ground(t, x, y) {
  const fx = Math.max(0, Math.min(N - 1.0001, (x + HALF) / SP)), fy = Math.max(0, Math.min(N - 1.0001, (y + HALF) / SP));
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, h = t.h;
  return (h[j * N + i] * (1 - u) + h[j * N + i + 1] * u) * (1 - v) + (h[(j + 1) * N + i] * (1 - u) + h[(j + 1) * N + i + 1] * u) * v;
}

const regionKey = (q, r) => q + ',' + r;

// feed: the parsed JSON; tiles: { index (index.json, parsed), tile(id) -> bytes or null }.
// Returns { bytes (FTB1, deflated), stats }.
function bake(feed, tiles) {
  const t0 = Date.now();
  if (!feed || !Array.isArray(feed.zones) || !Array.isArray(feed.types) || !Array.isArray(feed.s) || feed.s.length % 6) throw new Error('not a map feed');
  const s = feed.s, NP = s.length / 6;
  const info = feed.types.map(typeInfo);
  const biomes = (tiles.index && tiles.index.vegetation && Array.isArray(tiles.index.vegetation.biomes) ? tiles.index.vegetation.biomes : []).map(b => (+b.canopyM || 0) * Z);
  const regions = tiles.index && tiles.index.regions || {};
  const per = new Map();
  for (let i = 0; i < NP; i++) {
    const z = s[i * 6];
    if (!Number.isInteger(z) || !feed.zones[z]) continue;
    let l = per.get(z);
    if (!l) per.set(z, l = []);
    l.push(i);
  }
  const st = { pieces: NP, used: 0, untiled: 0, bases: 0, cells: 0, runs: 0, hidden: 0, regions: 0, tallestM: 0, tallestRegion: '' };
  const out = [];   // { q, r, runs: [...], bases, tallest }
  for (const zi of [...per.keys()].sort((a, b) => a - b)) {
    const list = per.get(zi), zone = feed.zones[zi], id = String(zone[0]), e = regions[id];
    const bytes = e && !e.sea ? tiles.tile(id) : null;
    if (!bytes) { st.untiled += list.length; continue; }
    let t;
    try { t = readTile(bytes); } catch { st.untiled += list.length; continue; }
    const q = Number.isFinite(+e.q) ? +e.q : +zone[3], r = Number.isFinite(+e.r) ? +e.r : +zone[4];
    // 1. Bases.
    const par = list.map((_, k) => k), bucket = new Map();
    const find = k => { while (par[k] !== k) k = par[k] = par[par[k]]; return k; };
    const bkey = (bx, by) => bx * 65536 + by;
    list.forEach((i, k) => { const kk = bkey(Math.floor(s[i * 6 + 2] / 6) + 32768, Math.floor(s[i * 6 + 3] / 6) + 32768); let b = bucket.get(kk); if (!b) bucket.set(kk, b = []); b.push(k); });
    for (const [kk, ks] of bucket) {
      const bx = Math.floor(kk / 65536), by = kk % 65536;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const o = bucket.get(bkey(bx + dx, by + dy));
        if (o) for (const k of o) { const a = find(ks[0]), b = find(k); if (a !== b) par[a] = b; }
      }
    }
    const bases = new Map();
    list.forEach((i, k) => { const root = find(k); let b = bases.get(root); if (!b) bases.set(root, b = []); b.push(i); });
    // 2, 3. Floors and columns.
    const cells = new Map();   // cell index j * 512 + i -> cell
    let tallest = 0;
    for (const b of bases.values()) {
      // The floor under each 6 m bucket: the highest ground under the base's floor pieces (z < 0.6 m) in it.
      const floorIn = new Map();
      let fl = -Infinity;
      for (const i of b) {
        if (!(s[i * 6 + 4] < 0.6)) continue;
        const g = ground(t, s[i * 6 + 2], s[i * 6 + 3]), kk = bkey(Math.floor(s[i * 6 + 2] / 6) + 32768, Math.floor(s[i * 6 + 3] / 6) + 32768);
        fl = Math.max(fl, g);
        floorIn.set(kk, Math.max(floorIn.get(kk) ?? -Infinity, g));
      }
      if (fl === -Infinity) fl = ground(t, s[b[0] * 6 + 2], s[b[0] * 6 + 3]);
      // A piece's floor: the highest of those within a bucket of it (two, if none is that near), else the base's.
      // One floor for a whole base would lift a town on a hillside (bases touching each other are one here) to its
      // highest point.
      const floorAt = (x, y) => {
        const bx = Math.floor(x / 6) + 32768, by = Math.floor(y / 6) + 32768;
        for (const R of [1, 2]) {
          let m = -Infinity;
          for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) { const v = floorIn.get(bkey(bx + dx, by + dy)); if (v !== undefined && v > m) m = v; }
          if (m > -Infinity) return Math.max(SEA, m);
        }
        return Math.max(SEA, fl);
      };
      let top = 0;
      for (const i of b) {
        const I = info[s[i * 6 + 1]];
        if (!I) continue;
        const x = s[i * 6 + 2], y = s[i * 6 + 3], zz = s[i * 6 + 4], yaw = s[i * 6 + 5] * Math.PI / 180;
        if (![x, y, zz, yaw].every(Number.isFinite) || Math.abs(x) > HALF || Math.abs(y) > HALF || zz < -50 || zz > 500) continue;
        st.used++;
        top = Math.max(top, zz + I.dim[2]);
        const absTop = floorAt(x, y) + (zz + I.dim[2]) * Z;
        // Footprint: along (cos, -sin), across (sin, cos) of the yaw; its box, less 0.5 m a side.
        const ca = Math.abs(Math.cos(yaw)), sa = Math.abs(Math.sin(yaw)), hx = (I.dim[0] * ca + I.dim[1] * sa) / 2, hy = (I.dim[0] * sa + I.dim[1] * ca) / 2;
        const cellOf = v => Math.floor((v + HALF) / CELL);
        let i0 = cellOf(x - hx + 0.5), i1 = cellOf(x + hx - 0.5), j0 = cellOf(y - hy + 0.5), j1 = cellOf(y + hy - 0.5);
        if (i0 > i1) i0 = i1 = cellOf(x);
        if (j0 > j1) j0 = j1 = cellOf(y);
        // The way a roof rises (yaw 0: north): 0 +x, 1 +y, 2 -x, 3 -y.
        const rx = Math.sin(yaw), ry = Math.cos(yaw), dir = Math.abs(rx) > Math.abs(ry) ? (rx > 0 ? 0 : 2) : (ry > 0 ? 1 : 3);
        for (let cj = Math.max(0, j0); cj <= Math.min(CELLS - 1, j1); cj++) for (let ci = Math.max(0, i0); ci <= Math.min(CELLS - 1, i1); ci++) {
          const k = cj * CELLS + ci;
          let c = cells.get(k);
          if (!c) cells.set(k, c = { i: ci, j: cj, top: -Infinity, body: -Infinity, bodyStone: false, roof: false, topStone: false, wedge: false, dir: 0 });
          if (absTop > c.top) { c.top = absTop; c.roof = I.roof; c.topStone = I.stone; c.wedge = I.wedge; c.dir = dir; }
          if (!I.roof && absTop > c.body) { c.body = absTop; c.bodyStone = I.stone; }
        }
      }
      tallest = Math.max(tallest, top);
    }
    // Bottoms, flags, hidden.
    const sea = (tiles.index && tiles.index.vegetation && +tiles.index.vegetation.seaLevel) || SEA;
    const canopyMin = (ci, cj) => {
      const x = -HALF + CELL * (ci + 0.5), y = -HALF + CELL * (cj + 0.5);
      const pi = Math.min(N - 2, Math.floor((x + HALF) / SP)), pj = Math.min(N - 2, Math.floor((y + HALF) / SP));
      let m = Infinity;
      for (const [a, b] of [[pi, pj], [pi + 1, pj], [pi, pj + 1], [pi + 1, pj + 1]]) {
        const k = b * N + a, raw = t.h[k];
        if (raw < sea) { m = Math.min(m, sea); continue; }
        const ch = t.fol && t.bio ? (biomes[t.bio[k]] || 0) * t.fol[k] / 255 : 0;
        m = Math.min(m, raw + 0.45 * ch);
      }
      return m;
    };
    const list2 = [];
    for (const c of cells.values()) {
      const x = -HALF + CELL * c.i, y = -HALF + CELL * c.j;
      let g = Infinity;
      for (const [dx, dy] of [[0, 0], [CELL, 0], [0, CELL], [CELL, CELL]]) g = Math.min(g, ground(t, x + dx, y + dy));
      const bottom = Math.max(0, Math.floor(g - Z));
      const top = Math.max(bottom + 1, Math.min(65535, Math.round(c.top)));
      let flags = (c.body > -Infinity ? c.bodyStone : c.topStone) ? F.BODY_STONE : 0;
      if (c.roof) flags |= F.TOP_ROOF;
      if (c.topStone) flags |= F.TOP_STONE;
      if (c.wedge) flags |= F.WEDGE | (c.dir << F.DIR_SHIFT);
      if (top < canopyMin(c.i, c.j) - Z) flags |= F.HIDDEN;
      list2.push({ i: c.i, j: c.j, len: 1, rows: 1, flags, bottom: Math.min(65535, bottom), top });
    }
    st.cells += list2.length;
    // 5. Runs: along x, then along y.
    list2.sort((a, b) => a.j - b.j || a.i - b.i);
    const alongX = f => !(f & F.WEDGE) || ((f >> F.DIR_SHIFT) & 1) === 1;   // the roof rises along y (or no roof)
    const alongY = f => !(f & F.WEDGE) || ((f >> F.DIR_SHIFT) & 1) === 0;
    const rowRuns = [];
    for (const c of list2) {
      const p = rowRuns[rowRuns.length - 1];
      if (p && p.j === c.j && p.i + p.len === c.i && p.flags === c.flags && alongX(c.flags) && Math.abs(p.top - c.top) <= 8 && p.len < 255) {
        p.len++; p.top = Math.max(p.top, c.top); p.bottom = Math.min(p.bottom, c.bottom);
      } else rowRuns.push({ ...c });
    }
    // Vertical: a run continues one in the row below with the same i, len, flags and top (within 0.5 m).
    const open = new Map();   // i,len,flags -> run whose last row is j
    const runs = [];
    for (const c of rowRuns) {
      const k = c.i + ',' + c.len + ',' + c.flags, p = open.get(k);
      if (p && p.j + p.rows === c.j && alongY(c.flags) && Math.abs(p.top - c.top) <= 8 && p.rows < 255) {
        p.rows++; p.top = Math.max(p.top, c.top); p.bottom = Math.min(p.bottom, c.bottom);
      } else { runs.push(c); open.set(k, c); }
    }
    runs.sort((a, b) => a.j - b.j || a.i - b.i);
    st.runs += runs.length; st.hidden += runs.filter(x => x.flags & F.HIDDEN).length;
    st.bases += bases.size; st.regions++;
    if (tallest > st.tallestM) { st.tallestM = tallest; st.tallestRegion = id; }
    out.push({ q, r, runs, bases: bases.size, tallest });
  }
  const bytes = encode(out, feed.realm, +feed.recordedAt || 0);
  st.rawBytes = bytes.length;
  const packed = zlib.deflateSync(bytes, { level: 9 });
  st.bytes = packed.length; st.ms = Date.now() - t0;
  return { bytes: packed, stats: st };
}

// FTB1 (before deflating), little-endian:
//   0 'FTB1'; 4 u16 bake version; 6 u16 0; 8 f64 recordedAt (ms); 16 u32 regions R; 20 u32 runs T;
//   24 char[4] realm (ASCII, 0-padded); 28 u32 0;
//   32 R x 16: i16 q, i16 r, u32 first run, u32 run count, u16 bases, u8 tallest base (m, above its floor), u8 0;
//   then columns of T: u16 i, u16 j (4 m cell: x = -1024 + 4 i, y = -1024 + 4 j, region-local),
//   u16 bottom, u16 top (game z units, 1/16 m), u8 len (cells along x), u8 rows (cells along y), u8 flags.
function encode(regions, realm, recordedAt) {
  const R = regions.length, T = regions.reduce((a, g) => a + g.runs.length, 0);
  const head = 32 + 16 * R, b = Buffer.alloc(head + T * 11);
  b.write('FTB1', 0, 'latin1'); b.writeUInt16LE(BAKE_VERSION, 4); b.writeDoubleLE(recordedAt, 8);
  b.writeUInt32LE(R, 16); b.writeUInt32LE(T, 20); b.write(String(realm || '').slice(0, 4), 24, 'latin1');
  let first = 0;
  regions.forEach((g, k) => {
    const o = 32 + 16 * k;
    b.writeInt16LE(g.q, o); b.writeInt16LE(g.r, o + 2); b.writeUInt32LE(first, o + 4); b.writeUInt32LE(g.runs.length, o + 8);
    b.writeUInt16LE(Math.min(65535, g.bases), o + 12); b[o + 14] = Math.min(255, Math.round(g.tallest));
    first += g.runs.length;
  });
  const col = [['i', 2], ['j', 2], ['bottom', 2], ['top', 2], ['len', 1], ['rows', 1], ['flags', 1]];
  let o = head;
  for (const [name, size] of col) {
    for (const g of regions) for (const r of g.runs) { if (size === 2) b.writeUInt16LE(r[name], o); else b[o] = r[name]; o += size; }
  }
  return b;
}
// FTB1 bytes (deflated or not) -> { version, recordedAt, realm, regions: Map 'q,r' -> { first, count, bases, tallest }, i, j, bottom, top, len, rows, flags }.
function decode(bytes) {
  let b = Buffer.from(bytes.buffer ? bytes.buffer : bytes, bytes.byteOffset || 0, bytes.byteLength);
  if (b.toString('latin1', 0, 4) !== 'FTB1') b = zlib.inflateSync(b);
  if (b.toString('latin1', 0, 4) !== 'FTB1') throw new Error('not FTB1');
  const R = b.readUInt32LE(16), T = b.readUInt32LE(20), regions = new Map();
  for (let k = 0; k < R; k++) {
    const o = 32 + 16 * k;
    regions.set(regionKey(b.readInt16LE(o), b.readInt16LE(o + 2)), { first: b.readUInt32LE(o + 4), count: b.readUInt32LE(o + 8), bases: b.readUInt16LE(o + 12), tallest: b[o + 14] });
  }
  let o = 32 + 16 * R;
  const u16 = () => { const a = new Uint16Array(T); for (let k = 0; k < T; k++) a[k] = b.readUInt16LE(o + 2 * k); o += 2 * T; return a; };
  const u8 = () => { const a = new Uint8Array(b.subarray(o, o + T)); o += T; return a; };
  const i = u16(), j = u16(), bottom = u16(), top = u16(), len = u8(), rows = u8(), flags = u8();
  return { version: b.readUInt16LE(4), recordedAt: b.readDoubleLE(8), realm: b.toString('latin1', 24, 28).replace(/\0+$/, ''), runs: T, regions, i, j, bottom, top, len, rows, flags };
}

// Worker-thread entry (far-buildings.js starts this file's source with eval): one job per message.
//   in:  { id, body (ArrayBuffer: the feed's JSON) or raw (ArrayBuffer: the cached feed, brotli), index (ArrayBuffer:
//          tiles/index.json), tiles: { name: ArrayBuffer } }
//   out: { id, ok, bytes (ArrayBuffer), stats, recordedAt, realm, raw (ArrayBuffer: the feed, brotli; only for a body) }
//        or { id, ok: false, error }
function workerMain() {
  const { parentPort } = require('worker_threads');
  parentPort.on('message', m => {
    try {
      const text = m.body ? Buffer.from(m.body) : zlib.brotliDecompressSync(Buffer.from(m.raw));
      const feed = JSON.parse(text.toString('utf8'));
      const index = JSON.parse(Buffer.from(m.index).toString('utf8'));
      const res = bake(feed, { index, tile: id => (m.tiles[id + '.bin'] ? Buffer.from(m.tiles[id + '.bin']) : null) });
      const ab = res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.length), list = [ab];
      let rb = null;
      if (m.body) {
        const raw = zlib.brotliCompressSync(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
        rb = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length); list.push(rb);
      }
      parentPort.postMessage({ id: m.id, ok: true, bytes: ab, raw: rb, stats: res.stats, recordedAt: +feed.recordedAt || 0, realm: String(feed.realm || '') }, list);
    } catch (err) {
      parentPort.postMessage({ id: m.id, ok: false, error: String(err && err.message || err) });
    }
  });
}

module.exports = { BAKE_VERSION, F, typeInfo, readTile, ground, bake, encode, decode, regionKey, workerMain };
