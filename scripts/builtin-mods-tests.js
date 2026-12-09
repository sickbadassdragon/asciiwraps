'use strict';
/* Tests for the bundled mods (builtin-mods\): run by scripts/check.js (npm
   run check), plain node.

   1. Always: every bundled mod parses (format 2, the patches it names),
      ids are unique (mods and patches), every bundled mod that is not
      experimental is in mod-folder.js LEGACY_SETTINGS (and nothing else is),
      no two mods share an off key, and every off key a mod's code checks is
      one of its manifest's offKeys. Every patch of the old built-in list
      (scripts/fixtures/legacy-game-patches.js, a frozen copy of
      src/game-patches.js at 94c596b) is in exactly one bundled mod, with the
      same file and byte-identical edits and append, except the off-key
      renames listed in RENAMES.
   2. With ASCIIWRAPS_CLIENT_DIR set to a folder holding the game's client
      scripts (game_web_app.js and the browserlands scripts, either in a
      browserlands\ subfolder or beside it; never committed: they are the
      game developer's), against those files:
      - every patch's targets are found exactly once;
      - each old patch alone and its mod patch alone give the same text;
      - all mod patches (in the order the app applies them: mod id order,
        each mod's in its own order) and all old patches (in their old
        order) apply, and give the same text apart from the order of the
        appended helpers;
      - no patch's find text occurs in another patch's replace or append for
        the same file (so the new order cannot change what is found).
      - the experimental mods (CHANGESEXPERIMENTAL.md): each of their
        patches alone is found exactly once; all patches of all bundled mods
        together apply, in the app's order, and every patched script still
        parses; no find text of any patch occurs in another's replacement.
      Without it, this part is skipped with a note.
   3. Always: the experimental mods' manifests (off by default, an off key,
      the not-yet-measured and nothing-sent notes), and equivalence tests of
      the helper code they put into the game: on sample inputs, each gives
      the same result as the game's own code (see experimentalEquivalence). */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const format = require('../src/scriptmod-format.js');
const modFolder = require('../src/mod-folder.js');
const engine = require('../src/game-patches.js');
const legacy = require('./fixtures/legacy-game-patches.js');

const ROOT = path.join(__dirname, '..', 'builtin-mods');

// Off keys renamed so that each mod has its own: patch id -> [[old, new]].
// zone-rect checked "timers", which game-menu's menu-refresh also checks; it
// is region-edge-guide's own "zoneRect" now.
const RENAMES = {
  'zone-rect': [['__asciilandsPerfOff.timers', '__asciilandsPerfOff.zoneRect']],
};

