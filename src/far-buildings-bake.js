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
      where the roof rises along y).
   6. Lights (bake version 2; far-terrain 1.6.0): the light sources that
      are always lit, as a short list per region: position, floor and height
      above it, a colour class and an intensity class (from the game's own
      light radius and power for that source). Checked in the game's client
      (BUILDINGS.md, Lights): no placed piece is always lit. Torch posts and
      wall torches burn only while lit_until_ms is ahead of the server clock
      (they burn out and can be put out; the feed has no such field), and
      campfires, forges, smelters, stoves, alchemy benches and stills glow
      only while the server lists them as working (active_stations).
      LIGHT_TYPES is therefore empty; a type added there makes a light at
      each such piece, on the same floor estimate as its columns. Lava is
      always lit: scene-effects.js lights every lava effect of a region's
      map (.assets.json "effects") whatever the clock or the player, with no
      fuel or state. Its points come from the shipped tiles: each 16 m point
      whose colour is the lava material's (153, 36, 0), a light 8 game units
      over the ground there (the game's own lava light height).
   7. Torches (bake version 3; far-terrain 1.7.0): the torches likely lit
      now, predicted (litTorches below; the formula, its fit and evidence:
      FORMULA.md of the torch-lighting research, reference lit-torches.js,
      summary in BUILDINGS.md, Torches). A torch burns 72 h from being placed
      or relit. The app keeps a first-seen record of the torches of every
      feed (trackTorches); young ones count as lit, old ones by the town
      halls' wire model (towns feed), and dither mode shows a stable share
      of the 15 m torch groups. Each shown torch is a light on its floor
      (step 2) with a brightness and a facing (wall torches on a wall face;
      others are seen from all sides). Roofed posts (indoors) are left out. */
const zlib = require('zlib');

const BAKE_VERSION = 3;
const N = 129, SP = 16, HALF = 1024, CELL = 4, CELLS = 512, Z = 16;
const SEA = 440;           // game units: the sea surface (27.5 m)
const ROOF_RISE = 2;       // m: a roof wedge's rise over one 4 m cell (a 6 m roof piece rises 3 m)
// Metres: [along, thickness, height] (the wiki's PIECE); stations [w, d, height in 1/16 m] (STN).
const PIECE = { foundation: [6, 6, 0.5], floor: [6, 6, 0.25], flat_roof: [6, 6, 0.3], roof: [6, 6, 3], roof_inner: [6, 6, 3], roof_outer: [6, 6, 3],
  stairs: [6, 6, 6], wall: [6, 0.3, 6], window_wall: [6, 0.3, 6], doorway: [6, 0.3, 6], gable: [6, 0.3, 3], door: [1.4, 0.28, 5.6], post: [0.4, 0.4, 6] };
const STATIONS = { townhall: [5, 5, 160], market_stall: [3.4, 2.35, 100] };
// Flag bits of a run (and of a GPU instance).
const F = { BODY_STONE: 1, TOP_ROOF: 2, TOP_STONE: 4, WEDGE: 8, DIR_SHIFT: 4, HIDDEN: 64 };
// Lights. Colour classes (the page's colour for each is the game's own): 0 flame (a lit torch's flame mesh, 255 194 57),
// 1 lava (the game's glow over lava at night, #ff9933). Intensity class: the game's light radius x power / 8, rounded
// (lava 24 x 1: 3; a torch 22 x 0.8 and a working fire 18 x 1 would be 2).
const LIGHT = { FLAME: 0, LAVA: 1 };
const intensityOf = (radius, power) => Math.max(1, Math.min(15, Math.round(radius * power / 8)));
// Placed pieces that are always lit: none (see step 6). type name -> { up (m above the piece's own height), colour, radius, power }.
const LIGHT_TYPES = {};
// The lava material's colour in the tiles (scripts/bake-far-vegetation.js PALETTE: material 48) and the game's lava light
// (scene-effects.js collectFires: z + 8, radius 24, power 1).
const LAVA_RGB = [153, 36, 0], LAVA = { up: 8, colour: LIGHT.LAVA, radius: 24, power: 1 };

// ---- Torches (step 7). The values are FORMULA.md's (fitted on 789 torches read in the game, Dec 11 2026).
const HOUR = 3600 * 1000, BURN_MS = 72 * HOUR;   // a torch burns 72 h from being placed or relit
const TORCH = {
  cell: 16, stepsBase: 4, stepsPerResident: 2, stepsMax: 90, decay: 0.9,   // the wire model: 16 m cells, 4 + 2 a resident steps, 0.9 kept a step
  pNoWire: 0.03, pWire: 0.15, pFull: 0.80, iLow: 2.5, iHigh: 4.0, postWeight: 0.35,   // current I -> chance an old torch was relit
  pYoungLit: 0.98, youngPrior: { post: 0.12, sconce: 0.33, top: 0.33 },   // young torches; the share under 72 h old where the age is unknown
  groupLink: 15, brightnessFloor: 0.35,   // torches within 15 m burn together; brightness = 0.35 + 0.65 p
  sconceOut: 0.85, sconceTol: 0.2, wallHalf: 3.0,   // a wall torch on a face hangs 0.85 m off the wall's centre line
};
// Flame height above the piece's own z (m; the game's own numbers): a standard post, a torch on a wall face, one on a top.
const TORCH_UP = { post: 1.56, sconce: 0.63, top: 0.81 };
// A torch light's kind: flame colour, intensity class 3 (as lava): the strength is its own brightness x facing (the
// v2 preview's look, which the user chose), not the game's radius x power class (2).
const TORCH_KIND = LIGHT.FLAME | 3 << 4;
const FACING_ALL = 255;   // the facing byte of a light seen from all sides (lava, posts, top torches)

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
  return { h, rgb: b.subarray(24 + 2 * N * N, 24 + 5 * N * N), bio: v2 ? b.subarray(24 + 5 * N * N, 24 + 6 * N * N) : null, fol: v2 ? b.subarray(24 + 6 * N * N, 24 + 7 * N * N) : null };
}
// Ground (game units) at region-local (x, y), bilinear on the 16 m points.
function ground(t, x, y) {
  const fx = Math.max(0, Math.min(N - 1.0001, (x + HALF) / SP)), fy = Math.max(0, Math.min(N - 1.0001, (y + HALF) / SP));
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, h = t.h;
  return (h[j * N + i] * (1 - u) + h[j * N + i + 1] * u) * (1 - v) + (h[(j + 1) * N + i] * (1 - u) + h[(j + 1) * N + i + 1] * u) * v;
}

