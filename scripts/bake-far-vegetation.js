'use strict';
/* Adds the vegetation layers to the far-terrain tiles (builtin-mods/far-terrain/tiles/):
   a biome id and a foliage density for every 16 m point, appended to each
   tile (FTT1 -> FTT2), and the biome table (tree density, canopy height and
   colour, tree shape) in index.json. builtin-mods/far-terrain/TILES.md
   describes the format. No downloads: it works from the tiles alone.

     node scripts/bake-far-vegetation.js [--tiles <dir>] [--check] [--grids <dir>] [--maps <dir>]

   --tiles <dir>  the tile folder (default builtin-mods/far-terrain/tiles). Every
                  tile is rewritten in place (FTT1 or FTT2 in, FTT2 out); run it
                  again after scripts/bake-far-terrain.js, which writes FTT1.
   --check        write nothing; measure instead:
                  - material recovery against the maps still on disk (--maps,
                    default %LOCALAPPDATA%\asciiwraps-bake-cache): the dominant
                    material of each 16 m cell, read from the map, against the
                    one recovered from the tile's colour;
                  - the biome per point against the cached 16 m biome grids of
                    the sound research (--grids, default
                    ..\asciiwraps-research\audio\prototype\blobs\grids).

   How (the tiles hold colours, not material ids, and most maps are gone):
   1. Material from colour. The colour of a tile point is the full-light
      ground colour of the dominant 1 m material of its 16 m cell, from that
      map's own material table. The tables differ between maps (the two
      variants on disk differ in 22 of 49 materials), but within the world the
      colours are few: 94 in all 966 tiles. PALETTE below names every one:
      the material id where a table on disk has it (unique for most; three
      pairs of temperate greens share a colour), else the family it belongs to
      (taiga, tundra, mist forest, jungle, mangrove, meadow, ...), read from the
      region labels it occurs in. A palette entry is the "token" the biome
      classifier counts, in place of a material id.
   2. Biome per point: the classifier of the sound research
      (asciiwraps-research/audio/tools/biome-core.js classify(), DESIGN.md
      2.5.2 steps 1 and 5): one signature table (core shares of the cleanest
      hexes of each label), candidates per point = the labels of the hex it
      lies in, of that hex's neighbours and their zones' base biomes; a
      candidate must beat the home biome by ln 4 in a 3-cell window; 5 x 5
      majority; water and shore are neutral. Then the grassland rule: a
      grassland biome (plains, savanna, thorn_scrub) stays only where meadow,
      savanna or scrub ground shows nearby; plain temperate green is forest
      ("the ground wins over the hex label").
   3. Foliage density: each palette entry's own density (forest floors high,
      grass low, rock / sand / snow / water 0), times the biome's tree
      density, blurred over about 40 m so forest edges feed out, 0 at and below
      the sea surface. 0..255.

   scripts\ is not part of the released app. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const N = 129, SP = 16, HALF = 1024, HEX = 736, HW = 1472, HH = HW * Math.sqrt(3) / 2;
const SEA = 440;   // the sea surface in game z units (TILES.md, Colour)

// ------------------------------------------------------------------ palette
// rgb: the tile colour; mat: the material id(s) a map on disk gives it (null: a
// table not on disk); fam: family; d: foliage density of that ground (0..1),
// before the biome's own tree density. Families with "ev" are grassland
// evidence (meadow 64-79, savanna 21/22/42, thorn scrub; DESIGN 2.5.2 step 5).
const PALETTE = [
  ['214,188,86', [4], 'bed', 0],                  // sea and river bed, sandy brown (neutral)
  ['202,202,207', [18], 'rock', 0],
  ['79,168,0', [15], 'shore', 0.3],               // shore green (neutral)
  ['48,162,0', [12, 20], 'green', 1],             // temperate green (forest, plains, karst, highlands)
  ['30,133,0', [17, 20], 'green', 1],
  ['28,140,0', [13], 'green', 1],
  ['102,204,0', [0, 1, 12], 'green', 1],
  ['51,153,0', [3, 11], 'green', 1],
  ['73,122,62', [44], 'green', 1],
  ['199,212,70', [14], 'lightgrass', 0.45],
  ['100,94,67', null, 'mangrove', 0.6],           // mangrove mud (mangrove_swamp, coasts)
  ['164,157,107', null, 'mangrove', 0.3],
  ['137,130,90', null, 'mangrove', 0.6],
  ['212,212,212', [24], 'snow', 0],
  ['198,198,198', [25], 'snow', 0],
  ['206,206,206', [40], 'snow', 0],
  ['220,235,255', [19], 'ice', 0],
  ['233,244,201', [47], 'snow', 0],
  ['218,220,194', null, 'tundra', 0.05],          // tundra (49 / 51 / 52 in DESIGN 2.1)
  ['165,143,110', null, 'tundra', 0.1],
  ['174,178,145', null, 'tundra', 0.15],
  ['255,245,142', [26], 'sand', 0],
  ['249,233,136', [27], 'sand', 0],
  ['255,239,139', [41], 'sand', 0],
  ['187,179,66', [21], 'savanna', 0.5, 'ev'],
  ['131,139,64', [22], 'savanna', 0.6, 'ev'],
  ['160,158,73', [42], 'savanna', 0.5, 'ev'],
  ['255,204,134', null, 'badlands', 0],
  ['210,99,67', null, 'badlands', 0],
  ['255,147,92', null, 'badlands', 0],
  ['255,255,154', null, 'scrub', 0.1, 'ev'],      // thorn scrub
  ['184,130,74', null, 'scrub', 0.3, 'ev'],
  ['255,214,117', null, 'scrub', 0.1, 'ev'],
  ['215,220,64', null, 'scrub', 0.3, 'ev'],
  ['137,191,104', null, 'taiga', 0.8],            // boreal taiga floor (50 / 53 / 54)
  ['97,137,87', null, 'taiga', 1],
  ['120,97,70', null, 'taiga', 0.8],
  ['70,93,66', null, 'mist', 1],                  // mist forest
  ['37,51,37', null, 'mist', 1],
  ['55,73,53', null, 'mist', 1],
  ['128,121,115', null, 'moor', 0.2],             // mist moor
  ['79,77,73', null, 'moor', 0.2],
  ['108,104,95', null, 'moor', 0.2],
  ['64,108,55', null, 'jungle', 1],               // tropical rainforest
  ['48,86,44', null, 'jungle', 1],
  ['33,62,33', null, 'jungle', 1],
  ['31,141,0', [30], 'bamboo', 1],
  ['28,129,0', [31], 'bamboo', 1],
  ['29,137,0', [44], 'bamboo', 1],
  ['68,90,66', [43], 'swamp', 0.9],               // cypress swamp
  ['73,102,62', [28], 'swamp', 0.9],
  ['51,76,51', [29], 'swamp', 0.9],
  ['255,255,197', [32], 'beach', 0],              // tropical coast
  ['212,230,174', [33], 'coastgrass', 0.5],
  ['255,255,212', [45], 'beach', 0],
  ['150,144,136', [16], 'ash', 0],                // volcanic
  ['82,86,94', [23], 'basalt', 0],
  ['115,115,115', [46], 'basalt', 0],
  ['153,36,0', [48], 'lava', 0],
  ['141,172,86', null, 'oasis', 0.8],
  ['77,106,57', null, 'oasis', 0.9],
  ['106,141,70', null, 'oasis', 0.8],
  ['204,199,184', null, 'salt', 0],
  ['157,147,130', null, 'salt', 0],
  ['187,181,164', null, 'salt', 0],
  ['194,194,185', [34], 'karst', 0],              // limestone karst
  ['28,136,0', [35], 'green', 1],
  ['173,173,165', [47], 'karst', 0],
];
// Meadow (64-79): one colour per shade of the plains meadow, and the savanna's own grass shades.
for (const c of ['30,134,0', '31,135,0', '34,139,0', '29,135,0', '36,143,0', '29,136,0', '38,147,0', '41,150,0', '29,138,0', '43,154,0', '28,139,0', '46,158,0'])
  PALETTE.push([c, null, 'meadow', 0.15, 'ev']);
for (const c of ['230,204,78', '191,173,63', '183,167,60', '175,161,57', '214,192,72', '167,157,55', '206,186,69', '199,179,66', '222,198,75', '159,154,54',
  '150,151,53', '142,148,53', '134,145,52', '126,142,51', '109,136,50', '117,139,51'])
  PALETTE.push([c, null, 'savanna', 0.35, 'ev']);
const NEUTRAL_FAM = new Set(['bed', 'shore']);
const TOKENS = PALETTE.length;   // token TOKENS = a colour not in the palette
// A colour not in the palette (a new map): green-dominant is foliage, anything else bare.
const guessDensity = (r, g, b) => g > r + 20 && g > b + 20 ? 0.8 : 0;

// ------------------------------------------------------------------ biomes
// The biome table that goes into index.json (id = index; 0 = none: sea, or no
// tile). trees: tree density of the biome (0..1, scales the ground's own);
// tree: the shape of its trees (conifer, broadleaf, palm, bamboo, none);
// treeM: tree height (m); canopyM: the height the far canopy stands at (m);
// canopy: canopy colour (full-light reference, like the ground colours); trunk.
// Canopy colours: the game's own forest at a distance is the foliage glyph's
// dark green ("!" at elevation set 1: 0,92,0 / 0,88,0 / 0,93,0 on 28,140,0 /
// 30,133,0 / 31,141,0) over its ground; measured on screen (Dec 9, p20-m11,
// telescope) the game's forest comes out at about 0.45 of the brightness of
// its meadow, so the canopy is that green, a little lifted.
const BIOMES = [
  { name: 'none', trees: 0, tree: 'none', treeM: 0, canopyM: 0, canopy: [0, 0, 0], trunk: [0, 0, 0] },
  { name: 'forest', trees: 1, tree: 'broadleaf', treeM: 14, canopyM: 13, canopy: [18, 96, 10], trunk: [94, 66, 40] },
  { name: 'boreal_taiga', trees: 1, tree: 'conifer', treeM: 17, canopyM: 15, canopy: [30, 78, 46], trunk: [86, 62, 42] },
  { name: 'mist_forest', trees: 1, tree: 'conifer', treeM: 18, canopyM: 16, canopy: [34, 66, 42], trunk: [70, 58, 46] },
  { name: 'bamboo_forest', trees: 1, tree: 'bamboo', treeM: 12, canopyM: 10, canopy: [26, 120, 12], trunk: [120, 140, 60] },
  { name: 'tropical_rainforest', trees: 1, tree: 'broadleaf', treeM: 22, canopyM: 20, canopy: [26, 80, 26], trunk: [88, 70, 48] },
  { name: 'cypress_swamp', trees: 0.75, tree: 'conifer', treeM: 15, canopyM: 12, canopy: [40, 70, 40], trunk: [84, 70, 56] },
  { name: 'mangrove_swamp', trees: 0.8, tree: 'broadleaf', treeM: 9, canopyM: 8, canopy: [40, 84, 34], trunk: [96, 80, 58] },
  { name: 'mist_moor', trees: 0.25, tree: 'conifer', treeM: 8, canopyM: 6, canopy: [52, 70, 50], trunk: [70, 60, 50] },
  { name: 'plains', trees: 0.25, tree: 'broadleaf', treeM: 11, canopyM: 9, canopy: [26, 104, 14], trunk: [94, 66, 40] },
  { name: 'savanna', trees: 0.3, tree: 'broadleaf', treeM: 8, canopyM: 6, canopy: [70, 104, 34], trunk: [104, 80, 52] },
  { name: 'thorn_scrub', trees: 0.25, tree: 'broadleaf', treeM: 5, canopyM: 4, canopy: [96, 104, 48], trunk: [104, 80, 52] },
  { name: 'highlands', trees: 0.55, tree: 'conifer', treeM: 13, canopyM: 11, canopy: [24, 86, 30], trunk: [86, 62, 42] },
  { name: 'limestone_karst', trees: 0.7, tree: 'broadleaf', treeM: 12, canopyM: 10, canopy: [22, 96, 18], trunk: [94, 70, 46] },
  { name: 'snow_alpine', trees: 0.3, tree: 'conifer', treeM: 11, canopyM: 9, canopy: [36, 70, 50], trunk: [80, 62, 46] },
  { name: 'tundra', trees: 0.08, tree: 'conifer', treeM: 6, canopyM: 4, canopy: [60, 82, 56], trunk: [80, 62, 46] },
  { name: 'hot_sand_desert', trees: 0.05, tree: 'palm', treeM: 9, canopyM: 6, canopy: [70, 112, 40], trunk: [150, 120, 80] },
  { name: 'salt_flat', trees: 0, tree: 'none', treeM: 0, canopyM: 0, canopy: [0, 0, 0], trunk: [0, 0, 0] },
  { name: 'red_rock_badlands', trees: 0.05, tree: 'broadleaf', treeM: 5, canopyM: 3, canopy: [90, 96, 46], trunk: [110, 80, 54] },
  { name: 'oasis', trees: 0.8, tree: 'palm', treeM: 11, canopyM: 9, canopy: [48, 116, 36], trunk: [150, 120, 80] },
  { name: 'volcanic_wastes', trees: 0.03, tree: 'conifer', treeM: 7, canopyM: 4, canopy: [50, 60, 40], trunk: [60, 50, 40] },
  { name: 'tropical_coast', trees: 0.55, tree: 'palm', treeM: 12, canopyM: 9, canopy: [40, 120, 30], trunk: [150, 120, 80] },
  { name: 'ocean', trees: 0.5, tree: 'broadleaf', treeM: 10, canopyM: 8, canopy: [26, 100, 20], trunk: [94, 66, 40] },
];
const BIOME_ID = Object.fromEntries(BIOMES.map((b, i) => [b.name, i]));

// Zones and base biomes (DESIGN 2.5.1).
const ZONE_OF = {
  forest: 'woodland', boreal_taiga: 'woodland', mist_forest: 'woodland', bamboo_forest: 'woodland', tropical_rainforest: 'jungle',
  cypress_swamp: 'wetland', mangrove_swamp: 'wetland', mist_moor: 'wetland', plains: 'grassland', savanna: 'grassland', thorn_scrub: 'grassland',
  highlands: 'mountain', limestone_karst: 'mountain', snow_alpine: 'frozen', tundra: 'frozen', hot_sand_desert: 'arid', salt_flat: 'arid',
  red_rock_badlands: 'arid', oasis: 'arid', volcanic_wastes: 'volcanic', tropical_coast: 'coast', ocean: 'coast', open_sea: 'sea',
};
const ZONE_BASE = { woodland: 'forest', grassland: 'plains', mountain: 'highlands', frozen: 'tundra', arid: 'hot_sand_desert', wetland: 'cypress_swamp' };
const GRASSLAND = new Set(['plains', 'savanna', 'thorn_scrub']);

function args(argv) {
  const o = { tiles: path.join(ROOT, 'builtin-mods', 'far-terrain', 'tiles'), check: false,
    grids: path.join(ROOT, '..', 'asciiwraps-research', 'audio', 'prototype', 'blobs', 'grids'),
    maps: path.join(process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local'), 'asciiwraps-bake-cache') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => { if (i + 1 >= argv.length) throw Error(a + ' needs a value'); return argv[++i]; };
    if (a === '--tiles') o.tiles = path.resolve(v());
    else if (a === '--check') o.check = true;
    else if (a === '--grids') o.grids = path.resolve(v());
    else if (a === '--maps') o.maps = path.resolve(v());
    else throw Error('unknown argument ' + a);
  }
  return o;
}

// A tile, FTT1 or FTT2 (deflated or not): { raw (the FTT1 part), h (game z), rgb }.
function readTile(file) {
  let b = fs.readFileSync(file);
  const magic = b => b.toString('latin1', 0, 4);
  if (magic(b) !== 'FTT1' && magic(b) !== 'FTT2') b = zlib.inflateSync(b);
  if (magic(b) !== 'FTT1' && magic(b) !== 'FTT2') throw Error(file + ': bad magic');
  if (b.readUInt16LE(4) !== N) throw Error(file + ': N is not ' + N);
  const base = 24 + 5 * N * N, raw = Buffer.from(b.subarray(0, base));
  raw.write('FTT1', 0, 'latin1'); raw.writeUInt16LE(0, 6);
  const hMin = b.readFloatLE(16), hMax = b.readFloatLE(20), h = new Float32Array(N * N);
  for (let k = 0; k < N * N; k++) h[k] = hMin + b.readUInt16LE(24 + 2 * k) / 65535 * (hMax - hMin);
  return { raw, h, rgb: raw.subarray(24 + 2 * N * N, base) };
}

const parseId = id => { const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(id); return m ? [(m[1] === 'm' ? -1 : 1) * +m[2], (m[3] === 'm' ? -1 : 1) * +m[4]] : null; };
const idOf = (q, r) => `explore-${q >= 0 ? 'p' + q : 'm' + (-q)}-${r >= 0 ? 'p' + r : 'm' + (-r)}`;
const centre = (q, r) => [HW * (q + r / 2), -HH * r];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];

// Token (palette index) of every point; unknown colours collected.
const TOKEN_OF = new Map(PALETTE.map((p, i) => [p[0], i]));
function tokens(t, unknown) {
  const tk = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) {
    const c = t.rgb[3 * k] + ',' + t.rgb[3 * k + 1] + ',' + t.rgb[3 * k + 2], v = TOKEN_OF.get(c);
    if (v === undefined) { tk[k] = TOKENS; if (unknown) unknown.set(c, (unknown.get(c) || 0) + 1); } else tk[k] = v;
  }
  return tk;
}
const NT = TOKENS + 1;
function coreShares(tk) {
  const h = new Float64Array(NT); let n = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (Math.hypot(i * SP - HALF, j * SP - HALF) <= 520) { h[tk[j * N + i]]++; n++; }
  for (let k = 0; k < NT; k++) h[k] /= n;
  return h;
}

// ------------------------------------------------------------------ classifier
// biome-core.js classify() with { sig: 'samples', cellCands: true, baseCands: true,
// neutral: water and shore, majority: 2, connect: false }, on the tile's 129 x 129 points.
const WIN = 3, CLIP = 1, MARGIN = Math.log(4), EPS = 0.002, MAJ = 2;
function signatureTable(ctx) {
  const byLabel = {};
  for (const id in ctx.have) {
    const n = ctx.by[id], ns = ctx.nb(id).map(z => ctx.by[z]).filter(Boolean);
    const same = ns.filter(m => m.biome === n.biome).length, sea = ns.filter(m => m.biome === 'ocean' || m.biome === 'open_sea').length;
    (byLabel[n.biome] = byLabel[n.biome] || []).push({ id, same, sea });
  }
  const sigs = {}, used = {};
  for (const b in byLabel) {
    const r = byLabel[b].sort((x, y) => (y.same - y.sea * 0.5) - (x.same - x.sea * 0.5) || (x.id < y.id ? -1 : 1));
    let pick = r.filter(x => x.same >= 5); if (pick.length < 3) pick = r.slice(0, Math.max(3, pick.length));
    const h = new Float64Array(NT); for (const x of pick) for (let k = 0; k < NT; k++) h[k] += ctx.have[x.id].core[k] / pick.length;
    sigs[b] = h; used[b] = pick.length;
  }
  return { sigs, used };
}
function classify(ctx, id) {
  const T = ctx.by[id], tk = ctx.have[id].tk, sigs = ctx.sigs;
  const neutral = t => t < TOKENS && NEUTRAL_FAM.has(PALETTE[t][2]);
  const [tq, tr] = parseId(id), [tx, ty] = centre(tq, tr);
  const nbs = [id, ...ctx.nb(id)].filter(z => ctx.by[z]).map(z => { const [q, r] = parseId(z), [x, y] = centre(q, r); return { id: z, x: x - tx, y: y - ty }; });
  const home = new Array(N * N), homeId = new Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i * SP - HALF, y = j * SP - HALF;
    let best = nbs[0], bd = Infinity;
    for (const r of nbs) { const d = Math.hypot(x - r.x, y - r.y); if (d < bd) { bd = d; best = r; } }
    const b = ctx.by[best.id].biome;
    home[j * N + i] = sigs[b] ? b : T.biome; homeId[j * N + i] = best.id;
  }
  const lrT = {};
  const lr = (b, h) => {
    const k = b + '|' + h; if (lrT[k]) return lrT[k];
    const t = new Float64Array(NT);
    for (let m = 0; m < NT; m++) t[m] = neutral(m) ? 0 : Math.max(-CLIP, Math.min(CLIP, Math.log((sigs[b][m] + EPS) / (sigs[h][m] + EPS))));
    return (lrT[k] = t);
  };
  const candOf = {};
  const cellCands = hid => {
    if (candOf[hid]) return candOf[hid];
    const labels = [ctx.by[hid].biome, ...ctx.nb(hid).filter(z => ctx.by[z]).map(z => ctx.by[z].biome)];
    for (const b of [...labels]) { const base = ZONE_BASE[ZONE_OF[b]]; if (base) labels.push(base); }
    return (candOf[hid] = [...new Set(labels)].filter(b => sigs[b]));
  };
  const win = [];
  for (let dy = -WIN; dy <= WIN; dy++) for (let dx = -WIN; dx <= WIN; dx++) if (dx * dx + dy * dy <= WIN * WIN) win.push([dx, dy]);
  const score = (t, i, j) => { let s = 0; for (const [dx, dy] of win) { const xx = i + dx, yy = j + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; s += t[tk[yy * N + xx]]; } return s; };
  let res = new Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const q = j * N + i, h = home[q]; let best = h, bestS = MARGIN;
    if (sigs[h]) for (const b of cellCands(homeId[q])) {
      if (b === h) continue;
      const s = score(lr(b, h), i, j);
      if (s > bestS) { bestS = s; best = b; }
    }
    res[q] = best;
  }
  // 5 x 5 majority
  const sm = res.slice();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const c = {};
    for (let dy = -MAJ; dy <= MAJ; dy++) for (let dx = -MAJ; dx <= MAJ; dx++) { const yy = j + dy, xx = i + dx; if (yy < 0 || xx < 0 || yy >= N || xx >= N) continue; const v = res[yy * N + xx]; c[v] = (c[v] || 0) + 1; }
    let bv = res[j * N + i], bc = c[bv];
    for (const v in c) if (c[v] > bc) { bc = c[v]; bv = v; }
    sm[j * N + i] = bv;
  }
  res = sm;
  const raw = res.slice();
  // Grassland rule (DESIGN 2.5.2 step 5, per point): a grassland biome stays only where at least
  // 50 % of the dry points within 160 m that have that biome carry grassland evidence in their
  // own 3-cell window (meadow, savanna or scrub ground beats the woodland base by ln 4, counting
  // only those materials); else the point is forest.
  const ev = new Uint8Array(N * N);
  if (sigs.forest) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const q = j * N + i, b = res[q];
    if (!GRASSLAND.has(b) || neutral(tk[q]) || !sigs[b]) continue;
    let best = -Infinity;
    for (const g of ['plains', 'savanna', 'thorn_scrub']) {
      if (!sigs[g]) continue;
      const t = lr(g, 'forest'); let s = 0;
      for (const [dx, dy] of win) { const xx = i + dx, yy = j + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; const m = tk[yy * N + xx]; if (m < TOKENS && PALETTE[m][4] === 'ev') s += t[m]; }
      best = Math.max(best, s);
    }
    ev[q] = best >= MARGIN ? 2 : 1;   // 1: dry grassland point without evidence
  }
  const R = 10;   // 160 m
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const q = j * N + i;
    if (!GRASSLAND.has(res[q])) continue;
    let yes = 0, all = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R * R) continue;
      const yy = j + dy, xx = i + dx; if (yy < 0 || xx < 0 || yy >= N || xx >= N) continue;
      const e = ev[yy * N + xx]; if (!e) continue; all++; if (e === 2) yes++;
    }
    if (!(all && yes >= 0.5 * all)) raw[q] = ZONE_BASE.woodland;
  }
  return { raw: res, biome: raw };
}

// ------------------------------------------------------------------ density
function density(t, tk, biome) {
  const d = new Float32Array(N * N);
  for (let k = 0; k < N * N; k++) {
    const p = tk[k] < TOKENS ? PALETTE[tk[k]] : null;
    const base = p ? p[3] : guessDensity(t.rgb[3 * k], t.rgb[3 * k + 1], t.rgb[3 * k + 2]);
    const b = BIOMES[BIOME_ID[biome[k]] || 0];
    d[k] = t.h[k] <= SEA + 8 ? 0 : base * b.trees;
  }
  // Blur, radius 2 points (32 m, weights 1-2-3-2-1 squared): edges feed out a little.
  const W = [1, 2, 3, 2, 1], tmp = new Float32Array(N * N), out = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let s = 0, w = 0;
    for (let a = -2; a <= 2; a++) { const ii = i + a; if (ii < 0 || ii >= N) continue; s += W[a + 2] * d[j * N + ii]; w += W[a + 2]; }
    tmp[j * N + i] = s / w;
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let s = 0, w = 0;
    for (let a = -2; a <= 2; a++) { const jj = j + a; if (jj < 0 || jj >= N) continue; s += W[a + 2] * tmp[jj * N + i]; w += W[a + 2]; }
    out[j * N + i] = s / w;
  }
  const u8 = new Uint8Array(N * N);
  // Never over water: the sea, and river and lake beds below it.
  for (let k = 0; k < N * N; k++) u8[k] = t.h[k] <= SEA + 8 ? 0 : Math.round(Math.min(1, out[k]) * 255);
  return u8;
}

// ------------------------------------------------------------------ main
function load(o) {
  const indexFile = path.join(o.tiles, 'index.json');
  const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  const by = {}, have = {}, unknown = new Map();
  for (const [id, e] of Object.entries(index.regions)) by[id] = e;
  const t0 = Date.now();
  for (const [id, e] of Object.entries(index.regions)) {
    if (e.sea) continue;
    const f = path.join(o.tiles, id + '.bin');
    if (!fs.existsSync(f)) continue;
    const t = readTile(f), tk = tokens(t, unknown);
    have[id] = { t, tk, core: coreShares(tk) };
  }
  const nb = id => { const p = parseId(id); return p ? DIRS.map(([dq, dr]) => idOf(p[0] + dq, p[1] + dr)) : []; };
  const ctx = { index, indexFile, by, have, nb };
  const st = signatureTable(ctx);
  ctx.sigs = st.sigs;
  console.log(`${Object.keys(have).length} tiles read in ${((Date.now() - t0) / 1000).toFixed(1)} s; ${TOKENS} palette colours, ${unknown.size} unknown colour(s)` +
    (unknown.size ? ': ' + [...unknown].slice(0, 8).map(([c, n]) => c + ' x' + n).join(', ') : ''));
  console.log('signatures: ' + Object.entries(st.used).map(([b, n]) => b + ' ' + n).join(', '));
  return ctx;
}

function bake(o) {
  const ctx = load(o);
  let bytes = 0, n = 0;
  const share = {};
  const t0 = Date.now();
  for (const id of Object.keys(ctx.have).sort()) {
    const h = ctx.have[id], cls = classify(ctx, id), b = new Uint8Array(N * N);
    for (let k = 0; k < N * N; k++) b[k] = BIOME_ID[cls.biome[k]] || 0;
    const d = density(h.t, h.tk, cls.biome);
    const head = Buffer.from(h.t.raw);
    head.write('FTT2', 0, 'latin1'); head.writeUInt16LE(2, 6);
    const out = zlib.deflateSync(Buffer.concat([head, Buffer.from(b), Buffer.from(d)]), { level: 9 });
    const f = path.join(o.tiles, id + '.bin');
    fs.writeFileSync(f + '.tmp', out); fs.renameSync(f + '.tmp', f);
    bytes += out.length; n++;
    let sum = 0; for (let k = 0; k < N * N; k++) sum += d[k];
    ctx.by[id].foliage = Math.round(sum / (N * N) / 255 * 1000) / 1000;
    for (let k = 0; k < N * N; k++) share[BIOMES[b[k]].name] = (share[BIOMES[b[k]].name] || 0) + 1;
  }
  const index = ctx.index;
  index.format = 'FTT2';
  index.vegetation = {
    layers: ['biome', 'foliage'],
    source: 'scripts/bake-far-vegetation.js: material from the tile colour (palette), biome by the sound research classifier, foliage density from material x biome',
    seaLevel: SEA,
    biomes: BIOMES,
  };
  const tmp = ctx.indexFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(index, null, 1) + '\n'); fs.renameSync(tmp, ctx.indexFile);
  const tot = Object.values(share).reduce((a, c) => a + c, 0);
  console.log(`wrote ${n} FTT2 tiles, ${(bytes / 1048576).toFixed(2)} MB, in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log('biome share of points: ' + Object.entries(share).sort((a, c) => c[1] - a[1]).map(([b, v]) => b + ' ' + (v / tot * 100).toFixed(1) + '%').join(', '));
}

// ------------------------------------------------------------------ checks
function check(o) {
  const ctx = load(o);
  const bakeTerrain = require('./bake-far-terrain.js');
  // 1. Material recovery against the maps on disk.
  const graphFile = path.join(o.maps, 'world_graph.v1.json');
  const graph = fs.existsSync(graphFile) ? JSON.parse(fs.readFileSync(graphFile, 'utf8')) : { nodes: [] };
  const byMap = {};
  for (const nd of graph.nodes) if (nd.map_rel) (byMap[path.posix.basename(nd.map_rel)] = byMap[path.posix.basename(nd.map_rel)] || []).push(nd.id);
  let pts = 0, exact = 0, inSet = 0, famOk = 0, densOk = 0, land = 0;
  const confuse = {};
  for (const f of fs.existsSync(o.maps) ? fs.readdirSync(o.maps).filter(f => f.endsWith('.a3d')) : []) {
    const id = (byMap[f] || []).find(z => ctx.have[z]);
    if (!id) continue;
    const m = bakeTerrain.readMap(path.join(o.maps, f)), { b, at } = m;
    const mat = new Uint8Array(2048 * 2048);
    for (let py = 0; py < 256; py++) for (let px = 0; px < 256; px++) {
      const q = at[py * 256 + px];
      for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) mat[(py * 8 + v) * 2048 + px * 8 + u] = b[q + 8 + (v * 8 + u) * 2];
    }
    const tk = ctx.have[id].tk, count = new Uint16Array(256);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = i * SP - HALF, y = j * SP - HALF;
      count.fill(0);
      const x0 = Math.max(0, x - 8 + HALF), x1 = Math.min(2048, x + 8 + HALF), y0 = Math.max(0, y - 8 + HALF), y1 = Math.min(2048, y + 8 + HALF);
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) count[mat[yy * 2048 + xx]]++;
      let best = 0; for (let c = 1; c < 256; c++) if (count[c] > count[best]) best = c;
      const p = PALETTE[tk[j * N + i]];
      pts++;
      if (best !== 4) land++;
      if (p && p[1] && p[1].length === 1 && p[1][0] === best) exact++;
      if (p && p[1] && p[1].includes(best)) inSet++;
      // The family and density a correct id would give: the palette entry listing that id.
      const truth = PALETTE.find(q => q[1] && q[1].includes(best) && q[0] === (p && p[0])) || PALETTE.find(q => q[1] && q[1].includes(best));
      if (truth && p && truth[2] === p[2]) famOk++; else { const k = best + '->' + (p ? p[2] : '?'); confuse[k] = (confuse[k] || 0) + 1; }
      if (truth && p && truth[3] === p[3]) densOk++;
    }
  }
  if (pts) {
    console.log(`material recovery, ${pts} points of the maps on disk (${(land / pts * 100).toFixed(1)}% not sea/river bed):`);
    console.log(`  the colour names exactly one id, the right one: ${(exact / pts * 100).toFixed(2)}%; the right id is among the ids the colour names: ${(inSet / pts * 100).toFixed(2)}%`);
    console.log(`  family right: ${(famOk / pts * 100).toFixed(2)}%; foliage density of the ground right: ${(densOk / pts * 100).toFixed(2)}%` +
      (Object.keys(confuse).length ? '; misses: ' + JSON.stringify(Object.entries(confuse).sort((a, c) => c[1] - a[1]).slice(0, 8)) : ''));
  }
  // 2. Biomes against the research grids (128 x 128 cells, centres at -1016 + 16 i; tile point i
  // is the cell corner 8 m south-west of cell i's centre; compared point (i, j) with cell (i, j)).
  if (!fs.existsSync(o.grids)) { console.log('no grids at ' + o.grids); return; }
  let cells = 0, rawSame = 0, zoneSame = 0, hexCells = 0, hexRaw = 0, hexZone = 0;
  const per = [], conf = {};
  for (const f of fs.readdirSync(o.grids).filter(f => f.endsWith('.json'))) {
    const g = JSON.parse(fs.readFileSync(path.join(o.grids, f), 'utf8'));
    if (!ctx.have[g.id]) continue;
    const cls = classify(ctx, g.id), names = g.grid.biomes, zones = g.grid.zones;
    let s = 0, c = 0;
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
      const q = j * 128 + i, k = j * N + i;
      const rb = names[parseInt(g.rawBiome[q], 36)], bz = zones[parseInt(g.blobZone[q], 36)];
      if (!rb) continue;
      const x = i * SP - HALF + 8, y = j * SP - HALF + 8, inHex = Math.abs(x) <= HEX && Math.abs(0.5 * x + 0.866 * y) <= HEX && Math.abs(-0.5 * x + 0.866 * y) <= HEX;
      const a = cls.raw[k] === rb, z = ZONE_OF[cls.biome[k]] === bz;
      cells++; if (a) rawSame++; if (z) zoneSame++;
      if (inHex) { hexCells++; if (a) hexRaw++; if (z) hexZone++; }
      if (!a) { const key = rb + '->' + cls.raw[k]; conf[key] = (conf[key] || 0) + 1; }
      c++; if (a) s++;
    }
    per.push([g.id, s / c]);
  }
  per.sort((a, b) => a[1] - b[1]);
  console.log(`biome against the ${per.length} research grids: raw biome per point ${(rawSame / cells * 100).toFixed(1)}% the same (${(hexRaw / hexCells * 100).toFixed(1)}% inside the hexes); ` +
    `zone after the grassland rule against their blob zones ${(zoneSame / cells * 100).toFixed(1)}% (${(hexZone / hexCells * 100).toFixed(1)}% inside the hexes)`);
  console.log('  worst grids: ' + per.slice(0, 6).map(([id, v]) => id.replace('explore-', '') + ' ' + (v * 100).toFixed(0) + '%').join(', '));
  console.log('  main differences (theirs->ours, cells): ' + JSON.stringify(Object.entries(conf).sort((a, c) => c[1] - a[1]).slice(0, 10)));
}

module.exports = { PALETTE, BIOMES, readTile };
if (require.main === module) {
  const o = args(process.argv.slice(2));
  (o.check ? check : bake)(o);
}