const results = { passed: 0, failed: 0, skipped: [] };
function test(name, fn) {
  try { fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }

const renamed = (id, text) => {
  let out = text;
  for (const [a, b] of RENAMES[id] || []) out = out.split(a).join(b);
  return out;
};
// An old patch as its mod has it: the off-key renames applied, no group or match.
const legacyAsMod = p => {
  const out = { id: p.id, file: p.file, edits: p.edits.map(e => ({ find: e.find, replace: renamed(p.id, e.replace) })) };
  if (p.append !== undefined) out.append = renamed(p.id, p.append);
  return out;
};

function bundled() {
  const mods = [];
  for (const id of fs.readdirSync(ROOT, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort()) {
    const info = format.readFolder(path.join(ROOT, id), []);
    mods.push({ id, info });
  }
  return mods;
}

// Off keys a text checks: (o.all || o.key), (off.all || off.hud), and
// __asciilandsPerfOff.key.
function keysChecked(text) {
  const keys = new Set();
  for (const m of text.matchAll(/\.all\s*\|\|\s*[A-Za-z_$][\w$]*\.([A-Za-z]\w*)/g)) keys.add(m[1]);
  for (const m of text.matchAll(/__asciilandsPerfOff\.([A-Za-z]\w*)/g)) if (m[1] !== 'all') keys.add(m[1]);
  return keys;
}

function run() {
  let mods = [];
  test('every bundled mod parses', () => { mods = bundled(); assert(mods.length >= 13, `only ${mods.length} bundled mods`); });
  const patches = [];                  // in the app's order: mod id order, each mod's in its own
  for (const m of mods) for (const p of m.info.patches || []) patches.push({ ...p, mod: m.id });
  const byId = new Map(patches.map(p => [p.id, p]));

  test('ids are unique and match their folders', () => {
    const seen = new Set();
    for (const m of mods) {
      assert(m.info.manifest.id === m.id, `${m.id}: its manifest says ${m.info.manifest.id}`);
      assert(!seen.has(m.id), `${m.id} twice`);
      seen.add(m.id);
    }
    assert(byId.size === patches.length, 'a patch id is used by two mods');
  });

  // far-terrain adds to what the telescope shows: an Interface mod, not an optimization.
  const NOT_OPTIMIZATIONS = { 'far-terrain': 'Interface' };
  test('bundled manifests: format 2, Game Optimization (far-terrain: Interface), on by default unless experimental', () => {
    for (const { id, info: { manifest: mf } } of mods) {
      assert(mf.format === 2, `${id}: format ${mf.format}`);
      assert(mf.type === (NOT_OPTIMIZATIONS[id] || 'Game Optimization'), `${id}: type ${mf.type}`);
      if (!mf.experimental) assert(mf.defaultEnabled === true, `${id}: not on by default`);
      assert(mf.description && mf.details, `${id}: description and details`);
    }
  });

  test('LEGACY_SETTINGS covers every bundled mod that is not experimental, and nothing else', () => {
    const want = mods.filter(m => !m.info.manifest.experimental).map(m => m.id).sort();
    const have = Object.keys(modFolder.LEGACY_SETTINGS).sort();
    assert(JSON.stringify(want) === JSON.stringify(have), `want ${want.join(',')}\nhave ${have.join(',')}`);
    for (const [id, key] of Object.entries(modFolder.LEGACY_SETTINGS)) {
      assert(key === (id === 'instant-panels' ? 'instantPanels' : 'gamePatches'), `${id} -> ${key}`);
    }
  });

  test('each off key belongs to one mod, and every key a mod checks is its own', () => {
    const owner = new Map();
    for (const { id, info } of mods) {
      const mf = info.manifest;
      for (const k of mf.offKeys) {
        assert(!owner.has(k), `off key ${k}: ${owner.get(k)} and ${id}`);
        owner.set(k, id);
      }
      const texts = [];
      for (const p of info.patches || []) { for (const e of p.edits) texts.push(e.replace); if (p.append) texts.push(p.append); }
      if (mf.page) texts.push(info.scripts[mf.page].toString('utf8'));
      const checked = new Set();
      for (const t of texts) for (const k of keysChecked(t)) checked.add(k);
      for (const k of checked) assert(mf.offKeys.includes(k), `${id} checks "${k}", not in its offKey ${JSON.stringify(mf.offKeys)}`);
      for (const k of mf.offKeys) assert(checked.has(k), `${id}: offKey "${k}" is checked nowhere`);
    }
  });

  test('every old patch is in exactly one mod, byte-identical but for RENAMES', () => {
    const oldIds = legacy.PATCHES.map(p => p.id);
    for (const p of legacy.PATCHES) {
      const n = byId.get(p.id);
      assert(n, `${p.id}: in no bundled mod`);
      assert(n.file === p.file, `${p.id}: file ${n.file} vs ${p.file}`);
      const want = legacyAsMod(p);
      assert(JSON.stringify(n.edits) === JSON.stringify(want.edits), `${p.id}: edits differ`);
      assert(n.append === want.append, `${p.id}: append differs`);
      const strict = JSON.stringify(n.edits) === JSON.stringify(p.edits.map(e => ({ find: e.find, replace: e.replace }))) && n.append === p.append;
      assert(strict === !RENAMES[p.id], `${p.id}: ${strict ? 'listed in RENAMES but unchanged' : 'differs from the old patch'}`);
    }
    // The ported mods hold nothing but old patches and lazy-state (moved in 94c596b itself).
    const extra = patches.filter(p => !mods.find(m => m.id === p.mod).info.manifest.experimental && !oldIds.includes(p.id) && p.id !== 'lazy-state');
    assert(!extra.length, 'patches not in the old list: ' + extra.map(p => p.id).join(', '));
  });

  const experimental = mods.filter(m => m.info.manifest.experimental);
  test('experimental mods: the nine planned fixes, lake-mesh-memo and far-terrain, on by default, each with its own off key and notes', () => {
    const want = ['auto-half-resolution', 'character-uploads', 'combat-calls', 'effect-overlay', 'far-terrain', 'gc-savings',
      'lake-mesh-memo', 'mesh-cache', 'pose-calls', 'preset-density', 'readback-copy'];
    assert(JSON.stringify(experimental.map(m => m.id)) === JSON.stringify(want), 'experimental: ' + experimental.map(m => m.id).join(','));
    for (const { id, info: { manifest: mf, patches: list } } of experimental) {
      assert(mf.defaultEnabled === true, `${id}: not on by default`);
      assert(mf.offKeys.length > 0, `${id}: no offKey`);
      assert((list || []).length > 0, `${id}: no patches`);
      // far-terrain was tried in the world (its CHANGESEXPERIMENTAL entry has the numbers).
      if (id !== 'far-terrain') assert(/Not yet measured in the world\./.test(mf.details), `${id}: details must say it is not yet measured in the world`);
      assert(/Nothing that is sent to the game's server changes\./.test(mf.details), `${id}: details must say nothing sent to the server changes`);
      assert(/Evidence/.test(mf.details), `${id}: details must give the evidence level`);
    }
  });
  experimentalEquivalence(test);

  // ---------------------------------------------------------------- the live client
  const dir = process.env.ASCIIWRAPS_CLIENT_DIR;
  if (!dir) {
    results.skipped.push('live client part (set ASCIIWRAPS_CLIENT_DIR to a folder with the game\'s client scripts)');
    return results;
  }
  const cache = new Map();
  const read = file => {
    if (!cache.has(file)) {
      const candidates = [path.join(dir, file)];
      if (file.startsWith('browserlands/')) candidates.push(path.join(dir, path.basename(file)));
      const hit = candidates.find(f => fs.existsSync(f));
      cache.set(file, hit ? fs.readFileSync(hit, 'utf8') : null);
    }
    return cache.get(file);
  };
  // Only the patches of mods that are not experimental, and the old list's lazy-state counterpart.
  const ported = patches.filter(p => !mods.find(m => m.id === p.mod).info.manifest.experimental);
  const files = [...new Set(ported.map(p => p.file))];

  test('the client scripts are there', () => {
    const missing = files.filter(f => read(f) === null);
    assert(!missing.length, 'missing in ASCIIWRAPS_CLIENT_DIR: ' + missing.join(', '));
  });

  for (const p of legacy.PATCHES) {
    test(`${p.id}: found once, old and mod patch give the same text`, () => {
      const text = read(p.file);
      assert(text !== null, `${p.file} missing`);
      const n = byId.get(p.id);
      const a = engine.apply(legacyAsMod(p), text);
      const b = engine.apply(n, text);
      assert(b.found.every(c => c === 1), `${p.id}: found ${JSON.stringify(b.found)} (${b.note})`);
      assert(a.applied && b.applied, `${p.id}: ${a.note} / ${b.note}`);
      assert(a.text === b.text, `${p.id}: the texts differ`);
      // And the unmapped old patch differs only by the rename.
      const raw = engine.apply(p, text);
      assert(raw.applied && renamed(p.id, raw.text) === b.text, `${p.id}: differs beyond RENAMES`);
    });
  }
  test('lazy-state: found once', () => {
    const p = byId.get('lazy-state');
    const out = engine.apply(p, read(p.file));
    assert(out.applied && out.found.every(c => c === 1), out.note);
  });

  test('all patches together: the same text as the old order, apart from the appended helpers\' order', () => {
    for (const file of files) {
      const text = read(file);
      const mine = ported.filter(p => p.file === file);
      const old = [...legacy.PATCHES.filter(p => p.file === file).map(legacyAsMod), ...mine.filter(p => p.id === 'lazy-state')];
      const a = engine.applyAll(old, text);
      const b = engine.applyAll(mine, text);
      assert(a.results.every(r => r.applied), `${file}, old order: ` + a.results.filter(r => !r.applied).map(r => r.note).join('; '));
      assert(b.results.every(r => r.applied), `${file}, mod order: ` + b.results.filter(r => !r.applied).map(r => r.note).join('; '));
      const strip = (t, list) => { for (const p of list) if (p.append) { assert(t.split(p.append).length === 2, `${p.id}: append not once`); t = t.replace(p.append, ''); } return t; };
      assert(strip(a.text, old) === strip(b.text, mine), `${file}: the edited texts differ`);
      assert(a.text.length === b.text.length, `${file}: lengths differ`);
    }
  });

  test('no find text occurs in another patch\'s replace or append (same file)', () => {
    for (const p of ported) {
      for (const q of ported) {
        if (q === p || q.file !== p.file) continue;
        const added = [...q.edits.map(e => e.replace), q.append || ''];
        for (const e of p.edits) for (const t of added) assert(!t.includes(e.find), `${p.id}'s find is in ${q.id}'s replacement`);
      }
    }
  });

  // The experimental mods, against the same files.
  const expPatches = patches.filter(p => !ported.includes(p));
  test('experimental mods: the client scripts they change are there', () => {
    const missing = [...new Set(expPatches.map(p => p.file))].filter(f => read(f) === null);
    assert(!missing.length, 'missing in ASCIIWRAPS_CLIENT_DIR: ' + missing.join(', '));
  });
  for (const p of expPatches) {
    test(`${p.mod} / ${p.id}: every target found exactly once`, () => {
      const text = read(p.file);
      assert(text !== null, `${p.file} missing`);
      const out = engine.apply(p, text);
      assert(out.found.every(c => c === 1), `${p.id}: found ${JSON.stringify(out.found)} (${out.note})`);
      assert(out.applied, out.note);
    });
  }
  test('all bundled mods together (experimental ones too): every patch applies and every script still parses', () => {
    for (const file of [...new Set(patches.map(p => p.file))]) {
      const text = read(file);
      if (text === null) continue;
      const out = engine.applyAll(patches.filter(p => p.file === file), text);
      const bad = out.results.filter(r => !r.applied);
      assert(!bad.length, `${file}: ` + bad.map(r => r.note).join('; '));
      try { new vm.Script(out.text, { filename: file }); } catch (err) { throw new Error(`${file} no longer parses: ${err.message}`); }
    }
  });
  test('no find text of any bundled patch occurs in another patch\'s replace or append (same file)', () => {
    for (const p of patches) {
      for (const q of patches) {
        if (q === p || q.file !== p.file) continue;
        const added = [...q.edits.map(e => e.replace), q.append || ''];
        for (const e of p.edits) for (const t of added) assert(!t.includes(e.find), `${p.id}'s find is in ${q.id}'s replacement`);
      }
    }
  });
  return results;
}

// ---------------------------------------------------------------- equivalence
// The helper code the experimental mods put into the game, run here on sample
// inputs next to the game's own code (or a model of what it does), with the
// same results. The texts come from each mod's patches.src.js.
function experimentalEquivalence(test) {
  const src = id => require(path.join(ROOT, id, 'patches.src.js'));
  // A small deterministic random source.
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  const pick = list => list[Math.floor(rnd() * list.length)];

  test('character-uploads: a slot is sent whenever its bytes differ from what its texture holds, and only then', () => {
    let off = false;
    const fresh = new Function('flag', `return ${src('character-uploads').FRESH('flag.off')};`)({ get off() { return off; } });
    const heap = new Uint8Array(4096);
    let skipped = 0;
    for (let round = 0; round < 2000; round++) {
      // texture: what the slot's texture holds (null: just made, its contents unknown).
      const slot = {};
      let texture = null, n = 1 + Math.floor(rnd() * 200), at = Math.floor(rnd() * 64);
      for (let frame = 0; frame < 12; frame++) {
        // A new size: the patch drops the copy and the game makes a new texture.
        if (rnd() < 0.1) { n = 1 + Math.floor(rnd() * 200); slot.key = null; texture = null; }
        if (rnd() < 0.1) at = Math.floor(rnd() * 64);   // the engine's bytes moved
        if (rnd() < 0.5) for (let k = 0; k < 2; k++) heap[at + Math.floor(rnd() * n)] = Math.floor(rnd() * 3);
        off = rnd() < 0.1;
        const want = heap.slice(at, at + n);
        if (fresh(heap, at, n, slot, 'key')) texture = want;
        else {
          skipped++;
          assert(!off, 'skipped while off');
          assert(texture && texture.length === n && texture.every((v, i) => v === want[i]), 'skipped an upload the texture needed');
        }
      }
    }
    assert(skipped > 1000, `only ${skipped} uploads skipped`);
  });

  test('readback-copy: the copy writes exactly what the game\'s loop writes', () => {
    const { COPY, GAME_LOOP } = src('readback-copy');
    const mine = new Function(`${COPY}\nreturn asciiwrapsReadbackCopy;`)();
    const game = new Function('read', 'rw', 'rh', 'w', 's0', 's1', 'dst', 'sunDst', 'invdDst', 'refl', GAME_LOOP);
    for (let round = 0; round < 200; round++) {
      const w = 1 + Math.floor(rnd() * 40), h = 1 + Math.floor(rnd() * 30);
      const s0 = Math.floor(rnd() * w), s1 = Math.floor(rnd() * h);
      const rw = 1 + Math.floor(rnd() * (w - s0)), rh = 1 + Math.floor(rnd() * (h - s1));
      const read = new Uint32Array(rw * rh * 4).map(() => (rnd() * 4294967296) >>> 0);
      const refl = rnd() < 0.3, hasSun = rnd() < 0.7, hasInvd = !refl && rnd() < 0.7;
      const make = () => {
        const base = new Uint32Array(w * h * 2).map(() => (rnd() * 4294967296) >>> 0);
        return { dst: base, sun: hasSun ? new Uint8Array(w * h).fill(7) : null, invd: hasInvd ? new Uint32Array(w * h).fill(9) : null };
      };
      const a = make(), b = { dst: a.dst.slice(), sun: a.sun && a.sun.slice(), invd: a.invd && a.invd.slice() };
      game(read, rw, rh, w, s0, s1, a.dst, a.sun, a.invd, refl);
      mine(read, rw, rh, w, s0, s1, b.dst, b.sun && !refl ? b.sun : null, b.invd);
      assert(a.dst.every((v, i) => v === b.dst[i]), 'samples differ');
      if (a.sun) assert(a.sun.every((v, i) => v === b.sun[i]), 'sun bytes differ');
      if (a.invd) assert(a.invd.every((v, i) => v === b.invd[i]), 'fog depth differs');
    }
  });

  test('lake-mesh-memo: a reused mesh pass leaves the engine\'s memory exactly as the pass itself would', () => {
    const { MEMO } = src('lake-mesh-memo');
    const F = { scissor: 8, terrainTris: 25, invd: 29 }, DRAW_WORDS = 29;
    const make = () => new Function('F', 'DRAW_WORDS', 'window', `${MEMO}\nreturn { memo: asciiwrapsMemo, lookup: asciiwrapsMemoLookup, store: asciiwrapsMemoStore, apply: asciiwrapsMemoApply };`)(F, DRAW_WORDS, {});
    // A model of the engine's memory: one frame record, a draw list, two mesh
    // records, and for each of two renders (main: 0, lake: 1) samples, sun
    // bytes and fog depth.
    const W = 12, H = 9, N = W * H, DRAWS = 5;
    const heap = new ArrayBuffer(1 << 16), u32 = new Uint32Array(heap), i32 = new Int32Array(heap), u8 = new Uint8Array(heap);
    const FRAME = 64, DRAW = 256, MESH = [1024, 1100], SAMPLES = [4096, 8192], SUN = [12288, 12800], INVD = [16384, 20480];
    const f = FRAME >> 2, drawBase = DRAW >> 2;
    // What the pass reads back: any function of everything it reads will do.
    // The real one is the GPU's; this one mixes every input word into every output word.
    const passModel = (samples, sun, refl, count, s) => {
      let k = 2166136261;
      const mix = v => { k = Math.imul(k ^ v, 16777619) >>> 0; };
      for (let i = 0; i < 31; i++) mix(u32[f + i]);
      for (let d = 0; d < count; d++) { for (let i = 0; i < DRAW_WORDS; i++) mix(u32[drawBase + d * DRAW_WORDS + i]); const data = u32[drawBase + d * DRAW_WORDS]; if (data) mix(u32[(data >> 2) + 6]); }
      const rw = s[2] - s[0], rh = s[3] - s[1], read = new Uint32Array(W * H * 4);
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
        const at = (y + s[1]) * W + s[0] + x, o = (y * rw + x) * 4;
        read[o] = Math.imul(k ^ u32[(samples >> 2) + at * 2], 2654435761) >>> 0;
        read[o + 1] = Math.imul(k ^ u32[(samples >> 2) + at * 2 + 1], 2246822519) >>> 0;
        read[o + 2] = sun && !refl ? (u8[sun + at] ^ k) & 255 : 0;
        read[o + 3] = (k + at) >>> 0;
      }
      return read;
    };
    // The game's pass: draw, read back, copy (the copy loop as in gpu-renderer.js).
    const gamePass = (samples, sun, refl, count, onRead) => {
      const s = [Math.max(0, i32[f + 8]), Math.max(0, i32[f + 9]), Math.min(W, i32[f + 10]), Math.min(H, i32[f + 11])];
      if (s[2] <= s[0] || s[3] <= s[1]) return 0;
      const rw = s[2] - s[0], rh = s[3] - s[1], read = passModel(samples, sun, refl, count, s);
      if (onRead) onRead(read, rw * rh * 4);
      const dst = new Uint32Array(heap, samples, N * 2), sunDst = sun ? new Uint8Array(heap, sun, N) : null;
      const invdPtr = refl ? 0 : u32[f + F.invd], invdDst = invdPtr ? new Uint32Array(heap, invdPtr, N) : null;
      for (let y = 0; y < rh; y++) {
        let from = y * rw * 4, at = (y + s[1]) * W + s[0];
        for (let x = 0; x < rw; x++, from += 4, at++) {
          dst[at * 2] = read[from]; dst[at * 2 + 1] = read[from + 1];
          if (sunDst && !refl) sunDst[at] = read[from + 2];
          if (invdDst) invdDst[at] = read[from + 3];
        }
      }
      return 1;
    };
    for (const verify of [false, true]) {
      const m = make();
      m.memo.stats.verify = verify;
      let reused = 0, ran = 0;
      const scene = { terrain: [0, 0], sunOn: true };
      const fill = (at, n) => { for (let i = 0; i < n; i++) u32[(at >> 2) + i] = (rnd() * 4294967296) >>> 0; };
      fill(DRAW, DRAWS * DRAW_WORDS); fill(MESH[0], 8); fill(MESH[1], 8);
      for (let d = 0; d < DRAWS; d++) u32[drawBase + d * DRAW_WORDS] = d === 2 ? 0 : MESH[d & 1];
      // What the engine has in its samples before the mesh pass (its terrain), per render.
      const terrain = [0, 1].map(() => new Uint32Array(N * 2).map(() => (rnd() * 4294967296) >>> 0));
      const sunIn = [0, 1].map(() => new Uint8Array(N).map(() => rnd() * 256));
      for (let frame = 0; frame < 3000; frame++) {
        // Now and then something the pass reads changes.
        const r = rnd();
        if (r < 0.02) u32[drawBase + Math.floor(rnd() * DRAWS * DRAW_WORDS)] ^= 1 << Math.floor(rnd() * 20) + 3;   // a draw's matrix (not its mesh pointer's low bits)
        else if (r < 0.04) u32[(MESH[Math.floor(rnd() * 2)] >> 2) + 6]++;                                           // a mesh rebuilt: new serial
        else if (r < 0.06) terrain[Math.floor(rnd() * 2)][Math.floor(rnd() * N * 2)] ^= 1 << Math.floor(rnd() * 32); // one terrain sample
        else if (r < 0.08) sunIn[Math.floor(rnd() * 2)][Math.floor(rnd() * N)] ^= 1 << Math.floor(rnd() * 8);        // one sun byte
        else if (r < 0.09) scene.sunOn = !scene.sunOn;
        else if (r < 0.10) scene.terrain[0] = scene.terrain[0] ? 0 : 3;                                             // GPU terrain on or off
        else if (r < 0.11) u32[f + 12] ^= 0x100;                                                                    // the water level
        for (let d = 0; d < DRAWS; d++) if (d !== 2) u32[drawBase + d * DRAW_WORDS] = MESH[d & 1];
        // Four passes a frame, as with a lake in view: main, its reflection, lake, its reflection.
        for (const [which, refl] of [[0, false], [0, true], [1, false], [1, true]]) {
          const samples = SAMPLES[which], sun = scene.sunOn ? SUN[which] : 0, count = which ? DRAWS : DRAWS - 1;
          for (let i = 0; i < 32; i++) u32[f + i] = 0;
          i32[f] = W; i32[f + 1] = H; u32[f + 2] = samples; u32[f + 3] = sun; i32[f + 4] = refl ? 1 : 0; i32[f + 6] = count; u32[f + 7] = DRAW;
          i32[f + 8] = which ? 2 : -1; i32[f + 9] = which ? 1 : 0; i32[f + 10] = which ? W - 1 : W + 3; i32[f + 11] = H;
          u32[f + 13] = 0x3f000000 + (frame >> 9); i32[f + F.terrainTris] = scene.terrain[which]; u32[f + F.invd] = refl ? 0 : INVD[which];
          // The engine writes its own samples before each pass (a reflection pass starts from the mesh pass's result here).
          if (!refl) { new Uint32Array(heap, samples, N * 2).set(terrain[which]); new Uint8Array(heap, SUN[which], N).set(sunIn[which]); new Uint32Array(heap, INVD[which], N).fill(0); }
          const before = u8.slice();
          gamePass(samples, sun, refl, count, null);
          const want = u8.slice();
          u8.set(before);
          const kept = m.lookup(u32, u8, f, W, H, samples, sun, refl, count, drawBase);
          if (kept && m.apply(kept, heap, u32, i32, f, W, H, samples, sun, refl)) reused++;
          else { ran++; gamePass(samples, sun, refl, count, m.store); }
          assert(!verify || !kept, 'a pass was skipped in verify mode');
          for (let i = 0; i < u8.length; i++) if (u8[i] !== want[i]) throw new Error(`frame ${frame} render ${which}${refl ? ' reflection' : ''}: memory differs at ${i}`);
        }
      }
      const st = m.memo.stats;
      if (verify) { assert(st.verified > 3000 && st.mismatches === 0, `verify: ${st.verified} compared, ${st.mismatches} differ`); assert(reused === 0, 'reused in verify mode'); }
      else { assert(reused > 3000 && reused === st.hits, `only ${reused} passes reused (${ran} ran)`); assert(m.memo.slots.length <= 4, 'more than four results kept'); }
    }
  });

  test('combat-calls: the engine\'s collider list is the same as with a rebuild every frame, and is rebuilt only on a change', () => {
    // index.wasm's AK_ClearBodyColliders / AK_AddBodyCollider: a count and up
    // to 80 entries of five f32 numbers; an entry is added only when all five
    // are finite and the radius and height are above 0.
    const engineList = () => {
      const s = { n: 0, e: new Float32Array(400) };
      s.clear = () => { s.n = 0; };
      s.add = (...v) => {
        if (!v.every(Number.isFinite)) return;
        const f = Float32Array.from(v);
        if (!(f[4] > 0 && f[3] > 0) || s.n > 79) return;
        s.e.set(f, s.n * 5); s.n++;
      };
      s.dump = () => Array.from(s.e.subarray(0, s.n * 5), x => Object.is(x, -0) ? '-0' : String(x)).join(',');
      return s;
    };
    const body = new Function(`${src('combat-calls').BODIES}\nreturn { B: asciiwrapsBodies, body: asciiwrapsBody, commit: asciiwrapsCommit };`)();
    const game = engineList(), mine = engineList();
    let bodies = [];
    let rebuilds = 0, changes = 0;
    for (let frame = 0; frame < 5000; frame++) {
      const before = JSON.stringify(bodies.map(b => b.map(x => Object.is(x, -0) ? '-0' : String(x))));
      const r = rnd();
      if (r < 0.1 && bodies.length < 100) bodies.splice(Math.floor(rnd() * (bodies.length + 1)), 0, [rnd() * 100, rnd() * 100, rnd() * 10, pick([1, 2.5, 0]), pick([80, 90, 0])]);
      else if (r < 0.2 && bodies.length) bodies.splice(Math.floor(rnd() * bodies.length), 1);
      else if (r < 0.4 && bodies.length) { const b = bodies[Math.floor(rnd() * bodies.length)]; b[Math.floor(rnd() * 3)] = rnd() < 0.02 ? pick([NaN, Infinity]) : pick([rnd() * 100, 0, -0]); }
      const changed = JSON.stringify(bodies.map(b => b.map(x => Object.is(x, -0) ? '-0' : String(x)))) !== before;
      if (changed) changes++;
      game.clear(); for (const b of bodies) game.add(...b);
      body.B.n = 0; for (const b of bodies) body.body(...b);
      const hasNaN = bodies.some(b => b.some(Number.isNaN));
      if (body.commit(mine.clear, mine.add)) { rebuilds++; assert(frame === 0 || changed || hasNaN, `frame ${frame}: rebuilt without a change`); }
      else assert(!changed, `frame ${frame}: kept the list after a change`);
      assert(game.dump() === mine.dump() && game.n === mine.n, `frame ${frame}: the lists differ`);
    }
    assert(rebuilds >= changes && rebuilds < 5000, `rebuilt ${rebuilds} times for ${changes} changes`);
  });

  test('gc-savings: the telemetry ring gives the game the same list of frames, across on/off switches', () => {
    const { RING } = src('gc-savings');
    const stageNames = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const RECENT_MS = 30000;
    const ring = new Function('stageNames', 'RECENT_MS', `let recent = [];\n${RING}\n` +
      'return { mode: asciiwrapsMode, slot: asciiwrapsSlot, trim: asciiwrapsTrim, sync: () => { asciiwrapsRecent(); return recent; },' +
      ' reset: () => { recent = []; asciiwrapsRing.head = 0; asciiwrapsRing.n = 0; }, R: asciiwrapsRing, get recent() { return recent; } };')(stageNames, RECENT_MS);
    let game = [];
    let now = 1000;
    for (let frame = 0; frame < 20000; frame++) {
      const on = (frame >> 9) % 3 !== 1;          // off for a while now and then
      if (rnd() < 0.0005) { game = []; ring.reset(); continue; }
      const dt = rnd() < 0.01 ? 500 + rnd() * 3000 : 4 + rnd() * 30;
      now += dt;
      const phases = [0, 1, 2, 3, 4, 5].map(() => rnd() < 0.1 ? -0 : rnd() * 3);
      const light = rnd() * 2, moved = rnd() < 0.5, stages = stageNames.map(() => rnd() * 5);
      // The game's own push.
      game.push([now, dt, ...phases.map(v => Math.max(0, v)), light, moved ? 1 : 0, ...stages]);
      while (game.length && now - game[0][0] > RECENT_MS) game.shift();
      // The mod's, the way the patched tick does it.
      if (ring.mode(on)) {
        const at = ring.slot(), a = ring.R.a;
        a[at] = now; a[at + 1] = dt;
        for (let i = 0; i < 6; i++) a[at + 2 + i] = Math.max(0, phases[i]);
        a[at + 8] = light; a[at + 9] = moved ? 1 : 0;
        for (let i = 0; i < stages.length; i++) a[at + 10 + i] = stages[i];
        ring.trim(now);
      } else {
        ring.recent.push([now, dt, ...phases.map(v => Math.max(0, v)), light, moved ? 1 : 0, ...stages]);
        while (ring.recent.length && now - ring.recent[0][0] > RECENT_MS) ring.recent.shift();
      }
      if (frame % 97 === 0 || frame % 512 === 511) {
        const list = ring.sync();
        assert(list.length === game.length, `frame ${frame}: ${list.length} frames, the game has ${game.length}`);
        for (let j = 0; j < game.length; j++) {
          assert(list[j].length === game[j].length && list[j].every((v, k) => Object.is(v, game[j][k])), `frame ${frame}: row ${j} differs`);
        }
      }
    }
  });

  test('gc-savings: the word-by-word instance copy is bit for bit what set(subarray) gives', () => {
    const words = new Uint32Array(29 * 50).map(() => (rnd() * 4294967296) >>> 0);
    for (let i = 0; i < 40; i++) words[Math.floor(rnd() * words.length)] = pick([0x7fa00001, 0xffc00000, 0x7f800001, 0x80000000]);
    const f32 = new Float32Array(words.buffer), u32 = new Uint32Array(words.buffer);
    const a = new Float32Array(28 * 50), b = new Float32Array(28 * 50), bu = new Uint32Array(b.buffer, b.byteOffset, b.length);
    for (let i = 0, n = 0; i < 50; i++, n++) {
      a.set(f32.subarray(i * 29 + 1, i * 29 + 1 + 28), n * 28);
      const from = i * 29 + 1, to = n * 28;
      for (let k = 0; k < 28; k++) bu[to + k] = u32[from + k];
    }
    const au = new Uint32Array(a.buffer);
    assert(au.every((v, i) => v === bu[i]), 'the copies differ');
  });

  test('pose-calls: a pose taken as unchanged has exactly the JSON text kept from the last send', () => {
    const h = new Function(`${src('pose-calls').SEND_HELPERS}\nreturn { remember: asciiwrapsRememberPose, same: asciiwrapsSamePose };`)();
    const fields = ['anim', 'frame', 'action', 'mount', 'sprite', 'clr', 'posX', 'posY', 'posZ', 'dir', 'yaw'];
    let sent = null, base = null, sames = 0;
    for (let round = 0; round < 20000; round++) {
      let pose;
      if (base && rnd() < 0.6) {
        pose = { ...base };
        const r = rnd();
        if (r < 0.2) pose[pick(fields)] = pick([0, -0, 1, 2.5, NaN, null, undefined, '1', true]);
        else if (r < 0.25) pose.deckA = 1;
        else if (r < 0.3) { const { posX, ...rest } = pose; pose = { posX, ...rest }; }
        else if (r < 0.32) pose.extra = { a: 1 };
        else if (r < 0.33) pose.big = 1n;
      } else {
        pose = {};
        for (const f of fields) pose[f] = pick([0, 1, rnd() * 100, -0]);
        if (rnd() < 0.3) pose.float = 1;
      }
      if (sent && h.same(sent, pose)) {
        sames++;
        assert(JSON.stringify(pose) === sent.key, 'a pose taken as unchanged has another JSON text');
      }
      if (rnd() < 0.5) {
        let key;
        try { key = JSON.stringify(pose); } catch { continue; }
        sent = { key };
        h.remember(sent, pose);
        base = pose;
      }
    }
    assert(sames > 1000, `only ${sames} unchanged poses seen`);
  });

  test('auto-half-resolution: integrated and separate GPUs by their WebGL renderer names', () => {
    const integrated = new Function(`return (${src('auto-half-resolution').INTEGRATED});`)();
    const yes = [
      'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'Adreno (TM) 650', 'Intel(R) Graphics',
    ];
    const no = [
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (AMD, AMD Radeon RX 6800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (AMD, Radeon RX Vega 64 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics (0x000056A0) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', '', 'WebKit WebGL',
    ];
    for (const s of yes) assert(integrated(s) === true, 'not integrated: ' + s);
    for (const s of no) assert(integrated(s) === false, 'integrated: ' + s);
  });
}

module.exports = { run, RENAMES };
if (require.main === module) {
  const r = run();
  for (const s of r.skipped) console.log('builtin mods tests: skipped ' + s);
  console.log(`builtin mods tests: ${r.passed} passed, ${r.failed} failed`);
  process.exit(r.failed ? 1 : 0);
}