const regionKey = (q, r) => q + ',' + r;

// ---------------------------------------------------------------- torches (step 7; FORMULA.md)
// World metres of a region's centre (the wire model runs across regions).
const zoneOrigin = (q, r) => [1472 * (q + r / 2), -1472 * Math.sqrt(3) / 2 * r];
const cellKey = (a, b) => (a + 32768) * 65536 + (b + 32768);
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// A stable 0..1 from two integers (the dither's choice of groups).
function hash01(a, b, seed) {
  let h = (Math.imul(a | 0, 0x9E3779B1) ^ Math.imul(b | 0, 0x85EBCA6B) ^ Math.imul(seed | 0, 0xC2B2AE35)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D) >>> 0; h ^= h >>> 12; h = Math.imul(h, 0x297A2D39) >>> 0; h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
// The key a torch keeps from feed to feed: zone, wall torch or post, x, y, z, yaw.
const torchKey = (zoneId, wall, x, y, z, yaw) => zoneId + '|' + (wall ? 'w' : 'p') + '|' + x + '|' + y + '|' + z + '|' + yaw;

/* trackTorches(state, feed): folds a feed into the first-seen record (null: none yet) and returns the record:
   { v: 1, realm, since (the first feed folded in), at (the last), seen: { key: [first seen (ms), the feed before (ms); 0: in
   the first feed, age unknown] } }. The same or an older feed changes nothing; a torch gone from the feed is dropped. A gap
   (the app off for days) needs nothing special: a torch first seen after it keeps the feed before the gap as its
   "before", and youngChance spreads its age over the gap. */
function trackTorches(state, feed) {
  const at = Number(feed.recordedAt) || Date.now();
  if (state && (state.v !== 1 || state.realm !== feed.realm || !state.seen)) state = null;
  if (state && at <= state.at) return state;
  const prev = state ? state.seen : null, seen = {};
  const wt = feed.types.indexOf('wall_torch'), tp = feed.types.indexOf('torch_post'), s = feed.s;
  for (let i = 0; i < s.length; i += 6) {
    if ((s[i + 1] !== wt && s[i + 1] !== tp) || !feed.zones[s[i]]) continue;
    const k = torchKey(feed.zones[s[i]][0], s[i + 1] === wt, s[i + 2], s[i + 3], s[i + 4], s[i + 5]);
    seen[k] = (prev && prev[k]) || [at, state ? state.at : 0];
  }
  return { v: 1, realm: feed.realm, since: state ? state.since : at, at, seen };
}
// The chance a torch is still on its first 72 h (FORMULA.md, pYoung, before the 0.98).
function youngChance(rec, state, now, prior) {
  if (!rec || !state) return prior;   // no record: the prior
  const [first, before] = rec;
  if (!before) return prior * Math.max(0, 1 - (now - state.since) / BURN_MS);   // in the first feed kept: the prior runs out over 72 h
  if (now - first >= BURN_MS) return 0;   // placed in (before, first]: lit until placed + 72 h
  if (now - before <= BURN_MS) return 1;
  return Math.max(0, Math.min(1, (first + BURN_MS - now) / (first - before)));
}
/* litTorches(feed, towns, record, now): the torches shown as lit (dither mode), as a Map piece index -> { kind ('post',
   'sconce': on a wall face, 'top': on a wall, railing or fence top), b (brightness 0..1), yaw (a sconce's; its flame faces
   (-sin yaw, cos yaw)) }, and counts. towns: the wiki's /api/towns ({ f: field names, <realm>: rows }) or null (no hall:
   pNoWire for every old torch). record: from trackTorches (null: ages unknown). The reference is lit-torches.js
   computeLitTorches({ mode: 'dither' }); this gives the same set. */
function litTorches(feed, towns, record, now) {
  const o = TORCH, s = feed.s, n = s.length / 6, C = o.cell, out = new Map();
  const st = { torches: 0, shown: 0, posts: 0, sconces: 0, tops: 0, roofedPosts: 0, young: 0 };
  const wt = feed.types.indexOf('wall_torch'), tp = feed.types.indexOf('torch_post');
  if (wt < 0 && tp < 0) return { lit: out, stats: st };
  const wallish = feed.types.map(t => /^(wood|stone)_(wall|doorway|window_wall)$/.test(t));
  const cover = feed.types.map(t => /^(wood|stone)_(floor|flat_roof|roof|roof_inner|roof_outer)$/.test(t));
  const origin = feed.zones.map(z => zoneOrigin(+z[3], +z[4]));
  const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  // 1. One pass: the 16 m cells with structures (the wires), the torches, walls (4 m buckets), floors and roofs (6 m).
  const occ = new Set(), torches = [], walls = new Map(), covers = new Map();
  for (let i = 0; i < n; i++) {
    const j = i * 6, og = origin[s[j]];
    if (!og) continue;
    const X = og[0] + s[j + 2], Y = og[1] + s[j + 3], t = s[j + 1];
    occ.add(cellKey(Math.floor(X / C), Math.floor(Y / C)));
    if (t === wt || t === tp) torches.push({ i, j, X, Y, wall: t === wt });
    else if (wallish[t]) push(walls, cellKey(Math.floor(X / 4), Math.floor(Y / 4)), j);
    else if (cover[t]) push(covers, cellKey(Math.floor(X / 6), Math.floor(Y / 6)), j);
  }
  st.torches = torches.length;
  // 2. The wires: from each town hall (power sqrt(residents)), breadth first through occupied neighbours (8) for
  // 4 + 2 x residents steps (at most 90), keeping 0.9 a step; a cell keeps the strongest current.
  const current = new Map(), realm = feed.realm;
  if (towns && Array.isArray(towns.f) && Array.isArray(towns[realm])) {
    const F = towns.f, fz = F.indexOf('zone'), fx = F.indexOf('x'), fy = F.indexOf('y'), fr = F.indexOf('residents');
    const zi = new Map(feed.zones.map((z, i) => [z[0], i]));
    for (const rec of towns[realm]) {
      const z = Array.isArray(rec) ? zi.get(rec[fz]) : undefined;
      if (z === undefined || !Number.isFinite(+rec[fx]) || !Number.isFinite(+rec[fy])) continue;
      const res = Math.max(1, Number(rec[fr]) || 1);
      const steps = Math.min(o.stepsMax, Math.round(o.stepsBase + o.stepsPerResident * res));
      const a0 = Math.floor((origin[z][0] + +rec[fx]) / C), b0 = Math.floor((origin[z][1] + +rec[fy]) / C), start = cellKey(a0, b0);
      const seen = new Set([start]);
      let frontier = [[a0, b0]], I = Math.sqrt(res);
      if (!(current.get(start) >= I)) current.set(start, I);
      for (let d = 1; d <= steps && frontier.length; d++) {
        I *= o.decay;
        const next = [];
        for (const [a, b] of frontier) for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
          const k = cellKey(a + da, b + db);
          if ((!da && !db) || seen.has(k) || !occ.has(k)) continue;
          seen.add(k); next.push([a + da, b + db]);
          if (!(current.get(k) >= I)) current.set(k, I);
        }
        frontier = next;
      }
    }
  }
  // 3. Each torch: kind (face or top: a wall, doorway or window wall on the same line with its centre line 0.85 m
  // behind the torch, within 3 m along it; FORMULA.md got all 419 read in the game right), roofed, chances.
  const seenRec = record && record.realm === realm && record.seen ? record.seen : null;
  for (const t of torches) {
    const j = t.j, yaw = s[j + 5];
    t.kind = t.wall ? 'top' : 'post';
    if (t.wall) {
      const a = yaw * Math.PI / 180, fx = -Math.sin(a), fy = Math.cos(a), ax = Math.cos(a), ay = Math.sin(a);
      const ca = Math.floor(t.X / 4), cb = Math.floor(t.Y / 4);
      search: for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
        for (const w of walls.get(cellKey(ca + da, cb + db)) || []) {
          if ((s[w + 5] - yaw) % 180 !== 0) continue;
          const og = origin[s[w]], vx = t.X - (og[0] + s[w + 2]), vy = t.Y - (og[1] + s[w + 3]);
          if (Math.abs(vx * fx + vy * fy - o.sconceOut) <= o.sconceTol && Math.abs(vx * ax + vy * ay) <= o.wallHalf) { t.kind = 'sconce'; break search; }
        }
      }
    }
    // Roofed: a floor or roof piece of the same region 2 m or more above it, its 6 m square over the torch.
    t.roofed = false;
    const ca = Math.floor(t.X / 6), cb = Math.floor(t.Y / 6), z = s[j + 4];
    roof: for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
      for (const w of covers.get(cellKey(ca + da, cb + db)) || []) {
        const og = origin[s[w]];
        if (s[w] === s[j] && s[w + 4] >= z + 2 && Math.abs(og[0] + s[w + 2] - t.X) <= 3 && Math.abs(og[1] + s[w + 3] - t.Y) <= 3) { t.roofed = true; break roof; }
      }
    }
    const I = current.get(cellKey(Math.floor(t.X / C), Math.floor(t.Y / C))) || 0;
    const pRelit = I > 0 ? (t.kind === 'post' ? o.postWeight : 1) * (o.pWire + (o.pFull - o.pWire) * smoothstep(o.iLow, o.iHigh, I)) : o.pNoWire;
    const rec = seenRec ? seenRec[torchKey(feed.zones[s[j]][0], t.wall, s[j + 2], s[j + 3], z, yaw)] || [now, record.at] : null;
    t.young = o.pYoungLit * youngChance(rec, seenRec ? record : null, now, o.youngPrior[t.kind]);
    t.p = 1 - (1 - t.young) * (1 - pRelit);
  }
  // 4. Groups: torches within 15 m of each other (union-find on 15 m buckets) burn together.
  const L = o.groupLink, buckets = new Map(), parent = torches.map((_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  torches.forEach((t, i) => push(buckets, cellKey(Math.floor(t.X / L), Math.floor(t.Y / L)), i));
  torches.forEach((t, i) => {
    const a = Math.floor(t.X / L), b = Math.floor(t.Y / L);
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
      for (const k of buckets.get(cellKey(a + da, b + db)) || []) if (k < i && Math.hypot(torches[k].X - t.X, torches[k].Y - t.Y) <= L) parent[find(i)] = find(k);
    }
  });
  const groups = new Map();
  torches.forEach((t, i) => { const g = find(i); let e = groups.get(g); if (!e) groups.set(g, e = { n: 0, sum: 0, X: t.X, Y: t.Y }); e.n++; e.sum += t.p; t.g = e; });
  // 5. Dither: young torches, and a stable share (the group's mean p) of the groups by a hash of the group's place.
  for (const t of torches) {
    const on = t.young >= 0.5 || hash01(Math.round(t.g.X), Math.round(t.g.Y), 7) < t.g.sum / t.g.n;
    if (!on) continue;
    if (t.kind === 'post' && t.roofed) { st.roofedPosts++; continue; }   // a post under a floor or roof: indoors
    out.set(t.i, { kind: t.kind, b: o.brightnessFloor + (1 - o.brightnessFloor) * Math.min(1, t.p), yaw: s[t.j + 5] });
    st.shown++; st[t.kind + 's']++; if (t.young >= 0.5) st.young++;
  }
  return { lit: out, stats: st };
}
// A light's facing byte: yaw / 2 (0..179) for a torch on a wall face, FACING_ALL for one seen from all sides.
const facingByte = yaw => Math.round((((yaw % 360) + 360) % 360) / 2) % 180;

