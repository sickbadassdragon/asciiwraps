'use strict';
/* Bakes the far-terrain tiles of builtin-mods/far-terrain/tiles/ from the
   game's region maps (.a3d). One small tile per region: heights and the
   game's own ground colour every 16 m over the region's whole 2048 m map
   square. builtin-mods/far-terrain/TILES.md describes the format.

     node scripts/bake-far-terrain.js [--from <dir>]... [--around <region-id> --rings N]
                                      [--graph <world_graph.v1.json>] [--out <dir>]
                                      [--cache <dir>] [--no-download] [--refresh-graph]
                                      [--raw]

   --from <dir>     a folder of already downloaded .a3d maps (repeatable). A
                    map is used when its file name is the basename of a
                    region's current map_rel in the world graph.
   --around <id> --rings N
                    also make sure every region within N hex rings of <id>
                    is baked: maps not found locally are downloaded, one at
                    a time, into the cache. Open-sea regions (no land; the
                    graph names them "Open Sea") get "sea": true in
                    index.json and no tile.
   --cache <dir>    download cache, default %LOCALAPPDATA%\asciiwraps-bake-cache.
                    Maps there are always used, so later runs need no --from.
   --graph <file>   the world graph; default <cache>\world_graph.v1.json,
                    fetched from asciilands.io when missing (--refresh-graph
                    fetches it again).
   --no-download    never touch the network; regions without a local map are
                    reported and skipped.
   --raw            write tiles uncompressed (default: zlib deflate).

   Every map found is baked (about 0.3 s each). index.json is merged: regions
   baked earlier and not baked this time stay listed, so the tile set only
   grows. Downloads are plain public GETs (the game's own map files, 12.45 MB
   each) with a neutral User-Agent and a pause between them.

   scripts\ is not part of the released app. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const GAME = 'https://asciilands.io/play/';
const UA = 'asciiwraps-bake/1.0';

// Map format (AS3D v16): 16-byte header, 65,536 patches of 188 bytes, then
// the map's material table: 256 materials x 4 elevation sets x 16 shades x
// 8 bytes (fg r,g,b,glyph, bg r,g,b,flags), the table the engine uploads as
// u_mat (browserlands/gpu-glyphs.js), then 8 more bytes.
const REC = 188, PATCHES = 65536, MAT_BYTES = 512, TABLE = 256 * MAT_BYTES;
const SIDE = 2048, HALF = 1024;
// Tile grid.
const N = 129, SPACING = 16;
// Hex geometry of the world graph (pointy top, axial q, r).
const HW = 1472, HH = HW * Math.sqrt(3) / 2;
// The colour taken from the material table: elevation set 3 (plain ground),
// shade 15 (full light): the reference colour the engine itself reads a
// material by (gpu-glyphs.js meadowPalette(matBg(mat, 3, 15))).
const ELV = 3, SHADE = 15;

function args(argv) {
  const o = { from: [], around: null, rings: 0, graph: null, out: path.join(ROOT, 'builtin-mods', 'far-terrain', 'tiles'),
    cache: path.join(process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local'), 'asciiwraps-bake-cache'),
    download: true, refreshGraph: false, deflate: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => { if (i + 1 >= argv.length) throw Error(a + ' needs a value'); return argv[++i]; };
    if (a === '--from') o.from.push(path.resolve(v()));
    else if (a === '--around') o.around = v();
    else if (a === '--rings') o.rings = Number(v());
    else if (a === '--graph') o.graph = path.resolve(v());
    else if (a === '--out') o.out = path.resolve(v());
    else if (a === '--cache') o.cache = path.resolve(v());
    else if (a === '--no-download') o.download = false;
    else if (a === '--refresh-graph') o.refreshGraph = true;
    else if (a === '--raw') o.deflate = false;
    else throw Error('unknown argument ' + a);
  }
  if (o.around && !(Number.isInteger(o.rings) && o.rings >= 0)) throw Error('--rings must be a whole number');
  return o;
}

const centre = n => [HW * (n.coord[0] + n.coord[1] / 2), -HH * n.coord[1]];
const isOpenSea = n => n.biome === 'ocean' && n.name === 'Open Sea';
const ringDist = (a, b) => { const dq = a[0] - b[0], dr = a[1] - b[1]; return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)); };

function get(url, file) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA } }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(Error(`HTTP ${res.statusCode} for ${url}`)); return; }
      const part = file + '.part', out = fs.createWriteStream(part);
      res.pipe(out);
      out.on('finish', () => out.close(() => { fs.renameSync(part, file); resolve(); }));
      res.on('error', reject); out.on('error', reject);
    });
    req.setTimeout(120000, () => req.destroy(Error('timeout ' + url)));
    req.on('error', reject);
  });
}
const pause = ms => new Promise(r => setTimeout(r, ms));

// Reads a map and checks its shape. Returns the buffer, a patch index and the
// material table offset.
function readMap(file) {
  const b = fs.readFileSync(file);
  if (b.length < 16 || b.toString('latin1', 0, 4) !== 'AS3D') throw Error(file + ': not an AS3D map');
  if (b.readUInt32LE(4) !== 16) throw Error(file + ': map version ' + b.readUInt32LE(4) + ', expected 16');
  const n = b.readUInt32LE(8);
  if (n !== PATCHES) throw Error(file + `: ${n} patches, expected ${PATCHES}`);
  const table = 16 + n * REC;
  if (b.length < table + TABLE) throw Error(file + ': no material table');
  // patch (px, py), both -128..127 (8 m units), at at[(py + 128) * 256 + px + 128]
  const at = new Int32Array(256 * 256).fill(-1);
  for (let i = 0; i < n; i++) {
    const q = 16 + i * REC, px = b.readInt32LE(q), py = b.readInt32LE(q + 4);
    if (px < -128 || px > 127 || py < -128 || py > 127) throw Error(file + `: patch at ${px},${py} outside the square`);
    at[(py + 128) * 256 + px + 128] = q;
  }
  if (at.includes(-1)) throw Error(file + ': patches missing');
  return { b, at, table };
}

// True terrain height (raw u16 = game z units) at local (x, y): the patch's
// 5 x 5 corner grid (2 m apart), bilinear inside a 2 m square.
function heightAt(m, x, y) {
  const px = Math.min(127, Math.max(-128, Math.floor(x / 8))), py = Math.min(127, Math.max(-128, Math.floor(y / 8)));
  const q = m.at[(py + 128) * 256 + px + 128];
  const fx = Math.min(4, Math.max(0, (x - px * 8) / 2)), fy = Math.min(4, Math.max(0, (y - py * 8) / 2));
  const u0 = Math.min(3, Math.floor(fx)), v0 = Math.min(3, Math.floor(fy)), tu = fx - u0, tv = fy - v0;
  const h = (u, v) => m.b.readUInt16LE(q + 136 + (v * 5 + u) * 2);
  return (h(u0, v0) * (1 - tu) + h(u0 + 1, v0) * tu) * (1 - tv) + (h(u0, v0 + 1) * (1 - tu) + h(u0 + 1, v0 + 1) * tu) * tv;
}

function bakeRegion(file) {
  const m = readMap(file), { b, at, table } = m;
  // 1 m material grid, [y + 1024][x + 1024].
  const mat = new Uint8Array(SIDE * SIDE);
  for (let py = 0; py < 256; py++) for (let px = 0; px < 256; px++) {
    const q = at[py * 256 + px];
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) mat[(py * 8 + v) * SIDE + px * 8 + u] = b[q + 8 + (v * 8 + u) * 2];
  }
  const h = new Float64Array(N * N), rgb = Buffer.alloc(N * N * 3), count = new Uint16Array(256);
  let hMin = Infinity, hMax = -Infinity, hexMin = Infinity, hexMax = -Infinity;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i * SPACING - HALF, y = j * SPACING - HALF, k = j * N + i;
    const z = h[k] = heightAt(m, x, y);
    if (z < hMin) hMin = z; if (z > hMax) hMax = z;
    if (Math.abs(x) <= 736 && Math.abs(x * 0.5 + y * Math.sqrt(3) / 2) <= 736 && Math.abs(x * 0.5 - y * Math.sqrt(3) / 2) <= 736) {
      if (z < hexMin) hexMin = z; if (z > hexMax) hexMax = z;
    }
    // dominant material of the 16 m cell around the point (clipped to the square)
    count.fill(0);
    const x0 = Math.max(0, x - 8 + HALF), x1 = Math.min(SIDE, x + 8 + HALF), y0 = Math.max(0, y - 8 + HALF), y1 = Math.min(SIDE, y + 8 + HALF);
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) count[mat[yy * SIDE + xx]]++;
    let best = 0;
    for (let c = 1; c < 256; c++) if (count[c] > count[best]) best = c;
    const o = table + best * MAT_BYTES + (ELV * 16 + SHADE) * 8 + 4;
    rgb[k * 3] = b[o]; rgb[k * 3 + 1] = b[o + 1]; rgb[k * 3 + 2] = b[o + 2];
  }
  return { h, rgb, hMin, hMax, hexMin, hexMax };
}

function encode(t, cx, cy) {
  const head = Buffer.alloc(24);
  head.write('FTT1', 0, 'latin1');
  head.writeUInt16LE(N, 4); head.writeUInt16LE(0, 6);
  head.writeFloatLE(cx, 8); head.writeFloatLE(cy, 12);
  head.writeFloatLE(t.hMin, 16); head.writeFloatLE(t.hMax, 20);
  // f32 of the range, as the reader will see it
  const lo = head.readFloatLE(16), span = head.readFloatLE(20) - lo;
  const hs = Buffer.alloc(N * N * 2);
  for (let k = 0; k < N * N; k++) hs.writeUInt16LE(span > 0 ? Math.min(65535, Math.max(0, Math.round((t.h[k] - lo) / span * 65535))) : 0, k * 2);
  return Buffer.concat([head, hs, t.rgb]);
}

async function main() {
  const o = args(process.argv.slice(2));
  fs.mkdirSync(o.cache, { recursive: true });
  const graphFile = o.graph || path.join(o.cache, 'world_graph.v1.json');
  if (!o.graph && (o.refreshGraph || !fs.existsSync(graphFile))) {
    if (!o.download) throw Error('no world graph in the cache; give --graph or allow downloads');
    console.log('fetching the world graph');
    await get(GAME + 'world_graph.v1.json', graphFile);
  }
  const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
  const byId = new Map(graph.nodes.map(n => [n.id, n]));

  // Local maps by file name: --from folders, then the cache.
  const local = new Map();
  for (const dir of [...o.from, o.cache]) {
    if (!fs.existsSync(dir)) throw Error('no folder ' + dir);
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.a3d') && !local.has(f)) local.set(f, path.join(dir, f));
  }
  const fileOf = n => local.get(path.posix.basename(n.map_rel));

  const todo = new Map(), sea = new Set(), missing = [];
  for (const n of graph.nodes) if (fileOf(n)) todo.set(n.id, n);
  const known = new Set(graph.nodes.map(n => path.posix.basename(n.map_rel)));
  const stale = [...local.keys()].filter(f => !known.has(f));
  if (stale.length) console.log(`${stale.length} local map(s) are not in the current world graph (older versions?), skipped: ${stale.slice(0, 5).join(', ')}${stale.length > 5 ? ', ...' : ''}`);

  if (o.around) {
    const home = byId.get(o.around);
    if (!home) throw Error('no region ' + o.around + ' in the world graph');
    const ring = graph.nodes.filter(n => ringDist(n.coord, home.coord) <= o.rings);
    for (const n of ring) {
      if (isOpenSea(n)) { sea.add(n.id); continue; }
      if (fileOf(n)) { todo.set(n.id, n); continue; }
      if (!o.download) { missing.push(n.id); continue; }
      const name = path.posix.basename(n.map_rel), dest = path.join(o.cache, name);
      console.log(`downloading ${n.id} (${n.name}) ${name}`);
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try { await get(GAME + n.map_rel, dest); readMap(dest); ok = true; }
        catch (e) { console.log('  failed: ' + e.message); try { fs.unlinkSync(dest); } catch {} await pause(5000 * (attempt + 1)); }
      }
      if (ok) { local.set(name, dest); todo.set(n.id, n); } else missing.push(n.id);
      await pause(1500);
    }
    console.log(`around ${o.around}, ${o.rings} ring(s): ${ring.length} regions, ${sea.size} open sea`);
  }

  fs.mkdirSync(o.out, { recursive: true });
  const indexFile = path.join(o.out, 'index.json');
  let index = { format: 'FTT1', spacing: SPACING, n: N, regions: {} };
  if (fs.existsSync(indexFile)) index.regions = JSON.parse(fs.readFileSync(indexFile, 'utf8')).regions || {};

  let bytes = 0, done = 0;
  const t0 = Date.now();
  for (const [id, n] of [...todo].sort()) {
    const [cx, cy] = centre(n), t = bakeRegion(fileOf(n));
    const raw = encode(t, cx, cy), out = o.deflate ? zlib.deflateSync(raw, { level: 9 }) : raw;
    fs.writeFileSync(path.join(o.out, id + '.bin'), out);
    bytes += out.length; done++;
    const r = v => Math.round(v * 1000) / 1000;
    index.regions[id] = { q: n.coord[0], r: n.coord[1], cx: r(cx), cy: r(cy), hMin: t.hMin, hMax: t.hMax,
      hexMin: t.hexMin, hexMax: t.hexMax, name: n.name, biome: n.biome, map: path.posix.basename(n.map_rel) };
  }
  for (const id of sea) {
    if (index.regions[id] && !index.regions[id].sea) continue;
    const n = byId.get(id), [cx, cy] = centre(n);
    index.regions[id] = { q: n.coord[0], r: n.coord[1], cx: Math.round(cx * 1000) / 1000, cy: Math.round(cy * 1000) / 1000, sea: true, name: n.name, biome: n.biome };
  }
  const sorted = Object.fromEntries(Object.entries(index.regions).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  index = {
    format: 'FTT1', spacing: SPACING, n: N,
    compression: o.deflate ? 'deflate' : 'none',
    zUnit: 'game', zPerMetre: 16,
    colour: { source: 'map material table', elevationSet: ELV, shade: SHADE },
    regions: sorted,
  };
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 1) + '\n');
  console.log(`baked ${done} tile(s), ${(bytes / 1048576).toFixed(2)} MB, in ${((Date.now() - t0) / 1000).toFixed(1)} s; index lists ${Object.keys(sorted).length} regions`);
  if (missing.length) { console.log('not baked (no map): ' + missing.join(', ')); process.exitCode = 1; }
}

module.exports = { readMap, heightAt, bakeRegion, encode, centre, N, SPACING };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
