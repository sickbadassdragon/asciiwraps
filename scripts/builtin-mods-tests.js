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
      Without it, this part is skipped with a note. */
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

  test('bundled manifests: format 2, Game Optimization, on by default unless experimental', () => {
    for (const { id, info: { manifest: mf } } of mods) {
      assert(mf.format === 2, `${id}: format ${mf.format}`);
      assert(mf.type === 'Game Optimization', `${id}: type ${mf.type}`);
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
  return results;
}

module.exports = { run, RENAMES };
if (require.main === module) {
  const r = run();
  for (const s of r.skipped) console.log('builtin mods tests: skipped ' + s);
  console.log(`builtin mods tests: ${r.passed} passed, ${r.failed} failed`);
  process.exit(r.failed ? 1 : 0);
}
