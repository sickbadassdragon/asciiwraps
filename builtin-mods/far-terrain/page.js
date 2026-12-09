/* far-terrain (Telescope: far terrain): the page half. Runs in the game's
   own page while the mod is on; patches.json calls draw() from the GPU mesh
   pass (browserlands/gpu-renderer.js pass(), after the buildings and trees).

   While the telescope (F8) is up, the game draws its world to the edge of the
   region the player is in, and sky beyond it. This draws the land of the
   regions around it, from low-detail tiles that ship with the mod
   (tiles/<region>.bin, read through the app: asciiwraps-theme://mod/...),
   into the same samples a building's faces go into, with the same depth rule.
   The engine then does the rest as for any building: glyphs, haze, light and
   whatever stands in front. Terrain only: no buildings, trees or creatures.

   Work split:
   - A Web Worker (made here from a Blob) reads the tiles, cuts each to its
     own hexagon and builds one vertex and index list for the regions around
     the player's region (16 m grid next door, 32 m and 64 m further out), in
     the current region's own coordinates. Built once per region, kept for
     the last three regions; the tiles stay cached in the worker.
   - Per mesh pass, with the telescope up and the list ready, the main thread
     reads the projection from the pass's own frame record (see projection()),
     sets a few uniforms and makes one draw call. With the telescope down it
     returns at once: a check of one DOM property.
   - Idle time, not frames: the shader is compiled and linked when the
     browser is idle after the first mesh pass (in parallel where the driver
     offers KHR_parallel_shader_compile), and each finished land is uploaded
     when idle after the worker sends it. The first telescope frame then only
     calibrates (below) and draws.
   - Camera still: the engine keeps its last frame and runs no mesh pass, and
     lake-mesh-memo hands lake passes their kept results, so land that became
     ready after the telescope went up would wait for the camera to move.
     Once per finished land (and when the mod stops) with the telescope up,
     window.__asciiwrapsFarTerrainRedraw (patches.json "far-terrain-still")
     asks the engine for one fresh frame and empties the memo. Never per frame.

   The projection: the engine gives the GPU pass each building's own matrix
   (the camera's projection times the building's placement), not the camera's.
   A building turned only about the vertical axis, at one scale (every tree),
   gives the camera's rows exactly; the placement's position is unknown, so
   the camera's position along its line of sight fixes the rest. That
   position is the camera's pose (readCameraPoseSafe) moved back K metres
   against the view direction. K = 116 was measured in the telescope (Dec 9,
   pitch 8 to 16, two yaws, matching 600 ground points of the engine's own
   GPU terrain to GetTerrainHeightAt to 0.6 m); calibrate() checks it again
   once per telescope session when the pass has GPU terrain records.

   window.__asciiwrapsFarTerrain: { draw, stop, stats, error }.
   Off (offKey farTerrain): the patched pass does not call draw at all. */
