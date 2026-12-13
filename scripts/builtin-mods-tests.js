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
      renames listed in RENAMES, the patches listed in RETIRED and the
      edits listed in RETIRED_EDITS.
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
      the same result as the game's own code (see experimentalEquivalence).
   4. Always: system mods (SYSTEM_MODS, manifest "system": true; see
      systemTests): the flag is format 2 only and honoured only for a bundled
      mod signed with the official key (a device-signed, unsigned or
      non-bundled one claiming it is an ordinary mod); a system mod is left
      out of list(), cannot be switched off or deleted, is put back when its
      folder goes, is never removed or replaced by the mod index, ships in
      the release and is not in index\mods.json. scriptmods.js runs on a
      stand-in Electron with a key made for the run. With
      ASCIIWRAPS_CLIENT_DIR: asciiwraps-report's patch is found once in
      render-telemetry.js and gives the intended user agent line. */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const format = require('../src/scriptmod-format.js');
const modFolder = require('../src/mod-folder.js');
const engine = require('../src/game-patches.js');
const legacy = require('./fixtures/legacy-game-patches.js');
const os = require('os');
const crypto = require('crypto');
const Module = require('module');
const modIndex = require('../src/mod-index.js');
const { PUBLIC_KEY_PEM } = require('../src/mod-signing-key.js');

// The system mods (part of the app: always on, not in the mod list; docs/script-mod-format.md).
const SYSTEM_MODS = ['asciiwraps-report'];
const isSystemMod = id => SYSTEM_MODS.includes(id);

const ROOT = path.join(__dirname, '..', 'builtin-mods');

// Off keys renamed so that each mod has its own: patch id -> [[old, new]].
// zone-rect checked "timers", which game-menu's menu-refresh also checks; it
// is region-edge-guide's own "zoneRect" now.
const RENAMES = {
  'zone-rect': [['__asciilandsPerfOff.timers', '__asciilandsPerfOff.zoneRect']],
};

// Old patches whose mod is no longer bundled because the game now does the
// same itself (client build 4b156bd0c5b3, 13 Dec 2026): left out of the
// comparison with the old list. The fixture itself stays frozen.
//   structure-compare (structure-updates): the game compares structures with
//   its own sameAsJson.
// And earlier (client of 8-10 Dec 2026; asciilands-desktop main 5d4eb1e):
//   discovery-cache (discovery-sync): the game skips the discovery sync while
//   nothing changed (worldDiscoverySyncUnchanged, 8 Dec).
//   forge-clock, forge-keys (forge-screen): the game calls the forge's tick
//   once a frame, and R and F no longer look at the stored tick.
const RETIRED = new Set(['structure-compare', 'discovery-cache', 'forge-clock', 'forge-keys']);
// Old patches that keep only some of their edits, because the game now makes
// the others itself: patch id -> the indexes (in the fixture) of the edits
// that are gone. The rest are compared as before.
//   menu-refresh (game-menu): the game rebuilds the Use and Rest buttons only
//   when they change (edits 0-2); the cursor hint (edit 3) stays.
const RETIRED_EDITS = { 'menu-refresh': [0, 1, 2] };
const legacyPatches = legacy.PATCHES.filter(p => !RETIRED.has(p.id)).map(p => RETIRED_EDITS[p.id]
  ? { ...p, edits: p.edits.filter((_, i) => !RETIRED_EDITS[p.id].includes(i)) }
  : p);

