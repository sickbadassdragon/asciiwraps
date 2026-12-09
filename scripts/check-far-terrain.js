'use strict';
/* Checks the far-terrain tiles (builtin-mods/far-terrain/tiles) and can draw
   them.

     node scripts/check-far-terrain.js [--tiles <dir>] [--wiki terrain.json]
                                       [--png out.png --around <id> --rings N]

   - every tile: header (magic, N, centre and height range as in index.json),
     size, and a region of the index without a tile only when it is sea;
   - seams: each pair of neighbouring tiles is compared on its overlap (the
     288 m both maps share beyond the hex sides). East-west neighbours sit a
     whole number of grid steps apart, so their points coincide and are
     compared exactly; the others are 79.67 steps apart in y and are compared
     through bilinear interpolation of the neighbour's grid;
   - --wiki: the per-region [min, max] heights of the wiki's terrain.json
     (metres) against the baked heights inside the hex (game units / 16);
   - --png: a shaded relief of the regions around <id> at 16 m per pixel,
     north up, each tile drawn inside its own hex (sea and missing regions
     dark blue / black).

   scripts\ is not part of the released app. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const HW = 1472, HH = HW * Math.sqrt(3) / 2;

function args(argv) {
  const o = { tiles: path.join(ROOT, 'builtin-mods', 'far-terrain', 'tiles'), wiki: null, png: null, around: null, rings: 2 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === '--tiles') o.tiles = path.resolve(v());
    else if (a === '--wiki') o.wiki = path.resolve(v());
    else if (a === '--png') o.png = path.resolve(v());
    else if (a === '--around') o.around = v();
    else if (a === '--rings') o.rings = Number(v());
    else throw Error('unknown argument ' + a);
  }
  return o;
}

// Reads a tile the way a browser would: inflate when it does not start with
// the magic, then parse.
function readTile(file) {
  let b = fs.readFileSync(file);
  const magic = () => b.toString('latin1', 0, 4);
  if (magic() !== 'FTT1' && magic() !== 'FTT2') b = zlib.inflateSync(b);
  if (magic() !== 'FTT1' && magic() !== 'FTT2') throw Error(file + ': bad magic');
  const n = b.readUInt16LE(4);
  // FTT2: the vegetation layers (u8 each, count at offset 6) follow the colours.
  const want = 24 + n * n * 5 + (magic() === 'FTT2' ? b.readUInt16LE(6) * n * n : 0);
  if (b.length !== want) throw Error(file + `: ${b.length} bytes, expected ${want}`);
  const t = { n, cx: b.readFloatLE(8), cy: b.readFloatLE(12), hMin: b.readFloatLE(16), hMax: b.readFloatLE(20) };
  t.h = new Float64Array(n * n);
  for (let k = 0; k < n * n; k++) t.h[k] = t.hMin + b.readUInt16LE(24 + k * 2) / 65535 * (t.hMax - t.hMin);
  t.rgb = b.subarray(24 + n * n * 2, 24 + n * n * 5);
  return t;
}
// Height of tile t at world (X, Y), bilinear; NaN outside its square.
function sample(t, X, Y, spacing) {
  const fx = (X - t.cx + 1024) / spacing, fy = (Y - t.cy + 1024) / spacing, n = t.n;
  if (fx < 0 || fy < 0 || fx > n - 1 || fy > n - 1) return NaN;
  const i = Math.min(n - 2, Math.floor(fx)), j = Math.min(n - 2, Math.floor(fy)), u = fx - i, v = fy - j;
  const h = (a, c) => t.h[c * n + a];
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}
function hexAt(X, Y) {
  const r = -Y / HH, q = X / HW - r / 2, s = -q - r;
  let rq = Math.round(q), rr = Math.round(r), rs = Math.round(s);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  return [rq, rr];
}
function writePng(file, W, H, px) {
  const rows = [];
  for (let y = 0; y < H; y++) { const r = Buffer.alloc(1 + W * 3); px.copy(r, 1, y * W * 3, (y + 1) * W * 3); rows.push(r); }
  const table = []; for (let k = 0; k < 256; k++) { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[k] = c >>> 0; }
  const crc = buf => { let c = ~0; for (const x of buf) c = table[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]));
}
const pct = (a, f) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };

function main() {
  const o = args(process.argv.slice(2));
  const index = JSON.parse(fs.readFileSync(path.join(o.tiles, 'index.json'), 'utf8'));
  const Z = index.zPerMetre || 1, S = index.spacing;
  const tiles = {}, problems = [];
  let bytes = 0;
  for (const [id, e] of Object.entries(index.regions)) {
    const f = path.join(o.tiles, id + '.bin');
    if (e.sea) { if (fs.existsSync(f)) problems.push(id + ': sea region with a tile'); continue; }
    if (!fs.existsSync(f)) { problems.push(id + ': no tile'); continue; }
    bytes += fs.statSync(f).size;
    const t = tiles[id] = readTile(f);
    if (t.n !== index.n) problems.push(id + ': n ' + t.n);
    if (Math.abs(t.cx - e.cx) > 0.01 || Math.abs(t.cy - e.cy) > 0.01) problems.push(id + ': centre differs from index');
    if (Math.abs(t.cx - HW * (e.q + e.r / 2)) > 0.01 || Math.abs(t.cy + HH * e.r) > 0.01) problems.push(id + ': centre is not the hex centre');
    if (Math.abs(t.hMin - e.hMin) > 1e-3 * Math.max(1, Math.abs(e.hMin)) || Math.abs(t.hMax - e.hMax) > 1e-3 * Math.max(1, Math.abs(e.hMax))) problems.push(id + ': height range differs from index');
  }
  const ids = Object.keys(tiles);
  console.log(`${ids.length} tiles, ${(bytes / 1048576).toFixed(2)} MB; ${Object.values(index.regions).filter(e => e.sea).length} sea regions`);

  // seams
  const byQR = new Map(Object.entries(index.regions).map(([id, e]) => [e.q + ',' + e.r, id]));
  const seam = { exact: [], interp: [], edge: [] }, worst = [];
  for (const a of ids) {
    const ea = index.regions[a];
    for (const [dq, dr] of [[1, 0], [0, 1], [-1, 1]]) {
      const b = byQR.get((ea.q + dq) + ',' + (ea.r + dr));
      if (!b || !tiles[b]) continue;
      const A = tiles[a], B = tiles[b], d = [];
      for (let j = 0; j < A.n; j++) for (let i = 0; i < A.n; i++) {
        const X = A.cx - 1024 + i * S, Y = A.cy - 1024 + j * S, hb = sample(B, X, Y, S);
        if (!Number.isFinite(hb)) continue;
        d.push(Math.abs(A.h[j * A.n + i] - hb) / Z);
        // within 32 m of the shared hex side (where the two regions meet)
        const mx = (A.cx + B.cx) / 2, my = (A.cy + B.cy) / 2, ux = (B.cx - A.cx) / HW, uy = (B.cy - A.cy) / HW;
        if (Math.abs((X - mx) * ux + (Y - my) * uy) <= 32 && Math.abs((X - mx) * -uy + (Y - my) * ux) <= 425) seam.edge.push(d[d.length - 1]);
      }
      const kind = dr === 0 ? 'exact' : 'interp', mean = d.reduce((s, x) => s + x, 0) / d.length;
      seam[kind].push(...d);
      worst.push([mean, `${a}|${b}`, kind, d.length, pct(d, 0.95)]);
    }
  }
  for (const k of ['exact', 'interp', 'edge']) {
    const d = seam[k]; if (!d.length) continue;
    console.log(`seams (${{ exact: 'east-west, points coincide', interp: 'diagonal, bilinear', edge: 'all pairs, within 32 m of the shared hex side' }[k]}): ${d.length} points, |dh| mean ${(d.reduce((s, x) => s + x, 0) / d.length).toFixed(3)} m, median ${pct(d, 0.5).toFixed(3)} m, p95 ${pct(d, 0.95).toFixed(3)} m, p99 ${pct(d, 0.99).toFixed(3)} m, within 0.5 m ${(100 * d.filter(x => x <= 0.5).length / d.length).toFixed(1)}%`);
  }
  worst.sort((x, y) => y[0] - x[0]);
  console.log('worst pairs (mean m, pair, kind, points, p95 m):', worst.slice(0, 5).map(w => `${w[1]} ${w[2]} ${w[0].toFixed(2)} (p95 ${w[4].toFixed(2)})`).join('; '));

  if (o.wiki) {
    const wiki = JSON.parse(fs.readFileSync(o.wiki, 'utf8')).heights, dl = [], dh = [], rows = [];
    for (const id of ids) {
      const w = wiki[id], e = index.regions[id]; if (!w) continue;
      dl.push(e.hexMin / Z - w[0]); dh.push(e.hexMax / Z - w[1]);
      rows.push(`${id} baked ${(e.hexMin / Z).toFixed(1)}-${(e.hexMax / Z).toFixed(1)} wiki ${w[0]}-${w[1]}`);
    }
    const abs = a => a.map(Math.abs);
    console.log(`wiki heights: ${dl.length} regions; |min diff| median ${pct(abs(dl), 0.5).toFixed(2)} m, p90 ${pct(abs(dl), 0.9).toFixed(2)} m; |max diff| median ${pct(abs(dh), 0.5).toFixed(2)} m, p90 ${pct(abs(dh), 0.9).toFixed(2)} m`);
    for (const id of ['explore-p19-m12', 'explore-p20-m12']) { const r = rows.find(s => s.startsWith(id + ' ')); if (r) console.log('  ' + r); }
  }

  if (o.png) {
    const home = index.regions[o.around];
    if (!home) throw Error('--around: no region ' + o.around + ' in the index');
    const R = o.rings, ext = (R + 1) * HW, W = Math.ceil(2 * ext / S), H = W, px = Buffer.alloc(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const X = home.cx - ext + x * S, Y = home.cy + ext - y * S, [q, r] = hexAt(X, Y), id = byQR.get(q + ',' + r), t = id && tiles[id], k = (y * W + x) * 3;
      if (!t) { const e = id && index.regions[id]; px[k] = e && e.sea ? 20 : 0; px[k + 1] = e && e.sea ? 40 : 0; px[k + 2] = e && e.sea ? 90 : 0; continue; }
      const fx = Math.round((X - t.cx + 1024) / S), fy = Math.round((Y - t.cy + 1024) / S), c = (fy * t.n + fx) * 3;
      // light from the north-west
      const gx = (sample(t, X + S, Y, S) - sample(t, X - S, Y, S)) / Z / (2 * S), gy = (sample(t, X, Y + S, S) - sample(t, X, Y - S, S)) / Z / (2 * S);
      const shade = Number.isFinite(gx + gy) ? Math.max(0.35, Math.min(1.3, 1 + (-gx + gy) * 1.5)) : 1;
      for (let ch = 0; ch < 3; ch++) px[k + ch] = Math.min(255, Math.round(t.rgb[c + ch] * shade));
    }
    writePng(o.png, W, H, px);
    console.log(`wrote ${o.png} (${W} x ${H}, 16 m per pixel, north up, top-left at world ${(home.cx - ext).toFixed(0)}, ${(home.cy + ext).toFixed(0)})`);
  }
  if (problems.length) { console.log('problems:\n  ' + problems.join('\n  ')); process.exitCode = 1; }
}

module.exports = { readTile, sample };
if (require.main === module) main();
