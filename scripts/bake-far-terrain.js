'use strict';
/* Bakes the far-terrain tiles of builtin-mods/far-terrain/tiles/ from the
   game's region maps (.a3d). One small tile per region: heights and the
   game's own ground colour every 16 m over the region's whole 2048 m map
   square. builtin-mods/far-terrain/TILES.md describes the format.

     node scripts/bake-far-terrain.js [--from <dir>]... [--around <region-id> --rings N]
                                      [--graph <world_graph.v1.json>] [--out <dir>]
                                      [--cache <dir>] [--no-download] [--refresh-graph]
                                      [--raw] [--all] [--delete-after] [--rebake] [--pause S]

   --from <dir>     a folder of already downloaded .a3d maps (repeatable). A
                    map is used when its file name is the basename of a
                    region's current map_rel in the world graph.
   --around <id> --rings N
                    also make sure every region within N hex rings of <id>
                    is baked: maps not found locally are downloaded, one at
                    a time, into the cache. Sea regions get "sea": true in
                    index.json and no tile: regions with no map
                    and every region on the shared open-ocean map (the map
                    most "Open Sea" regions use; flat sea bed).
   --all            the same for every region of the world graph.
   --delete-after   delete each map downloaded by this run as soon as it is
                    baked (maps already in the cache or --from stay).
   --rebake         bake regions again even when they are up to date.
   --pause S        seconds between downloads (default 2).

   Resumable: a region whose tile exists and whose index entry names the same
   map (file name, and mapSha1 when the map is local) is skipped. index.json
   is rewritten after every map. Downloads: one at a time, up to 4 tries
   (10 / 30 / 90 s apart); an HTTP 401, 403, 429 or 503, or 5 maps in a row
   failing, stops the run (exit code 2; run again later to resume).
   --cache <dir>    download cache, default %LOCALAPPDATA%\asciiwraps-bake-cache.
                    Maps there are always used, so later runs need no --from.
   --graph <file>   the world graph; default <cache>\world_graph.v1.json,
                    fetched from asciilands.io when missing (--refresh-graph
                    fetches it again).
   --no-download    never touch the network; regions without a local map are
                    reported and skipped.
   --raw            write tiles uncompressed (default: zlib deflate).

   Every map found is baked (about 0.3 s each) unless up to date. index.json is merged: regions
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
    download: true, refreshGraph: false, deflate: true, all: false, deleteAfter: false, rebake: false, pauseMs: 2000 };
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
    else if (a === '--all') o.all = true;
    else if (a === '--delete-after') o.deleteAfter = true;
    else if (a === '--rebake') o.rebake = true;
    else if (a === '--pause') o.pauseMs = Number(v()) * 1000;
    else throw Error('unknown argument ' + a);
  }
  if (o.around && !(Number.isInteger(o.rings) && o.rings >= 0)) throw Error('--rings must be a whole number');
  if (!(o.pauseMs >= 0)) throw Error('--pause needs a number of seconds');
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

const sha1 = file => require('crypto').createHash('sha1').update(fs.readFileSync(file)).digest('hex');
// HTTP answers that mean "stop asking": the run ends instead of retrying.
const REFUSED = /^HTTP (401|403|429|503)\b/;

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
  // The one shared open-ocean map: the map most "Open Sea" regions use. Every
  // region on it (named deep seas such as "Sunlit Sea" too) is flat sea bed.
  const seaMapUse = {};
  for (const n of graph.nodes) if (isOpenSea(n)) seaMapUse[n.map_rel] = (seaMapUse[n.map_rel] || 0) + 1;
  const seaMap = Object.entries(seaMapUse).sort((a, b) => b[1] - a[1]).map(e => e[0]).find(m => seaMapUse[m] > 1);
  // "Open Sea" regions with a map of their own (or one shared by only a few)
  // can hold islands, so they are baked like land; only the shared ocean map
  // and regions with no map at all are plain sea.
  const isSea = n => !n.map_rel || n.map_rel === seaMap;

  // Local maps by file name: --from folders, then the cache.
  const local = new Map();
  for (const dir of [...o.from, o.cache]) {
    if (!fs.existsSync(dir)) throw Error('no folder ' + dir);
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.a3d') && !local.has(f)) local.set(f, path.join(dir, f));
  }
  const mapName = n => path.posix.basename(n.map_rel);
  const fileOf = n => local.get(mapName(n));

  const known = new Set(graph.nodes.map(mapName));
  const stale = [...local.keys()].filter(f => !known.has(f));
  if (stale.length) console.log(`${stale.length} local map(s) are not in the current world graph (older versions?), skipped: ${stale.slice(0, 5).join(', ')}${stale.length > 5 ? ', ...' : ''}`);

  // Regions to bake: every region with a local map, plus (downloading the
  // missing maps) the regions of --around / --all. Sea regions get no tile.
  const want = new Map(), sea = new Set(), missing = [];
  for (const n of graph.nodes) if (!isSea(n) && fileOf(n)) want.set(n.id, n);
  let area = [];
  if (o.all) area = graph.nodes;
  else if (o.around) {
    const home = byId.get(o.around);
    if (!home) throw Error('no region ' + o.around + ' in the world graph');
    area = graph.nodes.filter(n => ringDist(n.coord, home.coord) <= o.rings);
  }
  for (const n of area) if (isSea(n)) sea.add(n.id); else want.set(n.id, n);
  if (area.length) console.log(`${o.all ? 'whole world' : `around ${o.around}, ${o.rings} ring(s)`}: ${area.length} regions, ${sea.size} sea`);

  fs.mkdirSync(o.out, { recursive: true });
  const indexFile = path.join(o.out, 'index.json');
  const before = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : {};
  const regions = before.regions || {};
  // The vegetation layers (scripts/bake-far-vegetation.js) are kept in the index; tiles baked
  // again here are FTT1 (no vegetation) until that script runs again.
  const vegetation = before.vegetation;
  // Written after every map (temp file + rename), so a stopped run keeps
  // everything baked so far.
  const writeIndex = () => {
    const sorted = Object.fromEntries(Object.entries(regions).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
    const index = {
      format: vegetation ? 'FTT2' : 'FTT1', spacing: SPACING, n: N,
      compression: o.deflate ? 'deflate' : 'none',
      zUnit: 'game', zPerMetre: 16,
      colour: { source: 'map material table', elevationSet: ELV, shade: SHADE },
      ...(vegetation ? { vegetation } : {}),
      regions: sorted,
    };
    fs.writeFileSync(indexFile + '.tmp', JSON.stringify(index, null, 1) + '\n');
    // Windows refuses the rename (EPERM/EBUSY) while something else has the
    // file open for a moment (a reader, the indexer, a virus scan): retry.
    for (let attempt = 0; ; attempt++) {
      try { fs.renameSync(indexFile + '.tmp', indexFile); break; }
      catch (e) {
        if (attempt >= 20 || !/^(EPERM|EBUSY|EACCES)$/.test(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * (attempt + 1));
      }
    }
    return Object.keys(sorted).length;
  };
  const r3 = v => Math.round(v * 1000) / 1000;
  for (const id of sea) {
    if (regions[id] && !regions[id].sea) continue;
    const n = byId.get(id), [cx, cy] = centre(n);
    regions[id] = { q: n.coord[0], r: n.coord[1], cx: r3(cx), cy: r3(cy), sea: true, name: n.name, biome: n.biome };
  }

  // A region is up to date when it already has a tile from the same map (the
  // map file name, a content hash for most maps; and the file's SHA-1 when the
  // map is here and the index has one).
  const upToDate = n => {
    const e = regions[n.id];
    if (o.rebake || !e || e.sea || e.map !== mapName(n) || !fs.existsSync(path.join(o.out, n.id + '.bin'))) return false;
    const f = fileOf(n);
    return !(f && e.mapSha1 && sha1(f) !== e.mapSha1);
  };
  // Group by map: a map shared by several regions is fetched once.
  const byMap = new Map();
  let skipped = 0;
  for (const [, n] of [...want].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (upToDate(n)) { skipped++; continue; }
    if (!byMap.has(n.map_rel)) byMap.set(n.map_rel, []);
    byMap.get(n.map_rel).push(n);
  }
  // local maps first, then the downloads
  const jobs = [...byMap].sort(([a], [b]) => (local.has(path.posix.basename(a)) ? 0 : 1) - (local.has(path.posix.basename(b)) ? 0 : 1));
  const toFetch = jobs.filter(([m]) => !local.has(path.posix.basename(m))).length;
  console.log(`${want.size} land/coast regions wanted, ${skipped} already baked from the same map; ${jobs.length} map(s) to bake, ${toFetch} to download${o.deleteAfter ? ' (deleted after baking)' : ''}`);

  let bytes = 0, done = 0, fetched = 0, failedRun = 0, stopped = null;
  const t0 = Date.now();
  for (const [rel, ns] of jobs) {
    const name = path.posix.basename(rel);
    let file = local.get(name), downloaded = false;
    if (!file) {
      if (!o.download) { missing.push(...ns.map(n => n.id)); continue; }
      const dest = path.join(o.cache, name);
      if (fetched) await pause(o.pauseMs);
      fetched++;
      console.log(`[${fetched}/${toFetch}] downloading ${ns.map(n => n.id).join(', ')} (${ns[0].name}) ${name}`);
      for (let attempt = 0; attempt < 4 && !file; attempt++) {
        try { await get(GAME + rel, dest); readMap(dest); file = dest; downloaded = true; }
        catch (e) {
          console.log('  failed: ' + e.message);
          try { fs.unlinkSync(dest); } catch {} try { fs.unlinkSync(dest + '.part'); } catch {}
          if (REFUSED.test(e.message)) { stopped = e.message; break; }
          if (attempt < 3) await pause(10000 * 3 ** attempt);
        }
      }
      if (stopped) { missing.push(...ns.map(n => n.id)); break; }
      if (!file) {
        missing.push(...ns.map(n => n.id));
        if (++failedRun >= 5) { stopped = '5 maps in a row failed to download'; break; }
        continue;
      }
      failedRun = 0;
    }
    try {
      const t = bakeRegion(file), hash = sha1(file);
      for (const n of ns) {
        const [cx, cy] = centre(n), raw = encode(t, cx, cy), out = o.deflate ? zlib.deflateSync(raw, { level: 9 }) : raw;
        fs.writeFileSync(path.join(o.out, n.id + '.bin'), out);
        bytes += out.length; done++;
        regions[n.id] = { q: n.coord[0], r: n.coord[1], cx: r3(cx), cy: r3(cy), hMin: t.hMin, hMax: t.hMax,
          hexMin: t.hexMin, hexMax: t.hexMax, name: n.name, biome: n.biome, map: name, mapSha1: hash };
      }
    } catch (e) { console.log(`  ${name}: ${e.message}`); missing.push(...ns.map(n => n.id)); }
    if (downloaded && o.deleteAfter) { try { fs.unlinkSync(file); } catch {} local.delete(name); }
    writeIndex();
  }
  const listed = writeIndex();
  console.log(`baked ${done} tile(s), ${(bytes / 1048576).toFixed(2)} MB, ${fetched} download(s), in ${((Date.now() - t0) / 1000).toFixed(1)} s; index lists ${listed} regions`);
  if (stopped) { console.log('STOPPED: ' + stopped + ' (run again later to resume)'); process.exitCode = 2; }
  if (missing.length) { console.log('not baked: ' + missing.join(', ')); process.exitCode = process.exitCode || 1; }
  if (done && vegetation) console.log('tiles baked now have no vegetation layers: run node scripts/bake-far-vegetation.js');
}

module.exports = { readMap, heightAt, bakeRegion, encode, centre, N, SPACING };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