const results = { passed: 0, failed: 0, skipped: [] };
function test(name, fn) {
  try { fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
async function atest(name, fn) {
  try { await fn(); results.passed++; }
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

async function run() {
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

  // The mods that are new here, not ported from the old built-in list
  // (CHANGESEXPERIMENTAL.md). This used to be read from their manifests'
  // "experimental" flag; the launcher shows that flag as a tag, and only
  // readback-copy and screenshot-camera keep it now (13 Dec 2026: far-terrain
  // 2.0.0 lost it when its camera moved out into screenshot-camera 1.0.0), so
  // the list is fixed here instead.
  const NEW_MODS = ['auto-half-resolution', 'combat-calls', 'effect-overlay', 'far-terrain', 'gc-savings',
    'lake-mesh-memo', 'lake-render-cache', 'mesh-cache', 'pose-calls', 'preset-density', 'readback-copy', 'screenshot-camera'];
  const isNew = id => NEW_MODS.includes(id);
  test('the Experimental tag: only readback-copy and screenshot-camera', () => {
    const tagged = mods.filter(m => m.info.manifest.experimental).map(m => m.id);
    assert(JSON.stringify(tagged) === JSON.stringify(['readback-copy', 'screenshot-camera']), 'tagged: ' + tagged.join(','));
  });
  // far-terrain adds to what the telescope shows, screenshot-camera a camera: Interface mods, not optimizations.
  const NOT_OPTIMIZATIONS = { 'far-terrain': 'Interface', 'screenshot-camera': 'Interface' };
  test('bundled manifests: format 2, Game Optimization (far-terrain, screenshot-camera: Interface), on by default unless experimental', () => {
    for (const { id, info: { manifest: mf } } of mods) {
      assert(mf.format === 2, `${id}: format ${mf.format}`);
      assert(mf.type === (NOT_OPTIMIZATIONS[id] || (isSystemMod(id) ? 'Utility' : 'Game Optimization')), `${id}: type ${mf.type}`);
      if (!isNew(id)) assert(mf.defaultEnabled === true, `${id}: not on by default`);
      assert(mf.description && mf.details, `${id}: description and details`);
    }
  });

  // The release (scripts/build.js): only the optimizations ship; far-terrain and screenshot-camera come from the mod
  // index (autoDownload false), and the build fails if either would be bundled or is missing from builtin-mods.
  test('release: the Interface mods (far-terrain, screenshot-camera) are left out; a build that would bundle one fails', () => {
    const build = require('./build.js');
    const split = build.releaseBundledMods();
    assert(JSON.stringify(split.leave) === JSON.stringify(['far-terrain', 'screenshot-camera']), 'left out: ' + split.leave.join(','));
    assert(split.ship.length === mods.length - 2 && split.ship.every(id => !NOT_OPTIMIZATIONS[id]), 'shipped: the optimizations and system mods');
    for (const id of SYSTEM_MODS) assert(split.ship.includes(id), `the system mod ${id} is not in the release`);
    assert(JSON.stringify(build.INDEX_ONLY) === JSON.stringify(['far-terrain', 'screenshot-camera']), 'INDEX_ONLY');
    assert(build.releaseProblems(split).length === 0, 'this split is fine: ' + build.releaseProblems(split).join('; '));
    const shipped = build.releaseProblems({ ship: [...split.ship, 'screenshot-camera'], leave: ['far-terrain'] });
    assert(shipped.length === 1 && /screenshot-camera must not be bundled/.test(shipped[0]), 'bundling the camera fails: ' + shipped.join('; '));
    const gone = build.releaseProblems({ ship: split.ship, leave: ['screenshot-camera'] });
    assert(gone.length === 1 && /far-terrain is not among the bundled mods/.test(gone[0]), 'a missing one fails: ' + gone.join('; '));
    // Arcane is downloaded from Browse themes/soundpacks, never in the release.
    assert(build.INDEX_ONLY_THEMES.includes('arcane') && !build.chooseThemes().has('arcane'), 'arcane would be bundled');
  });

  test('LEGACY_SETTINGS covers every bundled mod that is not experimental, and nothing else', () => {
    const want = mods.filter(m => !isNew(m.id) && !isSystemMod(m.id)).map(m => m.id).sort();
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
    const oldIds = legacyPatches.map(p => p.id);
    for (const p of legacyPatches) {
      const n = byId.get(p.id);
      assert(n, `${p.id}: in no bundled mod`);
      assert(n.file === p.file, `${p.id}: file ${n.file} vs ${p.file}`);
      const want = legacyAsMod(p);
      assert(JSON.stringify(n.edits) === JSON.stringify(want.edits), `${p.id}: edits differ`);
      assert(n.append === want.append, `${p.id}: append differs`);
      const strict = JSON.stringify(n.edits) === JSON.stringify(p.edits.map(e => ({ find: e.find, replace: e.replace }))) && n.append === p.append;
      assert(strict === !RENAMES[p.id], `${p.id}: ${strict ? 'listed in RENAMES but unchanged' : 'differs from the old patch'}`);
    }
    // The ported mods hold nothing but old patches.
    const extra = patches.filter(p => !isNew(p.mod) && !isSystemMod(p.mod) && !oldIds.includes(p.id));
    assert(!extra.length, 'patches not in the old list: ' + extra.map(p => p.id).join(', '));
  });

  const experimental = mods.filter(m => isNew(m.id));
  // Mods whose description and details are for players only (the user's rule, 13 Dec 2026: what the mod does, its
  // keys and settings, where files go, what it needs; no version history, internals, measurements or stats hooks).
  // Their evidence level and "Not yet measured in the world." note live in their docs instead of the details: the
  // file named here must carry them (far-terrain: its section of CHANGESEXPERIMENTAL.md; screenshot-camera: its
  // CAMERA.md). The other new mods keep both notes in their details, as before. The plain "Nothing that is sent to
  // the game's server changes." sentence stays in every new mod's details.
  const NOTES_IN_DOCS = {
    'far-terrain': () => {
      const all = fs.readFileSync(path.join(ROOT, '..', 'CHANGESEXPERIMENTAL.md'), 'utf8');
      const a = all.indexOf('### 11. Far terrain'), next = [all.indexOf('\n### ', a + 1), all.indexOf('\n## ', a)].filter(i => i > a);
      return a >= 0 ? all.slice(a, next.length ? Math.min(...next) : undefined) : '';
    },
    'screenshot-camera': () => fs.readFileSync(path.join(ROOT, 'screenshot-camera', 'CAMERA.md'), 'utf8'),
  };
  // Mods tried in the world (their docs have the numbers): no "Not yet measured in the world." note. far-terrain since
  // 1.0.0. screenshot-camera's code was tried in the world as far-terrain 1.9.0's camera, but not yet as its own mod,
  // so its CAMERA.md says so and keeps the note.
  const MEASURED = new Set(['far-terrain']);
  test('experimental mods: the eight planned fixes left (character-uploads retired), the two lake mods, far-terrain and screenshot-camera, on by default, each with its own off key and notes', () => {
    assert(JSON.stringify(experimental.map(m => m.id)) === JSON.stringify(NEW_MODS), 'new mods: ' + experimental.map(m => m.id).join(','));
    for (const { id, info: { manifest: mf, patches: list } } of experimental) {
      assert(mf.defaultEnabled === true, `${id}: not on by default`);
      assert(mf.offKeys.length > 0, `${id}: no offKey`);
      assert((list || []).length > 0 || mf.page, `${id}: no patches and no page script`);
      assert(/Nothing that is sent to the game's server changes\./.test(mf.details), `${id}: details must say nothing sent to the server changes`);
      const doc = NOTES_IN_DOCS[id];
      const notes = doc ? doc() : mf.details, where = doc ? 'its docs' : 'details';
      if (!MEASURED.has(id)) assert(/Not yet measured in the world\./.test(notes), `${id}: ${where} must say it is not yet measured in the world`);
      assert(/Evidence/.test(notes), `${id}: ${where} must give the evidence level`);
      // Player-facing only: no evidence, version numbers or timings in the manifest itself.
      if (doc) for (const text of [mf.description, mf.details]) {
        assert(!/Evidence|\b\d+\.\d+\.\d+\b|\d\s?ms\b|\bstats\b|__asciiwraps/.test(text), `${id}: description and details are for players (no evidence, versions, timings or hooks): ${text.slice(0, 80)}`);
      }
    }
  });
  experimentalEquivalence(test);
  await systemTests(mods);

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
  // Only the patches of mods that are not experimental.
  const ported = patches.filter(p => !isNew(p.mod) && !isSystemMod(p.mod));
  const files = [...new Set(ported.map(p => p.file))];

  test('the client scripts are there', () => {
    const missing = files.filter(f => read(f) === null);
    assert(!missing.length, 'missing in ASCIIWRAPS_CLIENT_DIR: ' + missing.join(', '));
  });

  for (const p of legacyPatches) {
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
  test('all patches together: the same text as the old order, apart from the appended helpers\' order', () => {
    for (const file of files) {
      const text = read(file);
      const mine = ported.filter(p => p.file === file);
      const old = legacyPatches.filter(p => p.file === file).map(legacyAsMod);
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
  test('asciiwraps-report on the live client: found once, only the fps report\'s ua changes, and it reads as intended', () => {
    const { UA } = require(path.join(ROOT, 'asciiwraps-report', 'patches.src.js'));
    const p = byId.get('fps-report-ua');
    const text = read(p.file);
    assert(text !== null, `${p.file} missing`);
    assert(text.split(UA.find).length === 2, 'the find text is not in render-telemetry.js exactly once');
    assert(text.split('navigator.userAgent').length === 2, 'render-telemetry.js reads navigator.userAgent somewhere else too');
    // Inside fpsReport(), not the once-a-minute report.
    const start = text.indexOf('  function fpsReport() {'), end = text.indexOf('  function fpsCommand(', start);
    const at = text.indexOf(UA.find);
    assert(start >= 0 && end > start && at > start && at < end, 'the find text is not inside fpsReport()');
    const out = engine.apply(p, text);
    assert(out.applied && out.found.length === 1 && out.found[0] === 1, out.note);
    assert(out.text === text.replace(UA.find, UA.replace), 'the patch changed more than the one line');
    // With gc-savings (which also patches this file) and the rest, in the app's order.
    const all = engine.applyAll(patches.filter(q => q.file === p.file), text);
    assert(all.results.every(r => r.applied), all.results.filter(r => !r.applied).map(r => r.note).join('; '));
    assert(all.text.split(UA.replace).length === 2, 'not once together with the other patches');
    new vm.Script(all.text, { filename: p.file });
    // The value of the patched "ua" in a page: with the preload's version, without it, and with a bad one.
    const expr = UA.replace.slice(UA.replace.indexOf('ua: ') + 4, -1);
    const ua = win => vm.runInNewContext(expr, { window: win, navigator: { userAgent: 'Mozilla/5.0 Test' } });
    assert(ua({ __asciiwrapsVersion: '1.3.0' }) === 'Mozilla/5.0 Test Asciiwraps/1.3.0', ua({ __asciiwrapsVersion: '1.3.0' }));
    assert(ua({}) === 'Mozilla/5.0 Test Asciiwraps', ua({}));
    assert(ua({ __asciiwrapsVersion: '1.3.0 <b>' }) === 'Mozilla/5.0 Test Asciiwraps', 'a bad version is used');
    assert(ua({ __asciiwrapsVersion: 13 }) === 'Mozilla/5.0 Test Asciiwraps', 'a number is used');
  });
  return results;
}

// ---------------------------------------------------------------- system mods
// A copy of a mod folder, signed with privateKey (or unsigned), into dir.
function copyMod(fromDir, dir, { privateKey = null, manifest = null } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const info = format.readFolder(fromDir, []);
  const m = manifest || JSON.parse(fs.readFileSync(path.join(fromDir, format.MANIFEST), 'utf8'));
  fs.writeFileSync(path.join(dir, format.MANIFEST), JSON.stringify(m, null, 2));
  for (const [name, data] of Object.entries(info.scripts)) fs.writeFileSync(path.join(dir, name), data);
  fs.rmSync(path.join(dir, format.SIGNATURE), { force: true });
  if (privateKey) {
    const unsigned = format.readFolder(dir, [], { withoutSignature: true });
    fs.writeFileSync(path.join(dir, format.SIGNATURE), format.sign(unsigned.message, privateKey) + '\n');
  }
  return dir;
}
const keyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKey };
};

async function systemTests(mods) {
  const SYS = 'asciiwraps-report';
  const sysDir = path.join(ROOT, SYS);
  test('system mods: exactly SYSTEM_MODS say "system", signed with the official key, game code only, no off key', () => {
    const flagged = mods.filter(m => m.info.manifest.system).map(m => m.id);
    assert(JSON.stringify(flagged) === JSON.stringify(SYSTEM_MODS), 'system: ' + flagged.join(','));
    for (const id of SYSTEM_MODS) {
      const info = format.readFolder(path.join(ROOT, id), [PUBLIC_KEY_PEM]);
      const mf = info.manifest;
      assert(info.verified && info.signer === 'official', `${id}: not signed with the official key (run node scripts/build-builtin-mods.js --sign)`);
      assert(mf.format === 2 && mf.changesGameCode && !mf.main && !mf.worker && !mf.network.length, `${id}: not game code only`);
      assert(!mf.offKeys.length, `${id}: has an off key`);
      // Player-facing: short, no hooks or internals.
      assert(mf.description.length <= 80 && !/__asciiwraps|window\.|patch/i.test(mf.description + mf.details), `${id}: description and details are for players`);
    }
  });
  test('system: format 2 only, true or false, and never with main, worker or network', () => {
    const base = { format: 2, id: 'sys-x', name: 'X', version: '1.0.0', author: 'a', type: 'Utility', patches: 'patches.json' };
    assert(format.validateManifest({ ...base, system: true }).system === true, 'not read');
    assert(format.validateManifest(base).system === false, 'default');
    const refusedWith = (m, re) => { try { format.validateManifest(m); } catch (err) { assert(re.test(err.message), err.message); return; } throw new Error('accepted: ' + JSON.stringify(m)); };
    refusedWith({ format: 1, id: 'sys-x', name: 'X', version: '1.0.0', author: 'a', main: 'mod.js', system: true }, /does not know: "system"/);
    refusedWith({ ...base, system: 'yes' }, /"system" must be true or false/);
    refusedWith({ ...base, system: true, main: 'mod.js' }, /cannot have "main"/);
    refusedWith({ ...base, system: true, network: ['https://example.com'] }, /cannot have "main", "worker" or "network"/);
    refusedWith({ format: 2, id: 'sys-x', name: 'X', version: '1.0.0', author: 'a', type: 'Utility', main: 'mod.js', system: true }, /cannot have "main"/);
  });
  test('the mod index: system mods are not in index/mods.json, and plan() never removes or replaces one', () => {
    const idx = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'index', 'mods.json'), 'utf8'));
    for (const id of SYSTEM_MODS) assert(!idx.mods.some(e => e.id === id), `${id} is in index/mods.json`);
    const index = { mods: [{ id: SYS, name: 'X', version: '9.0.0', type: 'Utility', autoDownload: true }, { id: 'other', name: 'O', version: '9.0.0', type: 'Game Optimization', autoDownload: true }] };
    const removed = { removed: [{ id: SYS }, { id: 'gone' }] };
    const installed = { [SYS]: { version: '1.0.0', verified: true, modified: true, system: true }, gone: { version: '1.0.0', verified: true, modified: false } };
    const todo = modIndex.plan({ index, removed, installed, autoUpdate: true });
    assert(JSON.stringify(todo.remove) === '["gone"]', 'remove: ' + todo.remove.join(','));
    assert(!todo.update.some(e => e.id === SYS) && !todo.download.some(e => e.id === SYS), 'replaced from the index');
    assert(todo.download.some(e => e.id === 'other'), 'plan setup');
  });

  // seed() on its own, and scriptmods.js on a stand-in Electron.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-system-test-'));
  let n = 0;
  const fresh = name => { const d = path.join(scratch, `${name}-${++n}`); fs.mkdirSync(d, { recursive: true }); return d; };
  const official = keyPair(), device = keyPair();
  try {
    test('seed(): a bundled system mod signed with the official key is always put in, on and approved; one claiming it otherwise is ordinary', () => {
      const keys = [official.publicPem];
      const bundleDir = fresh('bundle');
      copyMod(sysDir, path.join(bundleDir, SYS), { privateKey: official.privateKey });
      const devManifest = { ...JSON.parse(fs.readFileSync(path.join(sysDir, format.MANIFEST), 'utf8')), id: 'sys-device' };
      copyMod(sysDir, path.join(bundleDir, 'sys-device'), { privateKey: device.privateKey, manifest: devManifest });
      copyMod(sysDir, path.join(bundleDir, 'sys-loose'), { manifest: { ...devManifest, id: 'sys-loose' } });
      const bundled = modFolder.listBundled(bundleDir, keys);
      assert(JSON.stringify(bundled.filter(modFolder.isSystem).map(b => b.id)) === JSON.stringify([SYS]), 'isSystem: ' + bundled.filter(modFolder.isSystem).map(b => b.id));
      const modsDir = fresh('mods');
      // The player had deleted all three and the removed index names them all.
      const state = { mods: {}, builtins: {}, indexed: {} };
      for (const id of [SYS, 'sys-device', 'sys-loose']) state.builtins[id] = { seeded: null, deleted: true, modified: false };
      const removedAll = new Set([SYS, 'sys-device', 'sys-loose']);
      let out = modFolder.seed({ bundled, modsDir, keys, state, removed: removedAll });
      const action = id => out.find(a => a.id === id).action;
      assert(action(SYS) === 'added' && fs.existsSync(path.join(modsDir, SYS, 'patches.json')), 'system mod not put back: ' + action(SYS));
      assert(action('sys-device') === 'removed' && action('sys-loose') === 'removed', 'the others are ordinary: ' + JSON.stringify(out));
      assert(state.mods[SYS].enabled === true && state.mods[SYS].approvedSigner === 'official', 'not on and approved');
      // Switched off in mods.json and changed on disk: put back as bundled, on.
      state.mods[SYS].enabled = false;
      fs.appendFileSync(path.join(modsDir, SYS, 'patches.json'), ' ');
      out = modFolder.seed({ bundled, modsDir, keys, state });
      assert(action(SYS) === 'restored' && state.mods[SYS].enabled === true, 'not restored: ' + action(SYS));
      assert(format.readFolder(path.join(modsDir, SYS), keys).verified, 'restored copy does not verify');
      // Deleted again: back at the next seed; an ordinary bundled mod the player deleted stays deleted.
      out = modFolder.seed({ bundled, modsDir, keys, state });
      assert(action(SYS) === 'current', action(SYS));
      fs.rmSync(path.join(modsDir, SYS), { recursive: true });
      out = modFolder.seed({ bundled, modsDir, keys, state });
      assert(action(SYS) === 'added', 'not put back after a delete: ' + action(SYS));
      assert(action('sys-device') === 'deleted' && action('sys-loose') === 'deleted', 'ordinary ones came back');
    });

    // ---------------------------------------------------------------- scriptmods.js
    const userData = fresh('userdata');
    const modsDir = path.join(userData, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });
    const testKeyFile = path.join(fresh('testkey'), 'official.pub.pem');
    fs.writeFileSync(testKeyFile, official.publicPem);
    const bundleDir = fresh('bundle');
    copyMod(sysDir, path.join(bundleDir, SYS), { privateKey: official.privateKey });
    const mf = JSON.parse(fs.readFileSync(path.join(sysDir, format.MANIFEST), 'utf8'));
    // Bundled but signed on this PC (developer mode on), and bundled unsigned: both claim "system".
    copyMod(sysDir, path.join(bundleDir, 'sys-device'), { privateKey: device.privateKey, manifest: { ...mf, id: 'sys-device' } });
    copyMod(sysDir, path.join(bundleDir, 'sys-loose'), { manifest: { ...mf, id: 'sys-loose' } });
    // Not bundled, signed with the official key, claiming "system" (as from the index or a file).
    copyMod(sysDir, path.join(modsDir, 'sys-extra'), { privateKey: official.privateKey, manifest: { ...mf, id: 'sys-extra' } });
    const fakeElectron = {
      app: { isPackaged: false, getPath: () => userData, on() {} },
      dialog: { showMessageBox: async () => ({ response: 0 }) },
      ipcMain: { handle() {} },
      net: {}, session: { fromPartition: () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }) },
    };
    const env = { mods: process.env.ASCIILANDS_MODS_DIR, key: process.env.ASCIIWRAPS_TEST_MOD_PUBKEY };
    process.env.ASCIILANDS_MODS_DIR = modsDir;
    process.env.ASCIIWRAPS_TEST_MOD_PUBKEY = testKeyFile;
    const originalLoad = Module._load;
    Module._load = function (request, ...rest) { return request === 'electron' ? fakeElectron : originalLoad.call(this, request, ...rest); };
    const loadedBefore = new Set(Object.keys(require.cache));
    const orig = { warn: console.warn, log: console.log, error: console.error };
    console.warn = () => {}; console.log = () => {}; console.error = () => {};
    try {
      const scriptmods = require('../src/scriptmods.js');
      const contents = { isDestroyed: () => false, mainFrame: { url: 'https://asciilands.io/play/' }, send() {}, id: 1 };
      const modsApi = {
        allocateWorld: (() => { let w = 1400; return () => w++; })(), addInjection() {}, updateInjection() {},
        setGameMods() {}, setStateFeed() {}, gameModsChanged() {}, isGamePage: url => /asciilands\.io\/play/.test(url),
        themeState: () => ({ active: null }),
      };
      const deviceStore = { publicPem: () => device.publicPem };
      scriptmods.setDeviceKey(deviceStore);
      scriptmods.setDeveloperMode(true);
      // The removed index names the system mod: it must not matter.
      scriptmods.setRemoved(new Map([[SYS, { reason: 'test' }]]));
      const start = () => { scriptmods.seedBuiltins({ dir: bundleDir }); scriptmods.setDeveloperMode(true); };
      scriptmods.seedBuiltins({ dir: bundleDir });
      scriptmods.init({ mods: modsApi, getGameContents: () => contents });
      const listed = () => scriptmods.list().map(m => m.id);

      await atest('scriptmods: the system mod is hidden from list() and its game code runs, without a switch or the removed index', async () => {
        assert(scriptmods.isSystem(SYS), 'not a system mod');
        assert(!listed().includes(SYS), 'listed: ' + listed().join(','));
        assert(scriptmods.gameCodeRuns(SYS), 'its game code does not run');
        assert(scriptmods.activePatches().some(p => p.mod === SYS && p.id === 'fps-report-ua'), 'its patch is not active');
        // Even with mods.json saying off.
        const saved = JSON.parse(fs.readFileSync(path.join(modsDir, 'mods.json'), 'utf8'));
        assert(saved.mods[SYS].enabled === true, 'not on in mods.json');
      });
      await atest('scriptmods: system claimed by a device-signed, an unsigned or a non-bundled mod is ignored', async () => {
        for (const id of ['sys-device', 'sys-loose', 'sys-extra']) {
          assert(!scriptmods.isSystem(id), id + ' is a system mod');
          assert(listed().includes(id), id + ' is hidden');
        }
        assert(!scriptmods.gameCodeRuns('sys-loose'), 'an unsigned mod changes the game code');
        assert(!scriptmods.gameCodeRuns('sys-extra'), 'a non-bundled mod runs without being switched on');
        // An ordinary mod: it can be switched off and on (with the approval) and deleted.
        assert((await scriptmods.setEnabled('sys-device', false)).ok, 'sys-device not switched off');
        assert((await scriptmods.setEnabled('sys-extra', true, { confirm: true })).ok, 'sys-extra not switched on');
        assert((await scriptmods.remove('sys-extra')).ok, 'sys-extra not removed');
      });
      await atest('scriptmods: the system mod cannot be switched off, deleted, replaced or removed by the index', async () => {
        const off = await scriptmods.setEnabled(SYS, false);
        assert(!off.ok && off.enabled === true && /part of the app/.test(off.error), JSON.stringify(off));
        const del = await scriptmods.remove(SYS);
        assert(!del.ok && /part of the app/.test(del.error), JSON.stringify(del));
        assert(fs.existsSync(path.join(modsDir, SYS, 'manifest.json')), 'its folder went');
        let refusedIndex = false;
        try { await scriptmods.removeForIndex(SYS); } catch (err) { refusedIndex = /part of the app/.test(err.message); }
        assert(refusedIndex && fs.existsSync(path.join(modsDir, SYS, 'manifest.json')), 'removeForIndex took it');
        let refusedInstall = false;
        try { await scriptmods.installFromIndex(format.readFolder(path.join(modsDir, SYS), scriptmods.trustedKeys()), path.join(modsDir, SYS)); }
        catch (err) { refusedInstall = /part of the app/.test(err.message); }
        assert(refusedInstall, 'installFromIndex replaced it');
        const ix = scriptmods.indexInstalled()[SYS];
        assert(ix && ix.system === true && ix.modified === true, 'indexInstalled: ' + JSON.stringify(ix));
        assert(scriptmods.gameCodeRuns(SYS), 'stopped running');
      });
      await atest('scriptmods: deleted from outside the app, it is put back at the next start', async () => {
        fs.rmSync(path.join(modsDir, SYS), { recursive: true, force: true });
        start();
        assert(fs.existsSync(path.join(modsDir, SYS, 'patches.json')), 'not put back');
        assert(scriptmods.isSystem(SYS) && scriptmods.gameCodeRuns(SYS) && !listed().includes(SYS), 'not a running, hidden system mod again');
        // Replaced by a copy signed on this PC: an ordinary mod until the next start puts the bundled one back.
        copyMod(sysDir, path.join(modsDir, SYS), { privateKey: device.privateKey });
        scriptmods.setDeveloperMode(true);
        assert(!scriptmods.isSystem(SYS) && listed().includes(SYS), 'a device-signed copy counts as the system mod');
        start();
        assert(scriptmods.isSystem(SYS) && format.readFolder(path.join(modsDir, SYS), [official.publicPem]).verified, 'the bundled copy is not back');
      });
    } finally {
      Object.assign(console, orig);
      Module._load = originalLoad;
      for (const k of Object.keys(require.cache)) if (!loadedBefore.has(k)) delete require.cache[k];
      if (env.mods === undefined) delete process.env.ASCIILANDS_MODS_DIR; else process.env.ASCIILANDS_MODS_DIR = env.mods;
      if (env.key === undefined) delete process.env.ASCIIWRAPS_TEST_MOD_PUBKEY; else process.env.ASCIIWRAPS_TEST_MOD_PUBKEY = env.key;
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- equivalence
// The helper code the experimental mods put into the game, run here on sample
// inputs next to the game's own code (or a model of what it does), with the
// same results. The texts come from each mod's patches.src.js.
function experimentalEquivalence(test) {
  const src = id => require(path.join(ROOT, id, 'patches.src.js'));
  // A small deterministic random source. It starts where the retired
  // character-uploads test (the first one here) used to leave it, so the
  // tests below see the same inputs as before (lake-mesh-memo's reuse count
  // depends on them).
  let seed = 3888443392;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  const pick = list => list[Math.floor(rnd() * list.length)];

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

  // lake-render-cache: its page script run here against a model of the engine.
  // then() runs at once, so the whole load is synchronous in these tests.
  // The engine build of 13 Dec 2026 (client build 4b156bd0c5b3); see the BUILD and A comments in page.js.
  const LRC = { size: 988091, sha256: 'c0139aa16fc97f414da22be4d2328d90d53470faa3f46a28b1d6f3cb32708160', terrainCalls: [175128, 185110], narrowCall: 203493 };
  const LA = { lake: 1370784, narrow: 1370785, needFull: 1370786, cellBox: 1370788, mask: 1370820, sunShading: 1269448, reflecting: 1368820, scissor: 211632, mainRenderer: 1369064 };
  const lakeRenderCache = (opts = {}) => {
    const now = value => value && typeof value.then === 'function' ? value : ({ then(f) { try { return now(f(value)); } catch (err) { return failed(err); } }, catch() { return this; } });
    const failed = err => ({ then() { return this; }, catch(f) { return now(f(err)); } });
    const unwrap = t => { let out; t.then(v => { out = v; }); return out; };
    const code = fs.readFileSync(path.join(ROOT, 'lake-render-cache', 'page.js'), 'utf8');
    const memory = opts.memory || new WebAssembly.Memory({ initial: 64 }), MALLOC0 = 3 << 20;
    const u8 = () => new Uint8Array(memory.buffer), i32 = () => new Int32Array(memory.buffer);
    let brk = MALLOC0;
    const seen = { source: null, imports: null, hud: [], mesh: [], notes: [], timers: [] };
    const model = opts.model || {};
    const exportsObject = Object.assign({
      memory,
      awC: (p, q, n) => { const m = u8(); for (let i = 0; i < n; i++) if (m[p + i] !== m[q + i]) return m[p + i] - m[q + i]; return 0; },
      P() {},
      Q: n => { const at = brk; brk += (n + 15) & ~15; if (brk > memory.buffer.byteLength) return 0; return at; },
    }, model.exports ? model.exports(memory) : { awT() {}, awU: () => 0 });
    const hud = (...args) => { seen.hud.push(args); };
    const mesh = frame => { seen.mesh.push(frame); return model.mesh ? model.mesh(frame, memory) : 0; };
    const fakeWA = {
      Memory: WebAssembly.Memory,
      instantiate(source, imports) { seen.source = source; seen.imports = imports; return now({ instance: { exports: opts.noExports ? { memory } : exportsObject }, module: {} }); },
    };
    const window = { __asciilandsPerfOff: {}, Web_IsInGameReady: () => 1 };
    if (opts.internals) window.__asciiwrapsLakeCacheTest = true;
    const digest = opts.digest || (bytes => require('crypto').createHash('sha256').update(bytes).digest());
    const sandbox = {
      window, WebAssembly: fakeWA, ArrayBuffer, Uint8Array, Int32Array, Float32Array, Object, Map, String, Error, Math, Number, parseInt,
      console: { info: text => seen.notes.push(String(text)) }, localStorage: { getItem: () => (opts.every ? String(opts.every) : null) },
      crypto: { subtle: { digest: (_name, bytes) => now(new Uint8Array(digest(bytes)).buffer) } },
      setInterval: fn => { seen.timers.push(fn); return seen.timers.length; }, clearInterval() {},
    };
    vm.runInNewContext(code, sandbox, { filename: 'lake-render-cache/page.js' });
    const load = (bytes, imports = { a: { D: hud, l: mesh, k: () => 0 }, other: 1 }) => unwrap(fakeWA.instantiate(bytes, imports));
    // A stand-in for the engine's bytes (the model's digest says it is the build): what the page script checks is there.
    const loadModel = () => {
      const synthetic = new Uint8Array(LRC.size);
      synthetic.set([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 3, 3, 0xcc, 0x07, 0, 7, 3, 0x81, 0x02, 0, 10, 3, 0xcc, 0x07, 0]);
      synthetic[23] = 0; // a custom section over the rest
      const rest = LRC.size - 23 - 5; synthetic.set([0, (rest & 0x7f) | 0x80, ((rest >> 7) & 0x7f) | 0x80, ((rest >> 14) & 0x7f) | 0x80, (rest >> 21) & 0x7f], 23);
      for (const at of LRC.terrainCalls) synthetic.set([0x10, 0x9d, 0x02], at);
      synthetic.set([0x10, 0x94, 0x02], LRC.narrowCall);
      load(synthetic);
      seen.timers.forEach(f => f());
    };
    return { memory, u8, i32, seen, window, st: window.__asciiwrapsLakeCache, internals: window.__asciiwrapsLakeCacheTest, load, loadModel, hud, MALLOC0 };
  };
  const modelDigest = () => Buffer.from(LRC.sha256, 'hex');
  const clientWasm = () => {
    const dir = process.env.ASCIIWRAPS_CLIENT_DIR;
    if (!dir) return null;
    return [path.join(dir, 'index.wasm'), path.join(dir, '..', 'wasm', 'index.wasm'), path.join(dir, '..', 'index.wasm')].find(f => fs.existsSync(f)) || null;
  };
  const stubImports = bytes => { const a = {}; for (const im of WebAssembly.Module.imports(new WebAssembly.Module(bytes))) a[im.name] = () => 0; return { a }; };

  test('lake-render-cache: another engine build is loaded exactly as the game sent it', () => {
    for (const make of [() => new Uint8Array(1000), () => { const b = new Uint8Array(LRC.size); b[5] = 1; return b; }]) {
      const m = lakeRenderCache(), bytes = make(), imports = { a: { D: m.hud, l: () => 0 } };
      m.load(bytes, imports);
      assert(m.seen.source === bytes && m.seen.imports === imports, 'the engine or its imports were changed');
      assert(m.st.patched === false && /left as it is/.test(m.st.note) && m.seen.notes.length === 1, 'no note: ' + m.seen.notes.join('|'));
    }
    // The build it knows, but the mod cannot get what it needs from it: loaded again as the game sent it.
    const file = clientWasm();
    if (file) {
      const m = lakeRenderCache({ noExports: true }), bytes = new Uint8Array(fs.readFileSync(file)), imports = { a: { D: m.hud, l: () => 0 } };
      m.load(bytes, imports);
      assert(m.seen.source === bytes && m.seen.imports === imports && m.st.patched === false, 'a failed change was not undone');
    }
  });

  test('lake-render-cache: the changed engine is the game\'s engine but for three calls, one added function and four exports', () => {
    const file = clientWasm();
    if (!file) { results.skipped.push('lake-render-cache engine checks (no index.wasm beside ASCIIWRAPS_CLIENT_DIR)'); return; }
    const m = lakeRenderCache(), bytes = new Uint8Array(fs.readFileSync(file));
    assert(require('crypto').createHash('sha256').update(bytes).digest('hex') === LRC.sha256, 'index.wasm is another build than the mod was written for');
    m.load(bytes);
    const out = m.seen.source;
    assert(out !== bytes && m.st.patched === true && m.st.note === 'applied', 'not applied: ' + m.st.note);
    assert(WebAssembly.validate(out), 'the changed engine does not validate');
    const before = new WebAssembly.Module(bytes), after = new WebAssembly.Module(out);
    const names = mod => WebAssembly.Module.exports(mod).map(e => e.kind + ' ' + e.name);
    assert(JSON.stringify(names(after)) === JSON.stringify([...names(before), 'function awT', 'function awC', 'function awU', 'function awN']), 'exports differ by more than the four added');
    assert(JSON.stringify(WebAssembly.Module.imports(after)) === JSON.stringify(WebAssembly.Module.imports(before)), 'imports differ');
    // Section by section: all the same, except one more function (type, body), four more exports, and in the
    // code the three calls (two bytes each).
    const sections = b => { const list = []; let p = 8; while (p < b.length) { const id = b[p++]; let size = 0, s = 0, x; do { x = b[p++]; size += (x & 0x7f) * 2 ** s; s += 7; } while (x & 0x80); list.push({ id, at: p, size }); p += size; } return list; };
    const sa = sections(bytes), sb = sections(out);
    assert(sa.map(s => s.id).join() === sb.map(s => s.id).join(), 'sections differ');
    const calls = [...LRC.terrainCalls, LRC.narrowCall];
    for (const [i, a] of sa.entries()) {
      const b = sb[i], grown = { 3: 1, 7: 26, 10: null }[a.id];
      if (grown === undefined) { assert(a.size === b.size && Buffer.compare(bytes.subarray(a.at, a.at + a.size), out.subarray(b.at, b.at + b.size)) === 0, 'section ' + a.id + ' differs'); continue; }
      if (a.id !== 10) { assert(b.size === a.size + grown, 'section ' + a.id + ' grew by ' + (b.size - a.size)); continue; }
      const differ = [];
      for (let k = 2; k < a.size; k++) if (bytes[a.at + k] !== out[b.at + k]) differ.push(a.at + k);
      assert(JSON.stringify(differ) === JSON.stringify(calls.flatMap(at => [at + 1, at + 2]).sort((x, y) => x - y)), 'code differs at ' + differ.slice(0, 12).join(','));
      // The added function: 16 parameters in, the gate, then the render function with the same 16.
      const added = [...out.subarray(b.at + a.size, b.at + b.size)];
      assert(added[0] === added.length - 1 && added.slice(-4).join() === [0x10, 0x94, 0x02, 0x0b].join(), 'the added function does not end in call 276');
    }
    for (const at of LRC.terrainCalls) assert(bytes[at] === 0x10 && bytes[at + 1] === 0x9d && bytes[at + 2] === 0x02, 'not call 285 at ' + at);
    assert(bytes[LRC.narrowCall] === 0x10 && bytes[LRC.narrowCall + 1] === 0x94 && bytes[LRC.narrowCall + 2] === 0x02, 'not call 276');
    // The imports object the engine gets passes every other HUD call on unchanged.
    assert(m.seen.imports.other === 1 && typeof m.seen.imports.a.k === 'function', 'other imports lost');
    m.seen.imports.a.D(11, 22, 33, 44, 1); m.seen.imports.a.D(1, 5, 3, 129, 0); m.seen.imports.a.D(1, 5, 3, 131, 65535);
    assert(JSON.stringify(m.seen.hud) === JSON.stringify([[11, 22, 33, 44, 1], [1, 5, 3, 129, 0], [1, 5, 3, 131, 65535]]), 'HUD calls not passed on');

    // The real changed engine, run: the added function asks the gate (level bits, 131) and returns without
    // rendering when the gate set the byte; the engine's memcmp compares.
    const calledWith = [];
    let mem = null;
    const imports = stubImports(out);
    imports.a.D = (a, b, c, d, e) => { calledWith.push([a, b, c, d, e]); if (d === 131) new Uint8Array(mem.buffer)[a] = 1; };
    const e = new WebAssembly.Instance(after, imports).exports;
    mem = Object.values(e).find(v => v instanceof WebAssembly.Memory);
    e.awN(1, 2n, 3, 4, 1053, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
    assert(JSON.stringify(calledWith) === JSON.stringify([[LA.needFull, 5, new Int32Array(new Float32Array([1053]).buffer)[0], 131, 0x7fffffff]]), 'gate call: ' + JSON.stringify(calledWith));
    const top = mem.buffer.byteLength, bytes8 = new Uint8Array(mem.buffer);
    bytes8.fill(7, top - 9000, top - 8000); bytes8.fill(7, top - 5000, top - 4000);
    assert(e.awC(top - 9000, top - 5000, 1000) === 0, 'memcmp: equal blocks differ');
    bytes8[top - 4500] = 9;
    assert(e.awC(top - 9000, top - 5000, 1000) !== 0, 'memcmp: different blocks equal');
  });

  test('lake-render-cache: the map between two camera positions agrees with the engine\'s own screen-to-world function', () => {
    const file = clientWasm();
    if (!file) return;
    const bytes = new Uint8Array(fs.readFileSync(file)), m = lakeRenderCache({ internals: true });
    m.load(bytes);
    const e = new WebAssembly.Instance(new WebAssembly.Module(m.seen.source), stubImports(m.seen.source)).exports;
    const mem = Object.values(e).find(v => v instanceof WebAssembly.Memory), top = mem.buffer.byteLength, R = [top - 200000, top - 100000], scratch = top - 300000;
    const T = m.internals, dv = new DataView(mem.buffer);
    T.engine(e, mem, scratch);
    // The fields the engine's function reads (perspective branch), filled with a camera of our own.
    const camera = (r, c) => {
      new Uint8Array(mem.buffer).fill(0, r, r + 12528); dv.setUint8(r + 12077, 1); dv.setInt32(r + 11808, c.gen, true);
      const cs = Math.cos(c.yaw) * c.scale, sn = Math.sin(c.yaw) * c.scale;
      dv.setFloat64(r + 11960, cs, true); dv.setFloat64(r + 11968, -sn, true); dv.setFloat64(r + 11976, sn * 0.5, true); dv.setFloat64(r + 11984, cs * 0.5, true);
      dv.setFloat64(r + 12000, c.zx, true); dv.setFloat64(r + 12008, c.tx, true); dv.setFloat64(r + 12016, c.ty, true);
      dv.setFloat32(r + 12240, c.px, true); dv.setFloat32(r + 12244, c.py, true); dv.setFloat32(r + 12252, c.ox, true); dv.setFloat32(r + 12256, c.oy, true);
      dv.setFloat32(r + 12264, 386, true); dv.setFloat32(r + 12268, 205, true);
    };
    const un = (r, x, y, z) => { const p = scratch + 800; dv.setInt32(p, x, true); dv.setInt32(p + 4, y, true); dv.setInt32(p + 8, z, true); return e.awU(r, p, p + 16) ? [dv.getFloat32(p + 16, true), dv.getFloat32(p + 20, true)] : null; };
    let tried = 0, worst = 0, mapped = 0;
    for (let round = 0; round < 150; round++) {
      const a = { gen: round * 2 + 1, yaw: rnd() * 6.28, scale: 1 + rnd() * 3, zx: rnd() * 0.2, tx: rnd() * 2000 - 1000, ty: rnd() * 2000 - 1000, px: (rnd() - 0.5) * 0.002, py: (rnd() - 0.5) * 0.002, ox: rnd() * 400, oy: rnd() * 300 };
      const b = Object.assign({}, a, { gen: round * 2 + 2, tx: a.tx + (rnd() - 0.5) * 12, ty: a.ty + (rnd() - 0.5) * 12, ox: a.ox + (rnd() - 0.5) * 4, oy: a.oy + (rnd() - 0.5) * 4 });
      camera(R[0], a); camera(R[1], b);
      const z = 1053, box = [40 + Math.floor(rnd() * 60), 30 + Math.floor(rnd() * 40), 200 + Math.floor(rnd() * 150), 120 + Math.floor(rnd() * 70)];
      const then = T.planeMap(R[0], box, z), nowMap = T.planeMap(R[1], box, z);
      if (!then || !nowMap) continue;
      const map = T.motionMap(nowMap, then, box);
      if (typeof map === 'string') continue;
      mapped++;
      for (let k = 0; k < 20; k++) {
        const x = box[0] + Math.floor(rnd() * (box[2] - box[0])), y = box[1] + Math.floor(rnd() * (box[3] - box[1])), wb = un(R[1], x, y, z);
        if (!wb) continue;
        const [u, v] = T.apply(map.h, x - map.nowCx, y - map.nowCy), px = u + map.thenCx, py = v + map.thenCy, rx = Math.round(px), ry = Math.round(py);
        const wa = un(R[0], rx, ry, z), wa1 = un(R[0], rx + 1, ry, z), wa2 = un(R[0], rx, ry + 1, z);
        if (!wa || !wa1 || !wa2) continue;
        // The world point at the mapped (fractional) cell of the old camera, from the engine's answers around it,
        // against the world point of the cell under the new camera: the same point of the lake plane.
        const fx = px - rx, fy = py - ry, at = [wa[0] + (wa1[0] - wa[0]) * fx + (wa2[0] - wa[0]) * fy, wa[1] + (wa1[1] - wa[1]) * fx + (wa2[1] - wa[1]) * fy];
        const cell = Math.min(Math.hypot(wa1[0] - wa[0], wa1[1] - wa[1]), Math.hypot(wa2[0] - wa[0], wa2[1] - wa[1]));
        tried++; worst = Math.max(worst, Math.hypot(at[0] - wb[0], at[1] - wb[1]) / cell);
      }
    }
    assert(mapped > 60 && tried > 1000, `only ${mapped} camera pairs mapped, ${tried} points`);
    assert(worst < 0.05, `the map is off by up to ${worst.toFixed(3)} cells`);
  });

  // A model of the engine's lake render, for the two tests below. The lake plane carries a pattern (squares of
  // PATTERN world units); the camera looks at it with a mild perspective and moves. Samples are W x H, cells
  // (W - 4) / 2 x (H - 4) / 2; a cell coordinate c is the sample coordinate 2c + 2, as in the engine.
  const lakeModel = () => {
    const W = 132, H = 100, CW = (W - 4) / 2, CH = (H - 4) / 2, PATTERN = 24, R_MAIN = 1 << 21, R = R_MAIN + 65536, SAMPLES = R + 100000, SUN = SAMPLES + 200000, INVD = SUN + 100000, FRAME = INVD + 100000, MASK = FRAME + 4096, STACK = 1 << 20, TERRAIN = 5000;
    const cam = { x: 500, y: 300, q: 0.002 }, counts = { terrain: 0, mesh: 0 };
    // z: height; what stands higher is nearer the camera and moves more when the camera does.
    const DOCK_UP = 200, bits = v => new Int32Array(new Float32Array([v]).buffer)[0];
    const world = (cx, cy, z = state.level) => { const k = 1 / (1 + cam.q * cy + 0.002 * (z - state.level)); return [cam.x + cx * k, cam.y + cy * 1.5 * k]; };
    const pattern = (wx, wy, salt) => (Math.imul((Math.floor(wx / PATTERN) * 73856093) ^ (Math.floor(wy / PATTERN) * 19349663) ^ salt, 2654435761) >>> 0);
    const state = { level: 1053, generation: 1, narrow: 1, lakeOn: 1, sun: 0, key: new Uint8Array(208), box: [6, 5, CW - 6, CH - 5], scissor: [4, 4, W - 4, H - 4], dock: [520, 330, 560, 350], stamp: 0 };
    const exportsFor = memory => ({
      awU(renderer, p, out) { const w = new Int32Array(memory.buffer), f = new Float32Array(memory.buffer), [x, y] = world(w[p >> 2], w[(p + 4) >> 2], w[(p + 8) >> 2]); f[out >> 2] = x; f[(out + 4) >> 2] = y; return 1; },
      awT(a, b, c, d, r) {
        counts.terrain++;
        const w = new Int32Array(memory.buffer), m = new Uint8Array(memory.buffer), refl = m[LA.reflecting] === 1, s = [w[LA.scissor >> 2], w[(LA.scissor + 4) >> 2], w[(LA.scissor + 8) >> 2], w[(LA.scissor + 12) >> 2]];
        for (let y = s[1]; y < s[3]; y++) for (let x = s[0]; x < s[2]; x++) {
          const [wx, wy] = world((x + 0.5 - 2) / 2, (y + 0.5 - 2) / 2), at = (SAMPLES >> 2) + (y * W + x) * 2;
          if (!refl) { w[at] = (pattern(wx, wy, 1) & 0xffff) | (state.generation << 16 & 0xff0000); w[at + 1] = bits(state.level); }
          else if (pattern(wx, wy, 2) % 3 === 0) w[at] ^= 0x4000;
        }
      },
    });
    // The GPU mesh pass: a deck DOCK_UP above the lake (mesh samples: bit 27 set, 15-bit colour, their height),
    // the sun byte, the fog depth.
    const mesh = (frame, memory) => {
      counts.mesh++;
      const w = new Int32Array(memory.buffer), m = new Uint8Array(memory.buffer), f = frame >> 2, refl = w[f + 4] !== 0, s = [w[f + 8], w[f + 9], w[f + 10], w[f + 11]];
      for (let y = s[1]; y < s[3]; y++) for (let x = s[0]; x < s[2]; x++) {
        const [wx, wy] = world((x + 0.5 - 2) / 2, (y + 0.5 - 2) / 2, state.level + DOCK_UP), at = (SAMPLES >> 2) + (y * W + x) * 2;
        const inside = wx >= state.dock[0] && wx < state.dock[2] && wy >= state.dock[1] && wy < state.dock[3];
        if (refl) { if (inside) w[at] ^= 0x200; continue; }
        if (inside) { w[at] = (0x09 << 24) | (pattern(wx, wy, 3) & 0x7fff); w[at + 1] = bits(state.level + DOCK_UP); m[SUN + y * W + x] = 200; w[(INVD >> 2) + y * W + x] = 0x3f000000 + (pattern(wx, wy, 4) & 0xff); }
      }
      return 1;
    };
    // One frame of the engine's lake loop for one lake: [gate, narrow render,] maybe a full render.
    // imports: the D and l the engine got (or the model's own, for the plain run).
    const frame = (memory, D, l, plain) => {
      const m = new Uint8Array(memory.buffer), w = new Int32Array(memory.buffer), f32 = new Float32Array(memory.buffer);
      const render = narrow => {
        const c = STACK + 4096, r = R;
        w[LA.mainRenderer >> 2] = R_MAIN; w[R_MAIN >> 2] = R;
        w[(r + 11812) >> 2] = W; w[(r + 11816) >> 2] = H; w[(r + 11820) >> 2] = SAMPLES; f32[(r + 12056) >> 2] = state.level;
        m.fill(0, c, c + 736); m.set(state.key, c + 528); w[(c + 528 + 8) >> 2] = state.generation; f32[(c + 528 + 128) >> 2] = state.level;
        new Float64Array(memory.buffer, c + 528 + 24, 3).set([cam.x, cam.y, cam.q]);
        new Float64Array(memory.buffer, c, 2).set([cam.x, cam.y]);
        const s = narrow ? state.scissor : [0, 0, W, H];
        w.set(s, LA.scissor >> 2); w.set(state.box, LA.cellBox >> 2); w[LA.mask >> 2] = MASK;
        m[LA.lake] = state.lakeOn; m[LA.narrow] = narrow ? 1 : 0; m[LA.sunShading] = state.sun; m[LA.reflecting] = 0;
        for (let i = 0; i < W * H; i++) { w[(SAMPLES >> 2) + i * 2] = 0; w[(SAMPLES >> 2) + i * 2 + 1] = 0x7f7fffff; m[SUN + i] = 0; w[(INVD >> 2) + i] = 0; }
        D(TERRAIN, 5, c, 129, r);
        const fr = FRAME >> 2;
        w.fill(0, fr, fr + 32); w[fr] = W; w[fr + 1] = H; w[fr + 2] = SAMPLES; w[fr + 3] = SUN; w[fr + 4] = 0; w.set(s, fr + 8); w[fr + 29] = INVD; w[fr + 13] = state.stamp;
        l(FRAME);
        m[LA.reflecting] = 1;
        D(TERRAIN, 5, c, 129, r);
        w[fr + 4] = 1; w[fr + 29] = 0;
        l(FRAME);
        m[LA.reflecting] = 0;
      };
      for (let cy = 0; cy < CH; cy++) for (let cx = 0; cx < CW; cx++) m[MASK + cy * CW + cx] = cx >= state.box[0] && cx < state.box[2] && cy >= state.box[1] && cy < state.box[3] ? 1 : 0;
      if (state.narrow) {
        m[LA.needFull] = 0;
        if (plain) render(true); else { D(LA.needFull, 5, new Int32Array(new Float32Array([state.level]).buffer)[0], 131, 0x7fffffff); if (!m[LA.needFull]) render(true); }
        if (state.reflections || m[LA.needFull]) { m[LA.needFull] = 0; render(false); }
      } else render(false);
      D(4, 5, 6, 7, 1);   // the HUD's own call
    };
    const samples = memory => new Int32Array(memory.buffer, SAMPLES, W * H * 2).slice();
    // Whether two states of the memory show the same: everything alike, except that outside the lake's cells the
    // samples (and their sun bytes and fog depth) may differ, and so may the scissor and the narrow flag (a full
    // render where the engine's own frame had a narrow one covers more, and shows the same in the lake).
    const shows = (got, want, limit) => {
      const skip = [[LA.scissor, LA.scissor + 16], [LA.narrow, LA.narrow + 1], [FRAME + 32, FRAME + 48], [SAMPLES, SAMPLES + W * H * 8], [SUN, SUN + W * H], [INVD, INVD + W * H * 4]].sort((a, b) => a[0] - b[0]);
      let i = 0;
      for (const [from, to] of [...skip, [limit, limit]]) { for (; i < from; i++) if (got[i] !== want[i]) return 'memory differs at ' + i; i = to; }
      const g32 = new Int32Array(got.buffer, 0, limit >> 2), w32 = new Int32Array(want.buffer, 0, limit >> 2);
      for (let cy = state.box[1]; cy < state.box[3]; cy++) for (let cx = state.box[0]; cx < state.box[2]; cx++) for (let k = 0; k < 4; k++) {
        const at = (cy * 2 + 2 + (k >> 1)) * W + cx * 2 + 2 + (k & 1);
        if (g32[(SAMPLES >> 2) + at * 2] !== w32[(SAMPLES >> 2) + at * 2] || g32[(SAMPLES >> 2) + at * 2 + 1] !== w32[(SAMPLES >> 2) + at * 2 + 1]) return 'a lake sample differs: ' + at;
        if (got[SUN + at] !== want[SUN + at] || g32[(INVD >> 2) + at] !== w32[(INVD >> 2) + at]) return 'the sun byte or fog depth of a lake sample differs: ' + at;
      }
      return '';
    };
    return { W, H, CW, CH, cam, state, counts, exportsFor, mesh, frame, samples, shows, SAMPLES, SUN, INVD };
  };

  test('lake-render-cache: camera still, an answered terrain query leaves the engine\'s memory exactly as the query itself would', () => {
    for (const mode of ['reuse', 'verify', 'off']) {
      const L = lakeModel(), m = lakeRenderCache({ digest: modelDigest, model: { exports: L.exportsFor, mesh: L.mesh } });
      m.loadModel();
      assert(m.st.patched, 'not applied: ' + m.st.note);
      if (mode === 'verify') m.st.verify = true;
      if (mode === 'off') m.window.__asciilandsPerfOff.lakeRenderCache = true;
      const plain = { D: (a, b, c, d, r) => { if (r > 65535 && d === 129) L.exportsFor(m.memory).awT(a, b, c, d, r); }, l: f => L.mesh(f, m.memory) };
      const D = m.seen.imports.a.D, l = m.seen.imports.a.l, S = L.state;
      let answered = 0, hud = 0, changed = false;   // never two changes in a row: the frame after a change is a still one
      for (let f = 0; f < 500; f++) {
        // Nothing moves; now and then something a query reads changes.
        const p = changed ? 1 : rnd();
        changed = p < 0.09;
        if (p < 0.02) S.key[Math.floor(rnd() * 8) + 16] ^= 1 << Math.floor(rnd() * 8);
        else if (p < 0.03) S.generation++;
        else if (p < 0.05) S.dock[0] += 1;                       // something moved in the lake view (the reflection's samples differ)
        else if (p < 0.06) S.sun = S.sun ? 0 : 1;
        else if (p < 0.07) S.lakeOn = S.lakeOn ? 0 : 1;
        else if (p < 0.08) S.narrow = S.narrow ? 0 : 1;
        else if (p < 0.09) S.reflections = !S.reflections;
        const before = m.u8().slice(0, m.MALLOC0);
        L.frame(m.memory, plain.D, plain.l, true);
        const want = m.u8().slice(0, m.MALLOC0);
        m.u8().set(before);
        const t0 = L.counts.terrain, h0 = m.seen.hud.length;
        L.frame(m.memory, D, l, false);
        // (After reflections in the lake the gate skips narrow renders for a while: the full one shows the same.)
        const differs = L.shows(m.u8().slice(0, m.MALLOC0), want, m.MALLOC0);
        if (differs) throw new Error(`${mode}: frame ${f}: ${differs}`);
        const made = L.counts.terrain - t0;
        answered += made < 2 ? 1 : 0;
        hud += m.seen.hud.length - h0;
        if (mode === 'off') assert(m.st.hits === 0 && m.st.narrowSkipped === 0, 'worked while off');
      }
      assert(hud === 500, 'HUD calls lost');
      // (Only the rare frame that is both right after a change and the gate's narrow retry is put together from the last one.)
      assert(m.st.reused < 10, 'approximated with a still camera: ' + m.st.reused);
      if (mode === 'reuse') assert(m.st.hits > 100 && m.st.mismatches === 0, `only ${m.st.hits} queries answered`);
      if (mode === 'verify') assert(m.st.verified > 100 && m.st.mismatches === 0 && m.st.hits === 0, `verify: ${m.st.verified} compared, ${m.st.mismatches} differ`);
      void answered;
    }
  });

  test('lake-render-cache: camera moving, every second lake render is put together from the last one, and follows the camera', () => {
    const run = (opts = {}) => {
      const L = lakeModel(), m = lakeRenderCache({ digest: modelDigest, model: { exports: L.exportsFor, mesh: L.mesh }, every: opts.every });
      m.loadModel();
      if (opts.off) m.window.__asciilandsPerfOff.lakeMotion = true;
      if (opts.measure) m.st.measure = true;
      Object.assign(L.state, opts.state || {});
      const plain = { D: (a, b, c, d, r) => { if (r > 65535 && d === 129) L.exportsFor(m.memory).awT(a, b, c, d, r); }, l: f => L.mesh(f, m.memory) };
      const D = m.seen.imports.a.D, l = m.seen.imports.a.l, out = { approx: 0, real: 0, share: [], stale: [], deck: [], exact: 0, L, m };
      const inLake = (x, y) => { const cx = (x - 2) >> 1, cy = (y - 2) >> 1; return cx >= L.state.box[0] && cx < L.state.box[2] && cy >= L.state.box[1] && cy < L.state.box[3]; };
      let last = null;
      for (let f = 0; f < (opts.frames || 60); f++) {
        // The camera walks: about 1.5 cells a frame, with a jump where asked.
        L.cam.x += 1.3; L.cam.y += 0.9;
        if (opts.jumpAt === f) { L.cam.x += 400; L.cam.y -= 200; }
        if (opts.still && f >= opts.still) { L.cam.x -= 1.3; L.cam.y -= 0.9; }
        const before = m.u8().slice(0, m.MALLOC0);
        L.frame(m.memory, plain.D, plain.l, true);
        const want = L.samples(m.memory), wantAll = m.u8().slice(0, m.MALLOC0);
        m.u8().set(before);
        const t0 = L.counts.terrain, g0 = L.counts.mesh;
        L.frame(m.memory, D, l, false);
        const got = L.samples(m.memory), approximated = L.counts.terrain === t0 && L.counts.mesh === g0;
        const differ = (a, b) => { let n = 0, d = 0; for (let y = 0; y < L.H; y++) for (let x = 0; x < L.W; x++) if (inLake(x, y)) { n++; if (a[(y * L.W + x) * 2] !== b[(y * L.W + x) * 2]) d++; } return d / n; };
        if (approximated) {
          out.approx++; out.share.push(differ(got, want));
          // The deck's own samples (it stands above the plane, so it moves by more than the water does).
          { let n = 0, d = 0; for (let i = 0; i < L.W * L.H; i++) if ((want[i * 2] >>> 24) & 8) { n++; if (got[i * 2] !== want[i * 2]) d++; } if (n > 200) out.deck.push(d / n); }
          if (last) out.stale.push(differ(last, want));   // what leaving the old samples where they were would give
        } else {
          out.real++;
          if (!L.shows(m.u8().slice(0, m.MALLOC0), wantAll, m.MALLOC0)) out.exact++;
          last = got;
        }
        out.lastApproximated = approximated;
        if (opts.each) opts.each(f, approximated, out);
      }
      return out;
    };
    const mean = list => list.reduce((a, b) => a + b, 0) / (list.length || 1);
    // Default: one real render in two.
    const a = run();
    assert(a.deck.length > 20 && mean(a.deck) < 0.12, `the deck above the water differs in ${(mean(a.deck) * 100).toFixed(1)}% of its samples`);
    assert(a.approx >= 28 && a.approx <= 30 && a.real >= 30, `approximated ${a.approx} of 60 frames`);
    assert(a.exact === a.real, 'a real render differs from the engine\'s own');
    assert(a.m.st.reused === a.approx, 'counter: ' + a.m.st.reused);
    // The pattern's squares are 24 world units, a sample about half a unit: only samples at the squares' and the
    // dock's edges can land on the other side (the nearest kept sample is up to half a sample off).
    assert(mean(a.share) < 0.05 && Math.max(...a.share) < 0.09, `approximation differs in ${(mean(a.share) * 100).toFixed(1)}% of the lake's samples (worst ${(Math.max(...a.share) * 100).toFixed(1)}%)`);
    assert(mean(a.stale) > mean(a.share) * 2.5, `following the camera gains too little: ${(mean(a.stale) * 100).toFixed(1)}% without, ${(mean(a.share) * 100).toFixed(1)}% with`);
    // every = 3: two in three; every = 1 and the off key: none.
    const three = run({ every: 3 });
    assert(three.approx >= 38 && three.approx <= 40, `every 3: ${three.approx} of 60`);
    assert(mean(three.share) < 0.07, `every 3 differs in ${(mean(three.share) * 100).toFixed(1)}%`);
    for (const none of [run({ every: 1 }), run({ off: true })]) assert(none.approx === 0 && none.exact === none.real && none.real === 60, 'approximated while it should not');
    // A jump: that frame is rendered for real, whatever its turn.
    for (const jumpAt of [20, 21]) run({ jumpAt, each: (f, approximated) => { if (f === jumpAt) assert(!approximated, 'approximated across a jump'); } });
    // New terrain (its generation) and another level: real.
    const gen = run({ each: (f, approximated, o) => { if (f === 29 || f === 30) o.L.state.generation++; if (f === 30 || f === 31) assert(!approximated, 'approximated across a terrain change'); } });
    assert(gen.approx > 20, 'stopped approximating');
    // Standing still again: the first still frame is real and exact, and so is every one after.
    run({ still: 30, each: (f, approximated) => { if (f > 30) assert(!approximated, 'approximated while still'); } });
    // The engine's full render after a narrow one (reflections in the lake): the narrow one is skipped once the
    // last frame ended in full, and the picture is still the full render's.
    const refl = run({ state: { reflections: true } });
    assert(refl.m.st.narrowSkipped >= 50, `only ${refl.m.st.narrowSkipped} narrow renders skipped`);
    assert(refl.exact === refl.real && refl.approx >= 25, `with reflections: ${refl.approx} approximated, ${refl.exact}/${refl.real} exact`);
    assert(mean(refl.share) < 0.05, `with reflections differs in ${(mean(refl.share) * 100).toFixed(1)}%`);
    // Measure mode: nothing is approximated, every frame is the engine's own, and the drift is reported.
    const q = run({ measure: true });
    assert(q.approx === 0 && q.exact === 60, `measure mode showed ${q.approx} approximated frames, ${q.exact} exact`);
    const d = q.m.st.drift, report = q.m.st.driftReport();
    assert(d.frames >= 27 && d.cells > 10000 && d.samples === d.cells * 4, `drift: ${JSON.stringify(d)}`);
    assert(report.samplesDiffer > 0 && report.samplesDiffer < 0.06 && report.cellsDiffer >= report.samplesDiffer && report.cellsDiffer < 0.15, `drift report: ${JSON.stringify(report)}`);
    assert(d.colourSamples > 0 && report.meanColourError >= 0 && report.meanColourError < 40 && d.heightSamples > 0 && report.meanHeightError < 8 && report.cellsNoticeable <= report.cellsDiffer, `drift report: ${JSON.stringify(report)}`);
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
  run().then(r => {
    for (const s of r.skipped) console.log('builtin mods tests: skipped ' + s);
    console.log(`builtin mods tests: ${r.passed} passed, ${r.failed} failed`);
    process.exit(r.failed ? 1 : 0);
  });
}