(() => {
  'use strict';
  if (window.__asciiwrapsFarTerrain) return;

  const TILE_BASE = 'asciiwraps-theme://mod/far-terrain/tiles/';
  const K_DEFAULT = 116;
  const stats = { draws: 0, builds: 0, buildMs: 0, tris: 0, regions: 0, k: K_DEFAULT, calibrated: false, skipped: 0, zone: '', redraws: 0, idleUploads: 0 };
  const state = { mask: null, worker: null, asked: '', ready: null, readyFor: '', gl: null, depth: null, glData: null, glFailed: false,
    idle: false, wantRedraw: false, k: K_DEFAULT, calibratedFor: '', telescopeWas: false };

  // ---------------------------------------------------------------- worker
  function workerMain() {
    const HEX = 736, SKIRT = 24, N = 129, SPACING = 16, HALF = 1024;
    const WATER_RGB = [64, 116, 150];
    let index = null;
    const tiles = new Map();   // id -> tile or null (missing)
    const built = new Map();   // zone -> result (last three)
    const parseId = id => { const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(id); return m ? { q: (m[1] === 'm' ? -1 : 1) * +m[2], r: (m[3] === 'm' ? -1 : 1) * +m[4] } : null; };
    const idOf = (q, r) => 'explore-' + (q < 0 ? 'm' : 'p') + Math.abs(q) + '-' + (r < 0 ? 'm' : 'p') + Math.abs(r);
    const centreOf = (id, q, r) => { const e = index && index.regions[id]; return e && Number.isFinite(e.cx) ? [e.cx, e.cy] : [1472 * (q + r / 2), -1472 * Math.sqrt(3) / 2 * r]; };
    async function bytesOf(res) {
      const raw = new Uint8Array(await res.arrayBuffer());
      if (raw[0] === 0x46 && raw[1] === 0x54 && raw[2] === 0x54 && raw[3] === 0x31) return raw.buffer;   // "FTT1": stored raw
      return await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
    }
    async function tile(base, id) {
      if (tiles.has(id)) return tiles.get(id);
      let t = null;
      try {
        const res = await fetch(base + id + '.bin');
        if (res.ok) {
          const buf = await bytesOf(res), dv = new DataView(buf);
          const n = dv.getUint16(4, true);
          if (n === N && buf.byteLength >= 24 + 5 * n * n) {
            const hMin = dv.getFloat32(16, true), hMax = dv.getFloat32(20, true);
            t = { cx: dv.getFloat32(8, true), cy: dv.getFloat32(12, true), hMin, hMax,
              h: new Uint16Array(buf.slice(24, 24 + 2 * n * n)), rgb: new Uint8Array(buf, 24 + 2 * n * n, 3 * n * n) };
          }
        }
      } catch (e) { t = null; }
      tiles.set(id, t);
      return t;
    }
    // Inside a pointy-top hexagon of inradius r around (0, 0)?
    const inHex = (x, y, r) => Math.abs(x) <= r && Math.abs(0.5 * x + 0.8660254 * y) <= r && Math.abs(-0.5 * x + 0.8660254 * y) <= r;
    async function build(msg) {
      const t0 = performance.now();
      if (!index) {
        const res = await fetch(msg.base + 'index.json');
        index = res.ok ? await res.json() : { regions: {} };
      }
      const here = parseId(msg.zone);
      if (!here) return { zone: msg.zone, empty: true };
      const [ccx, ccy] = centreOf(msg.zone, here.q, here.r);
      const sea = msg.sea;
      const verts = [], idx = [];   // verts: x, y, z, rgb packed, normal packed
      let vcount = 0, regions = 0;
      const pos = [], col = [], nrm = [];
      for (let ring = 1; ring <= 3; ring++) {
        const step = ring === 1 ? 1 : ring === 2 ? 2 : 4;
        for (let dq = -ring; dq <= ring; dq++) for (let dr = -ring; dr <= ring; dr++) {
          if (Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) !== ring) continue;
          const id = idOf(here.q + dq, here.r + dr), entry = index.regions[id];
          if (!entry) continue;
          const [tcx, tcy] = centreOf(id, here.q + dq, here.r + dr);
          const ox = tcx - ccx, oy = tcy - ccy;
          const t = entry.sea ? null : await tile(msg.base, id);
          if (!entry.sea && !t) continue;
          regions++;
          const cells = (N - 1) / step, side = cells + 1;
          const map = new Int32Array(side * side).fill(-1);
          const heightAt = (i, j) => (t ? t.hMin + t.h[j * N + i] / 65535 * (t.hMax - t.hMin) : sea);
          const vertex = (a, b) => {
            const k = b * side + a;
            if (map[k] >= 0) return map[k];
            const i = a * step, j = b * step;
            const lx = -HALF + SPACING * i, ly = -HALF + SPACING * j;
            let z = heightAt(i, j), r = WATER_RGB[0], g = WATER_RGB[1], bl = WATER_RGB[2], water = z < sea;
            if (t && !water) { const c = (j * N + i) * 3; r = t.rgb[c]; g = t.rgb[c + 1]; bl = t.rgb[c + 2]; }
            // Normal from the neighbours (z in game units, 16 to the metre).
            let nx = 0, ny = 0, nz = 1;
            if (t && !water) {
              const i0 = Math.max(0, i - step), i1 = Math.min(N - 1, i + step), j0 = Math.max(0, j - step), j1 = Math.min(N - 1, j + step);
              const dzdx = (Math.max(heightAt(i1, j), sea) - Math.max(heightAt(i0, j), sea)) / 16 / ((i1 - i0) * SPACING);
              const dzdy = (Math.max(heightAt(i, j1), sea) - Math.max(heightAt(i, j0), sea)) / 16 / ((j1 - j0) * SPACING);
              const l = Math.hypot(dzdx, dzdy, 1); nx = -dzdx / l; ny = -dzdy / l; nz = 1 / l;
            }
            pos.push(ox + lx, oy + ly, water ? sea : z);
            col.push(r, g, bl, 255);
            nrm.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127), 0);
            return (map[k] = vcount++);
          };
          for (let b = 0; b < cells; b++) for (let a = 0; a < cells; a++) {
            const mx = -HALF + SPACING * step * (a + 0.5), my = -HALF + SPACING * step * (b + 0.5);
            if (!inHex(mx, my, HEX + SKIRT + SPACING * step * 0.5)) continue;
            const v00 = vertex(a, b), v10 = vertex(a + 1, b), v01 = vertex(a, b + 1), v11 = vertex(a + 1, b + 1);
            idx.push(v00, v10, v11, v00, v11, v01);
          }
        }
      }
      // Interleaved: 3 floats, 4 colour bytes, 4 normal bytes = 20 bytes.
      const out = new ArrayBuffer(vcount * 20), f = new Float32Array(out), u = new Uint8Array(out), s = new Int8Array(out);
      for (let v = 0; v < vcount; v++) {
        f[v * 5] = pos[v * 3]; f[v * 5 + 1] = pos[v * 3 + 1]; f[v * 5 + 2] = pos[v * 3 + 2];
        for (let c = 0; c < 4; c++) { u[v * 20 + 12 + c] = col[v * 4 + c]; s[v * 20 + 16 + c] = nrm[v * 4 + c]; }
      }
      const indices = new Uint32Array(idx);
      return { zone: msg.zone, vertices: out, indices, count: indices.length, regions, ms: performance.now() - t0 };
    }
    self.onmessage = async e => {
      const msg = e.data;
      if (!msg || msg.type !== 'build') return;
      try {
        let res = built.get(msg.zone);
        if (!res || res.sea !== msg.sea) {
          res = await build(msg); res.sea = msg.sea;
          built.set(msg.zone, res);
          while (built.size > 3) built.delete(built.keys().next().value);
        }
        // A copy goes to the page; the kept one stays here for the next visit.
        self.postMessage({ type: 'built', zone: res.zone, vertices: res.vertices ? res.vertices.slice(0) : null, indices: res.indices ? res.indices.slice() : null, count: res.count || 0, regions: res.regions || 0, ms: res.ms || 0 });
      } catch (err) {
        self.postMessage({ type: 'error', zone: msg.zone, message: String(err && err.message || err) });
      }
    };
  }

  function worker() {
    if (state.worker) return state.worker;
    const url = URL.createObjectURL(new Blob(['(' + workerMain.toString() + ')()'], { type: 'text/javascript' }));
    const w = state.worker = new Worker(url, { name: 'asciiwraps-far-terrain' });
    URL.revokeObjectURL(url);
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'built') {
        if (m.zone !== state.asked) return;
        state.ready = m.vertices && m.count ? m : null;
        state.readyFor = m.zone;
        stats.builds++; stats.buildMs = Math.round(m.ms); stats.tris = m.count / 3; stats.regions = m.regions;
        // Upload when idle, then (telescope up) one fresh frame so it shows with the camera still.
        if (state.ready) { state.wantRedraw = true; idle(); }
      } else if (m.type === 'error') { api.error = 'worker: ' + m.message; state.readyFor = m.zone; state.ready = null; }
    };
    w.onerror = e => { api.error = 'worker: ' + (e.message || 'failed'); };
    return w;
  }
  function seaLevel() {
    try { const v = typeof window.BrowserlandsBaseWaterLevel === 'function' ? Number(window.BrowserlandsBaseWaterLevel()) : NaN; if (v > 0 && v < 4000) return v; } catch {}
    return 440;
  }
  function ask(zone) {
    if (state.asked === zone) return;
    state.asked = zone; state.ready = null; state.readyFor = '';
    worker().postMessage({ type: 'build', zone, base: TILE_BASE, sea: seaLevel() });
  }

  // ---------------------------------------------------------------- telescope
  function telescopeUp() {
    let m = state.mask;
    if (!m || !m.isConnected) m = state.mask = document.getElementById('camera-telescope-mask');
    return !!m && m.hidden === false;
  }

  // ---------------------------------------------------------------- projection
  // The camera's rows from one building's matrix rows (see the top). Returns
  // { P0: [x, y, w], P1: [x, y, z, w], D: [x, y, w] } with
  //   sample x = ofx + (P0 . (x, y, 1) - ofx) / dist, dist = D . (x, y, 1)
  //   sample y = ofy + (P1 . (x, y, z, 1) - ofy) / dist,  height = z.
  const DRAW_WORDS = 29;
  function projection(i32, u32, f32, f, k) {
    const count = i32[f + 6], base = u32[f + 7] >> 2;
    const ofx = f32[f + 20];
    for (let d = 0, tries = 0; d < count && tries < 64; d++) {
      if (!u32[base + d * DRAW_WORDS]) continue;
      tries++;
      const v = base + d * DRAW_WORDS + 1;
      // r0..r2 (words 16..26): [a, b, 0], [-b, a, 0], [0, 0, 16 s] with s = |(a, b)|.
      const a = f32[v + 16], b = f32[v + 17], s = Math.hypot(a, b);
      if (!(s > 1e-6) || f32[v + 18] !== 0 || f32[v + 22] !== 0 || f32[v + 24] !== 0 || f32[v + 25] !== 0) continue;
      if (Math.abs(f32[v + 20] + b) > 1e-5 * s || Math.abs(f32[v + 21] - a) > 1e-5 * s || Math.abs(f32[v + 26] - 16 * s) > 1e-4 * s) continue;
      if (f32[v + 2] !== 0 || f32[v + 14] !== 0) continue;
      // Row P times L (rows r0 = [a, b], r1 = [-b, a]): m = [P_x a - P_y b, P_x b + P_y a] -> P from m.
      const det = a * a + b * b;
      const un = (mx, my) => [(mx * a + my * b) / det, (my * a - mx * b) / det];
      const P0 = un(f32[v], f32[v + 1]), P1 = un(f32[v + 4], f32[v + 5]), D = un(f32[v + 12], f32[v + 13]);
      const P1z = f32[v + 6] / f32[v + 26];
      const len = Math.hypot(D[0], D[1]);
      if (!(len > 0)) continue;
      const pose = window.readCameraPoseSafe ? window.readCameraPoseSafe() : null;
      if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return null;
      const ex = pose.x - k * D[0] / len, ey = pose.y - k * D[1] / len;
      const Dw = -(D[0] * ex + D[1] * ey), P0w = ofx - (P0[0] * ex + P0[1] * ey);
      // This building's position from its own rows, then the last offset.
      const mw0 = f32[v + 3] - P0w, mwd = f32[v + 15] - Dw, dd = P0[0] * D[1] - P0[1] * D[0];
      const tx = (mw0 * D[1] - P0[1] * mwd) / dd, ty = (P0[0] * mwd - mw0 * D[0]) / dd, tz = f32[v + 11];
      const P1w = f32[v + 7] - (P1[0] * tx + P1[1] * ty + P1z * tz);
      return { P0: [P0[0], P0[1], P0w], P1: [P1[0], P1[1], P1z, P1w], D: [D[0], D[1], Dw], fwd: [D[0] / len, D[1] / len] };
    }
    return null;
  }
  // Once per telescope session: the pass's GPU terrain records are ground
  // points the engine projected itself; back-projected with a camera K metres
  // behind the pose, they must lie on the ground (GetTerrainHeightAt). Keeps
  // the K with the best fit, if clearly good; else K stays as it was.
  function calibrate(i32, u32, f32, f) {
    const tris = i32[f + 25];
    const H = typeof window.GetTerrainHeightAt === 'function' ? window.GetTerrainHeightAt : Module._AK_GetTerrainHeightAt;
    if (!(tris > 64) || typeof H !== 'function') return false;
    const w = i32[f], h = i32[f + 1], ofx = f32[f + 20], ofy = f32[f + 21];
    const tt = u32[f + 26] >> 2, pts = [];
    for (let i = 0; i < tris && pts.length < 240; i += Math.max(1, Math.floor(tris / 240))) {
      const X = i32[tt + i * 12], Y = i32[tt + i * 12 + 1], Z = i32[tt + i * 12 + 2];
      if (X > 0 && X < w && Y > 0 && Y < h) pts.push([X, Y, Z]);
    }
    if (pts.length < 60) return false;
    const score = k => {
      const p = projection(i32, u32, f32, f, k);
      if (!p) return -1;
      let ok = 0;
      for (const [X, Y, Z] of pts) {
        const a1 = p.P0[0] - (X - ofx) * p.D[0], b1 = p.P0[1] - (X - ofx) * p.D[1], r1 = (X - ofx) * p.D[2] - p.P0[2] + ofx;
        const a2 = p.P1[0] - (Y - ofy) * p.D[0], b2 = p.P1[1] - (Y - ofy) * p.D[1], r2 = (Y - ofy) * p.D[2] - p.P1[2] * Z - p.P1[3] + ofy;
        const dd = a1 * b2 - b1 * a2, x = (r1 * b2 - b1 * r2) / dd, y = (a1 * r2 - r1 * a2) / dd;
        if (Math.abs(H(x, y) - Z) < 16) ok++;
      }
      return ok / pts.length;
    };
    let best = state.k, bestScore = score(state.k);
    for (let k = 40; k <= 240; k += 8) { const sc = score(k); if (sc > bestScore) { best = k; bestScore = sc; } }
    for (let k = best - 7; k <= best + 7; k++) { const sc = score(k); if (sc > bestScore) { best = k; bestScore = sc; } }
    if (bestScore >= 0.6) { state.k = best; stats.k = best; stats.calibrated = true; }
    stats.calibrationScore = Math.round(bestScore * 100) / 100;
    return true;
  }

  // ---------------------------------------------------------------- GL
  const VS = `#version 300 es
precision highp float;precision highp int;
in vec3 a_p;in vec4 a_c;in vec4 a_n;
uniform vec2 u_size;uniform vec2 u_ofs;uniform vec3 u_P0;uniform vec4 u_P1;uniform vec3 u_D;
uniform vec4 u_light;uniform vec3 u_sun;
out float v_h;out vec3 v_rgb;out float v_dif;out float v_lit;
void main(){
 float dist=dot(u_D,vec3(a_p.xy,1.0));
 float A=dot(u_P0,vec3(a_p.xy,1.0)),B=dot(u_P1,vec4(a_p,1.0));
 float cx=A-u_ofs.x+u_ofs.x*dist,cy=B-u_ofs.y+u_ofs.y*dist;
 gl_Position=vec4(2.0*cx/u_size.x-dist,2.0*cy/u_size.y-dist,0.0,dist);
 v_h=a_p.z;v_rgb=a_c.rgb*255.0;
 vec3 n=normalize(a_n.xyz);
 // As a mesh face's light in the pass (MESH_VS): diffuse and sun.
 v_dif=clamp(dot(n,u_light.xyz)*(1.0-0.5*u_light.w)+0.5*u_light.w+0.5,0.0,1.0);
 v_lit=clamp((dot(n,u_sun)*0.75+0.25+0.5)*255.0,1.0,255.0);}`;
  const FS = depth => `#version 300 es
precision highp float;precision highp int;
in float v_h;in vec3 v_rgb;in float v_dif;in float v_lit;
out uvec4 o;${depth}
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);
 // gl_FragCoord.w is 1/dist (clip w is dist): the fog depth a mesh face writes.
 uvec3 c=(uvec3(clamp(floor(v_rgb),0.0,255.0))*249u+1014u)>>11u;
 uint dif=uint(v_dif*255.0);
 o=uvec4(c.r|(c.g<<5u)|(c.b<<10u)|(dif<<16u)|(0x09u<<24u),floatBitsToUint(v_h),uint(v_lit),floatBitsToUint(gl_FragCoord.w));
 gl_FragDepth=depthAt(v_h,p.y);}`;

  // Starts the compile and link; finishGl checks them and sets up the rest (it waits if they are not done).
  function setupGl(gl, depth) {
    const g = { prog: gl.createProgram(), sh: [], ready: false, u: {}, vao: gl.createVertexArray(), vbuf: gl.createBuffer(), ibuf: gl.createBuffer(), count: 0, zone: '', depth,
      par: gl.getExtension('KHR_parallel_shader_compile') };
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS(depth)]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src); gl.compileShader(sh);
      gl.attachShader(g.prog, sh); g.sh.push(sh);
    }
    gl.linkProgram(g.prog);
    return g;
  }
  function finishGl(gl, g) {
    const prog = g.prog;
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = g.sh.map(sh => gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? '' : gl.getShaderInfoLog(sh)).join(' ');
      throw Error(log.trim() ? 'far-terrain shader: ' + log : 'far-terrain link: ' + gl.getProgramInfoLog(prog));
    }
    for (const sh of g.sh) gl.deleteShader(sh);
    g.sh = [];
    for (const name of ['u_size', 'u_ofs', 'u_P0', 'u_P1', 'u_D', 'u_light', 'u_sun', 'u_flip']) g.u[name] = gl.getUniformLocation(prog, name);
    gl.bindVertexArray(g.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, g.vbuf);
    const at = name => gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(at('a_p')); gl.vertexAttribPointer(at('a_p'), 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(at('a_c')); gl.vertexAttribPointer(at('a_c'), 4, gl.UNSIGNED_BYTE, true, 20, 12);
    gl.enableVertexAttribArray(at('a_n')); gl.vertexAttribPointer(at('a_n'), 4, gl.BYTE, true, 20, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.ibuf);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    g.ready = true;
  }
  function upload(gl, g, data) {
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, g.vbuf);
    gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindVertexArray(g.vao);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    g.count = data.count; g.zone = data.zone; g.uploaded = data;
  }
  // The program, ready to draw with (made now if idle time has not done it yet), or null after a failure.
  function program(gl) {
    if (state.glFailed) return null;
    try {
      if (!state.glData) state.glData = setupGl(gl, state.depth);
      if (!state.glData.ready) finishGl(gl, state.glData);
      return state.glData;
    } catch (e) { state.glFailed = true; api.error = String(e && e.message || e); return null; }
  }

  // ---------------------------------------------------------------- idle time
  // The pass's context, first seen (telescope up or not): compile the shader when the browser is idle.
  function noteGl(gl, depth) {
    if (state.glData && state.gl && !state.gl.isContextLost()) { try { const g = state.glData; state.gl.deleteBuffer(g.vbuf); state.gl.deleteBuffer(g.ibuf); state.gl.deleteVertexArray(g.vao); state.gl.deleteProgram(g.prog); } catch {} }
    state.gl = gl; state.depth = depth; state.glData = null; state.glFailed = false;
    idle();
  }
  function idle() {
    if (state.idle) return;
    state.idle = true;
    const run = () => { state.idle = false; try { warm(); } catch (e) { api.error = String(e && e.message || e); } };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 250 }); else setTimeout(run, 50);
  }
  // One idle step: start the compile; once the driver says it is done (asked again at a later idle moment, so
  // nothing waits), check it and set up the buffers; upload a finished land; then the one fresh frame.
  function warm() {
    const gl = state.gl;
    if (!gl || gl.isContextLost() || state.glFailed) return;
    if (!state.glData) { state.glData = setupGl(gl, state.depth); idle(); return; }
    const g = state.glData;
    if (!g.ready) {
      if (g.par && !gl.getProgramParameter(g.prog, g.par.COMPLETION_STATUS_KHR)) { idle(); return; }
      if (!program(gl)) return;
    }
    const data = state.ready;
    if (data && g.uploaded !== data) { upload(gl, g, data); stats.idleUploads++; }
    if (state.wantRedraw) {
      state.wantRedraw = false;
      if (data && telescopeUp()) redraw();
    }
  }
  // One fresh frame from the engine (camera still), see the top. Never per frame.
  function redraw() {
    if (typeof window.__asciiwrapsFarTerrainRedraw === 'function' && window.__asciiwrapsFarTerrainRedraw()) stats.redraws++;
  }

  // ---------------------------------------------------------------- draw
  function draw(gl, framePtr, depth) {
    if (state.gl !== gl || state.depth !== depth) noteGl(gl, depth);
    const up = telescopeUp();
    if (!up) { if (state.telescopeWas) { state.telescopeWas = false; } return; }
    if (!state.telescopeWas) state.telescopeWas = true;
    if (window.akZoneTransferActive) return;
    const zone = window.ak_wsState && typeof window.ak_wsState.currentZoneId === 'string' ? window.ak_wsState.currentZoneId : '';
    if (!zone) return;
    stats.zone = zone;
    ask(zone);
    const data = state.ready;
    if (!data || data.zone !== zone) { stats.skipped++; return; }
    const heap = Module.HEAPU8.buffer, i32 = new Int32Array(heap), u32 = new Uint32Array(heap), f32 = new Float32Array(heap);
    const f = framePtr >> 2, w = i32[f], h = i32[f + 1];
    if (!i32[f + 5]) return;   // the telescope view is a perspective one
    const key = w + 'x' + h;
    if (state.calibratedFor !== key && calibrate(i32, u32, f32, f)) state.calibratedFor = key;
    const p = projection(i32, u32, f32, f, state.k);
    if (!p) { stats.skipped++; return; }
    const g = program(gl);
    if (!g) return;
    if (g.uploaded !== data) upload(gl, g, data);
    gl.useProgram(g.prog);
    gl.uniform2f(g.u.u_size, w, h);
    gl.uniform2f(g.u.u_ofs, f32[f + 20], f32[f + 21]);
    gl.uniform3f(g.u.u_P0, p.P0[0], p.P0[1], p.P0[2]);
    gl.uniform4f(g.u.u_P1, p.P1[0], p.P1[1], p.P1[2], p.P1[3]);
    gl.uniform3f(g.u.u_D, p.D[0], p.D[1], p.D[2]);
    gl.uniform4f(g.u.u_light, f32[f + 13], f32[f + 14], f32[f + 15], f32[f + 16]);
    gl.uniform3f(g.u.u_sun, f32[f + 17], f32[f + 18], f32[f + 19]);
    gl.uniform1i(g.u.u_flip, i32[f + 30]);
    gl.bindVertexArray(g.vao);
    gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    stats.draws++;
  }
  function stop() {
    if (state.worker) { try { state.worker.terminate(); } catch {} }
    const shown = !!state.ready && telescopeUp();
    state.worker = null; state.asked = ''; state.ready = null; state.readyFor = ''; state.wantRedraw = false;
    const gl = state.gl, g = state.glData;
    if (gl && g && !gl.isContextLost()) { try { gl.deleteBuffer(g.vbuf); gl.deleteBuffer(g.ibuf); gl.deleteVertexArray(g.vao); gl.deleteProgram(g.prog); } catch {} }
    state.gl = null; state.depth = null; state.glData = null; state.glFailed = false;
    // The far land goes at once, also with the camera still.
    if (shown) redraw();
  }

  const api = window.__asciiwrapsFarTerrain = { draw, stop, stats, error: '' };
})();