// feed: the parsed JSON; tiles: { index (index.json, parsed), tile(id) -> bytes or null };
// opts.lightTypes: the placed pieces that are lights (default LIGHT_TYPES; the tests give their own);
// opts.towns, opts.record, opts.now: the torches' towns feed, first-seen record (trackTorches) and time (default the
// feed's recordedAt), see litTorches; opts.torches false: none.
// Returns { bytes (FTB1, deflated), stats }.
function bake(feed, tiles, opts = {}) {
  const lightTypes = opts.lightTypes || LIGHT_TYPES;
  const t0 = Date.now();
  if (!feed || !Array.isArray(feed.zones) || !Array.isArray(feed.types) || !Array.isArray(feed.s) || feed.s.length % 6) throw new Error('not a map feed');
  // 7. The torches shown as lit (piece index -> kind, brightness, yaw), before the regions: the wires cross them.
  const litAt = Number(opts.now) || +feed.recordedAt || Date.now();
  const tl = opts.torches === false ? { lit: new Map(), stats: null } : litTorches(feed, opts.towns || null, opts.record || null, litAt);
  const torchMs = Date.now() - t0;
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
  const st = { pieces: NP, used: 0, untiled: 0, bases: 0, cells: 0, runs: 0, hidden: 0, regions: 0, tallestM: 0, tallestRegion: '',
    lights: 0, lightRegions: 0, pieceLights: 0, lavaLights: 0, torchLights: 0, torches: tl.stats, torchMs, litAt };
  const out = [];   // { q, r, runs: [...], bases, tallest }
  const lit = new Map();   // region id -> { q, r, list: [{ x, y, floor, up, kind }] }
  const lightsOf = (id, q, r) => { let g = lit.get(id); if (!g) lit.set(id, g = { q, r, list: [] }); return g.list; };
  const kindOf = L => L.colour | intensityOf(L.radius, L.power) << 4;
  const read = new Map();   // region id -> tile (or null), each read once
  const tileOf = id => {
    if (read.has(id)) return read.get(id);
    const e = regions[id], bytes = e && !e.sea ? tiles.tile(id) : null;
    let t = null;
    if (bytes) try { t = readTile(bytes); } catch { t = null; }
    read.set(id, t);
    return t;
  };
  for (const zi of [...per.keys()].sort((a, b) => a - b)) {
    const list = per.get(zi), zone = feed.zones[zi], id = String(zone[0]), e = regions[id];
    const t = tileOf(id);
    if (!t) { st.untiled += list.length; continue; }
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
        const torch = tl.lit.get(i);
        if (torch) {
          // A lit torch: on its floor, its flame TORCH_UP over its own z; a sconce keeps its facing.
          const x = s[i * 6 + 2], y = s[i * 6 + 3], zz = s[i * 6 + 4];
          if ([x, y, zz].every(Number.isFinite) && Math.abs(x) < HALF && Math.abs(y) < HALF && zz >= 0 && zz <= 500) {
            lightsOf(id, q, r).push({ x, y, floor: floorAt(x, y), up: Math.round((zz + TORCH_UP[torch.kind]) * Z), kind: TORCH_KIND,
              bright: Math.round(torch.b * 255), face: torch.kind === 'sconce' ? facingByte(torch.yaw) : FACING_ALL });
            st.torchLights++;
          }
        }
        const lt = lightTypes[feed.types[s[i * 6 + 1]]];
        if (lt) {
          // A light: at the piece, on the floor its columns use, at its height above that floor plus the light's own.
          const x = s[i * 6 + 2], y = s[i * 6 + 3], zz = s[i * 6 + 4];
          if ([x, y, zz].every(Number.isFinite) && Math.abs(x) < HALF && Math.abs(y) < HALF && zz >= 0 && zz <= 500) {
            lightsOf(id, q, r).push({ x, y, floor: floorAt(x, y), up: Math.round((zz + lt.up) * Z), kind: kindOf(lt) });
            st.pieceLights++;
          }
        }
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
  // 6. Lava: every tile point of the lava material, in every land region with a tile (the feed plays no part).
  for (const [id, e] of Object.entries(regions)) {
    if (!e || e.sea) continue;
    const t = tileOf(id);
    if (!t || !t.rgb) continue;
    let q = +e.q, r = +e.r;
    if (!Number.isFinite(q) || !Number.isFinite(r)) { const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(id); if (!m) continue; q = (m[1] === 'm' ? -1 : 1) * +m[2]; r = (m[3] === 'm' ? -1 : 1) * +m[4]; }
    for (let k = 0; k < N * N; k++) {
      if (t.rgb[3 * k] !== LAVA_RGB[0] || t.rgb[3 * k + 1] !== LAVA_RGB[1] || t.rgb[3 * k + 2] !== LAVA_RGB[2]) continue;
      const i = k % N, j = (k - i) / N;
      lightsOf(id, q, r).push({ x: -HALF + SP * i, y: -HALF + SP * j, floor: t.h[k], up: LAVA.up, kind: kindOf(LAVA) });
      st.lavaLights++;
    }
  }
  const lights = [...lit.values()].sort((a, b) => a.q - b.q || a.r - b.r);
  for (const g of lights) g.list.sort((a, b) => a.y - b.y || a.x - b.x);
  st.lights = st.pieceLights + st.lavaLights + st.torchLights; st.lightRegions = lights.length;
  const bytes = encode(out, feed.realm, +feed.recordedAt || 0, lights, litAt);
  st.rawBytes = bytes.length;
  const packed = zlib.deflateSync(bytes, { level: 9 });
  st.bytes = packed.length; st.ms = Date.now() - t0;
  return { bytes: packed, stats: st };
}

// FTB1 (before deflating), little-endian:
//   0 'FTB1'; 4 u16 bake version; 6 u16 0; 8 f64 recordedAt (ms); 16 u32 regions R; 20 u32 runs T;
//   24 char[4] realm (ASCII, 0-padded); 28 u32 the light section's offset (version 2; 0: none);
//   32 R x 16: i16 q, i16 r, u32 first run, u32 run count, u16 bases, u8 tallest base (m, above its floor), u8 0;
//   then columns of T: u16 i, u16 j (4 m cell: x = -1024 + 4 i, y = -1024 + 4 j, region-local),
//   u16 bottom, u16 top (game z units, 1/16 m), u8 len (cells along x), u8 rows (cells along y), u8 flags;
//   then the light section: u32 light regions LR, u32 lights L, f64 the time the torches are lit for (ms; version 3);
//   LR x 12: i16 q, i16 r, u32 first light, u32 light count;
//   then columns of L: u16 x, u16 y (quarter metres from the region's south-west corner: local x = -1024 + x / 4),
//   u16 floor (game units), u16 up (game units above the floor), u8 kind (colour class | intensity class << 4),
//   u8 brightness (0..255; version 3), u8 facing (yaw / 2, 0..179: a wall torch's flame faces (-sin yaw, cos yaw);
//   255: seen from all sides; version 3). Version 2 had no litAt, brightness or facing (read as 0, 255, 255).
function encode(regions, realm, recordedAt, lights = [], litAt = 0) {
  const R = regions.length, T = regions.reduce((a, g) => a + g.runs.length, 0);
  const LR = lights.length, L = lights.reduce((a, g) => a + g.list.length, 0);
  const head = 32 + 16 * R, lo = head + T * 11, b = Buffer.alloc(lo + 16 + 12 * LR + 11 * L);
  b.write('FTB1', 0, 'latin1'); b.writeUInt16LE(BAKE_VERSION, 4); b.writeDoubleLE(recordedAt, 8);
  b.writeUInt32LE(R, 16); b.writeUInt32LE(T, 20); b.write(String(realm || '').slice(0, 4), 24, 'latin1'); b.writeUInt32LE(lo, 28);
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
  b.writeUInt32LE(LR, o); b.writeUInt32LE(L, o + 4); b.writeDoubleLE(+litAt || 0, o + 8); o += 16;
  first = 0;
  for (const g of lights) { b.writeInt16LE(g.q, o); b.writeInt16LE(g.r, o + 2); b.writeUInt32LE(first, o + 4); b.writeUInt32LE(g.list.length, o + 8); first += g.list.length; o += 12; }
  const q4 = v => Math.max(0, Math.min(65535, Math.round((v + HALF) * 4))), u = v => Math.max(0, Math.min(65535, Math.round(v)));
  const byte = (v, d) => (Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : d);
  for (const [get, size] of [[l => q4(l.x), 2], [l => q4(l.y), 2], [l => u(l.floor), 2], [l => u(l.up), 2], [l => l.kind & 255, 1],
    [l => byte(l.bright, 255), 1], [l => byte(l.face, FACING_ALL), 1]]) {
    for (const g of lights) for (const l of g.list) { if (size === 2) b.writeUInt16LE(get(l), o); else b[o] = get(l); o += size; }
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
  // Lights (version 2, 3): local x, y in metres, floor and up in game units, kind; brightness and facing (version 3).
  const version = b.readUInt16LE(4);
  const lights = { count: 0, litAt: 0, regions: new Map(), x: new Float32Array(0), y: new Float32Array(0), floor: new Uint16Array(0), up: new Uint16Array(0),
    kind: new Uint8Array(0), bright: new Uint8Array(0), face: new Uint8Array(0) };
  const lo = b.readUInt32LE(28);
  if (lo && lo + 8 <= b.length) {
    o = lo;
    const LR = b.readUInt32LE(o), L = b.readUInt32LE(o + 4);
    if (version >= 3) lights.litAt = b.readDoubleLE(o + 8);
    o += version >= 3 ? 16 : 8;
    for (let k = 0; k < LR; k++, o += 12) lights.regions.set(regionKey(b.readInt16LE(o), b.readInt16LE(o + 2)), { first: b.readUInt32LE(o + 4), count: b.readUInt32LE(o + 8) });
    const w16 = () => { const a = new Uint16Array(L); for (let k = 0; k < L; k++) a[k] = b.readUInt16LE(o + 2 * k); o += 2 * L; return a; };
    const w8 = () => { const a = new Uint8Array(b.subarray(o, o + L)); o += L; return a; };
    const qx = w16(), qy = w16();
    lights.floor = w16(); lights.up = w16(); lights.kind = w8();
    lights.bright = version >= 3 ? w8() : new Uint8Array(L).fill(255); lights.face = version >= 3 ? w8() : new Uint8Array(L).fill(FACING_ALL);
    lights.x = Float32Array.from(qx, v => v / 4 - HALF); lights.y = Float32Array.from(qy, v => v / 4 - HALF); lights.count = L;
  }
  return { version, recordedAt: b.readDoubleLE(8), realm: b.toString('latin1', 24, 28).replace(/\0+$/, ''), runs: T, regions, i, j, bottom, top, len, rows, flags, lights };
}

// Worker-thread entry (far-buildings.js starts this file's source with eval): one job per message.
//   in:  { id, body (ArrayBuffer: the feed's JSON) or raw (ArrayBuffer: the cached feed, brotli), index (ArrayBuffer:
//          tiles/index.json), tiles: { name: ArrayBuffer }, towns (ArrayBuffer: /api/towns JSON, or null), record
//          (ArrayBuffer: the torches' first-seen record JSON, or null), now (ms: the time the torches are lit for) }
//   out: { id, ok, bytes (ArrayBuffer), stats, recordedAt, realm, raw (ArrayBuffer: the feed, brotli; only for a body),
//          record (the record with this feed folded in, JSON text) } or { id, ok: false, error }
function workerMain() {
  const { parentPort } = require('worker_threads');
  parentPort.on('message', m => {
    try {
      const text = m.body ? Buffer.from(m.body) : zlib.brotliDecompressSync(Buffer.from(m.raw));
      const feed = JSON.parse(text.toString('utf8'));
      const index = JSON.parse(Buffer.from(m.index).toString('utf8'));
      const json = ab => { try { return ab ? JSON.parse(Buffer.from(ab).toString('utf8')) : null; } catch { return null; } };
      const t0 = Date.now(), record = trackTorches(json(m.record), feed), trackMs = Date.now() - t0;
      const res = bake(feed, { index, tile: id => (m.tiles[id + '.bin'] ? Buffer.from(m.tiles[id + '.bin']) : null) },
        { towns: json(m.towns), record, now: m.now });
      res.stats.trackMs = trackMs;
      const ab = res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.length), list = [ab];
      let rb = null;
      if (m.body) {
        const raw = zlib.brotliCompressSync(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
        rb = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length); list.push(rb);
      }
      parentPort.postMessage({ id: m.id, ok: true, bytes: ab, raw: rb, stats: res.stats, recordedAt: +feed.recordedAt || 0, realm: String(feed.realm || ''),
        record: JSON.stringify(record) }, list);
    } catch (err) {
      parentPort.postMessage({ id: m.id, ok: false, error: String(err && err.message || err) });
    }
  });
}

module.exports = { BAKE_VERSION, F, LIGHT, LIGHT_TYPES, LAVA_RGB, intensityOf, typeInfo, readTile, ground, bake, encode, decode, regionKey, workerMain,
  TORCH, TORCH_UP, TORCH_KIND, FACING_ALL, BURN_MS, trackTorches, youngChance, litTorches, torchKey, facingByte, hash01 };
