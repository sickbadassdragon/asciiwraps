'use strict';
/* Tests for the mod index (src/mod-index.js) and its side of the mods
   folder (src/mod-folder.js: installFromIndex, removeForIndex, the removed
   ids and index copies in seed). Plain node, no Electron, no network: fetch
   is mocked, the mods folder is a temporary one, and every key is made
   fresh for the run (the real signing key is never read). Run by
   scripts/check.js (npm run check).

   Covered: a valid signature accepted; a bad signature, a tampered entry and
   one file's signature passed off as the other's refused; a lower sequence
   (also after a restart) refused; a removed id uninstalled, blocked from
   download, manual install and seeding, with a notice; an unverified removed
   index ignored; autoDownload with the setting on and off; a mod without
   autoDownload not downloaded on its own but updated once installed, its
   off switch kept; a deleted mod not downloaded again; hash and size
   mismatches, disallowed hosts (in the index and in a redirect), http, too
   large answers and timeouts refused; offline start with the cached copies;
   packages with a data folder, with extra files or signed by another key;
   uri.json (the share links' routes): its checks (names, ids, duplicates,
   size), signature and sequence, the app's own copy seeded, the fetch at
   launch and on demand, route -> id, and build-index's route rules. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const format = require('../src/scriptmod-format.js');
const modFolder = require('../src/mod-folder.js');
const modIndex = require('../src/mod-index.js');
const { zipEntries } = require('./zip.js');

const results = { passed: 0, failed: 0 };
async function test(name, fn) {
  try { await fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }
async function refused(fn, pattern) {
  try { await fn(); } catch (err) {
    if (pattern) assert(pattern.test(err.message), `message "${err.message}" does not match ${pattern}`);
    return err.message;
  }
  throw new Error('was not refused');
}

const keyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKey };
};

const BASE = 'https://raw.githubusercontent.com/test/repo/main/index/';
const REL = 'https://github.com/test/repo/releases/download/mods/';

let scratch;
let counter = 0;
const fresh = name => path.join(scratch, `${name}-${++counter}`);

// A signed mod folder: { dir, info }. opts: version, type, defaultEnabled,
// data ({ name: Buffer }) and key (the signer).
function makeMod(id, { version = '1.0.0', type = 'Game Optimization', defaultEnabled = true, data = null, key }) {
  const dir = fresh('src-' + id);
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    format: 2, id, name: 'Mod ' + id, version, author: 'tester', type, description: 'A test.',
    defaultEnabled, offKey: id.replace(/-./g, s => s[1].toUpperCase()).replace(/^[^a-z]/, 'x'), page: 'page.js',
    ...(data ? { data: 'tiles' } : {}),
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, 'page.js'), `window.__test_${id.replace(/-/g, '_')} = ${JSON.stringify(version)};\n`);
  if (data) {
    fs.mkdirSync(path.join(dir, 'tiles'));
    for (const [n, b] of Object.entries(data)) fs.writeFileSync(path.join(dir, 'tiles', n), b);
  }
  const unsigned = format.readFolder(dir, [key.publicPem], { withoutSignature: true });
  fs.writeFileSync(path.join(dir, 'signature.txt'), format.sign(unsigned.message, key.privateKey) + '\n');
  return { dir, info: format.readFolder(dir, [key.publicPem]) };
}

// The package as scripts/build-index.js makes it. Returns { file, bytes, entry }.
function makePackage(mod, { extra = [], autoDownload = true } = {}) {
  const { info, dir } = mod;
  const m = info.manifest;
  const name = `${m.id}-${m.version}${m.data ? '.zip' : '.asciimod'}`;
  const file = path.join(fresh('pkg'), name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  zipEntries([
    { name: 'manifest.json', data: fs.readFileSync(path.join(dir, 'manifest.json')) },
    ...Object.entries(info.scripts).map(([n, d]) => ({ name: n, data: d })),
    { name: 'signature.txt', data: info.signature + '\n' },
    ...(m.data ? Object.entries(info.data).map(([n, d]) => ({ name: `${m.data}/${n}`, data: d })) : []),
    ...extra,
  ], file, { mtime: new Date(2020, 0, 1) });
  const bytes = fs.readFileSync(file);
  return {
    file, bytes,
    entry: { id: m.id, name: m.name, version: m.version, type: m.type, autoDownload, url: REL + name, sha256: format.sha256(bytes), size: bytes.length },
  };
}

// A builtin-mods-like folder holding one mod (listBundled wants <dir>\<id>\).
function bundledOf(mod, keys) {
  const root = fresh('bundle');
  fs.cpSync(mod.dir, path.join(root, mod.info.manifest.id), { recursive: true });
  return modFolder.listBundled(root, keys);
}

const indexBytes = (kind, value) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
function signed(kind, value, key) {
  const bytes = indexBytes(kind, value);
  return { bytes, sig: modIndex.signIndex(kind, bytes, key.privateKey) };
}
const modsIndex = (sequence, mods) => ({ format: 1, kind: 'mods', sequence, mods });
const removedIndex = (sequence, removed) => ({ format: 1, kind: 'removed', sequence, removed });

// A mocked fetch over a table of url -> Buffer | { status, headers, body } |
// function; records every request and checks what it sends.
function mockFetch(table) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push(url);
    assert(opts.redirect === 'manual', 'redirects must be followed by hand');
    assert(opts.credentials === 'omit', 'credentials must be omitted');
    const h = opts.headers || {};
    assert(!Object.keys(h).some(k => /^(cookie|authorization)$/i.test(k)), 'sends a cookie or authorization header');
    let v = table[url];
    if (typeof v === 'function') v = await v(opts);
    if (v === undefined) return new Response('not found', { status: 404 });
    if (Buffer.isBuffer(v) || typeof v === 'string') return new Response(v, { status: 200 });
    return new Response(v.body === undefined ? null : v.body, { status: v.status || 200, headers: v.headers || {} });
  };
  fn.calls = calls;
  return fn;
}
const serve = (table, kind, s) => { table[BASE + modIndex.KINDS[kind]] = s.bytes; table[BASE + modIndex.KINDS[kind] + '.sig'] = s.sig; };

// The app's side, as scriptmods.js does it, on a temporary mods folder.
function makeHost(modsDir, state, keys) {
  let removed = new Map();
  return {
    state,
    removed: () => removed,
    installed() {
      const out = {};
      let names = [];
      try { names = fs.readdirSync(modsDir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name); } catch {}
      for (const id of names) {
        try {
          const info = format.readFolder(path.join(modsDir, id), keys);
          out[id] = { name: info.manifest.name, version: info.manifest.version, verified: info.verified, modified: false };
        } catch {}
      }
      return out;
    },
    declined: id => modFolder.isDeclined(state, id),
    install: async (info, dir) => modFolder.installFromIndex({ info, fromDir: dir, modsDir, state, keys }),
    remove: async id => modFolder.removeForIndex({ id, modsDir, state }),
    setRemoved: map => { removed = map; },
  };
}

async function run() {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-mod-index-test-'));
  try { await tests(); }
  finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  return results;
}

async function tests() {
  const key = keyPair();
  const other = keyPair();
  const keys = [key.publicPem];
  const opt = makePackage(makeMod('opt-one', { key }));
  const opt2 = makePackage(makeMod('opt-two', { key }));
  const far1 = makePackage(makeMod('far-view', { key, type: 'Interface', data: { 'a.bin': Buffer.from([1, 2, 3]), 'index.json': Buffer.from('{}') } }), { autoDownload: false });
  const far2 = makePackage(makeMod('far-view', { key, version: '1.1.0', type: 'Interface', data: { 'a.bin': Buffer.from([1, 2, 4]), 'index.json': Buffer.from('{}') } }), { autoDownload: false });

  // ---------------------------------------------------------------- signatures and sequences
  await test('a validly signed index is accepted and cached', () => {
    const dir = fresh('store');
    const store = modIndex.createStore({ dir, keys });
    const s = signed('mods', modsIndex(3, [opt.entry]), key);
    const index = store.accept('mods', s.bytes, s.sig);
    assert(index.sequence === 3 && index.mods[0].id === 'opt-one' && index.mods[0].autoDownload === true, JSON.stringify(index));
    assert(fs.readFileSync(path.join(dir, 'mods.json')).equals(s.bytes), 'not cached');
    const again = modIndex.createStore({ dir, keys });
    again.load();
    assert(again.get('mods') && again.get('mods').sequence === 3, 'cached copy not loaded');
  });
  await test('a bad signature, a tampered entry and another key are refused', async () => {
    const store = modIndex.createStore({ dir: fresh('store'), keys });
    const s = signed('mods', modsIndex(1, [opt.entry]), key);
    await refused(() => store.accept('mods', s.bytes, 'A'.repeat(86) + '=='), /signature does not verify/);
    const tampered = Buffer.from(s.bytes.toString('utf8').replace(opt.entry.sha256, '0'.repeat(64)));
    await refused(() => store.accept('mods', tampered, s.sig), /signature does not verify/);
    const byOther = signed('mods', modsIndex(1, [opt.entry]), other);
    await refused(() => store.accept('mods', byOther.bytes, byOther.sig), /signature does not verify/);
    await refused(() => store.accept('mods', s.bytes, ''), /no signature/);
    assert(store.get('mods') === null, 'something was accepted');
  });
  await test("one file's signature does not pass for the other", async () => {
    const store = modIndex.createStore({ dir: fresh('store'), keys });
    const value = { format: 1, kind: 'removed', sequence: 1, removed: [] };
    const bytes = indexBytes('removed', value);
    const sigAsMods = modIndex.signIndex('mods', bytes, key.privateKey);
    await refused(() => store.accept('removed', bytes, sigAsMods), /signature does not verify/);
  });
  await test('a lower sequence is refused (rollback), also after a restart; the same one only with the same bytes', async () => {
    const dir = fresh('store');
    const store = modIndex.createStore({ dir, keys });
    const s5 = signed('mods', modsIndex(5, [opt.entry]), key);
    const s4 = signed('mods', modsIndex(4, [opt.entry, opt2.entry]), key);
    const s5b = signed('mods', modsIndex(5, [opt2.entry]), key);
    store.accept('mods', s5.bytes, s5.sig);
    await refused(() => store.accept('mods', s4.bytes, s4.sig), /lower than 5/);
    await refused(() => store.accept('mods', s5b.bytes, s5b.sig), /same sequence/);
    store.accept('mods', s5.bytes, s5.sig);
    const restarted = modIndex.createStore({ dir, keys });
    restarted.load();
    await refused(() => restarted.accept('mods', s4.bytes, s4.sig), /lower than 5/);
    // Even with the cached copy gone, state.json keeps the sequence.
    fs.rmSync(path.join(dir, 'mods.json'));
    const noCache = modIndex.createStore({ dir, keys });
    noCache.load();
    await refused(() => noCache.accept('mods', s4.bytes, s4.sig), /lower than 5/);
  });
  await test('index contents are checked: hosts, http, hash, size, types, duplicates', async () => {
    const bad = patch => () => modIndex.validateIndex('mods', modsIndex(1, [{ ...opt.entry, ...patch }]));
    await refused(bad({ url: 'https://evil.example.com/x.asciimod' }), /not one of GitHub's/);
    await refused(bad({ url: 'http://github.com/x.asciimod' }), /not https/);
    await refused(bad({ url: 'https://user:pw@github.com/x' }), /user name/);
    await refused(bad({ url: 'https://github.com:8443/x' }), /port/);
    await refused(bad({ sha256: 'abc' }), /sha256/);
    await refused(bad({ size: modIndex.LIMITS.package + 1 }), /size/);
    await refused(bad({ type: 'Cheats' }), /type/);
    await refused(bad({ autoDownload: 'yes' }), /autoDownload/);
    await refused(bad({ id: '../x' }), /mod id/);
    await refused(() => modIndex.validateIndex('mods', modsIndex(1, [opt.entry, opt.entry])), /twice/);
    await refused(() => modIndex.validateIndex('mods', modsIndex(0, [])), /sequence/);
    await refused(() => modIndex.parseIndex('mods', Buffer.alloc(modIndex.LIMITS.index + 1), 'x', keys), /larger/);
  });

  // ---------------------------------------------------------------- what to do
  await test('plan: autoDownload with the setting on and off; removals either way', () => {
    const index = { mods: [opt.entry, opt2.entry, far1.entry] };
    const removed = { removed: [{ id: 'opt-two' }, { id: 'gone-mod' }] };
    const installed = { 'gone-mod': { version: '1.0.0', verified: true, modified: false } };
    const on = modIndex.plan({ index, removed, installed, autoUpdate: true });
    assert(on.remove.join() === 'gone-mod', 'remove: ' + on.remove);
    assert(on.download.map(e => e.id).join() === 'opt-one', 'download: ' + on.download.map(e => e.id));
    const off = modIndex.plan({ index, removed, installed, autoUpdate: false });
    assert(off.remove.join() === 'gone-mod' && !off.download.length && !off.update.length, JSON.stringify(off));
    const declined = modIndex.plan({ index, removed: null, installed: {}, declined: id => id === 'opt-one', autoUpdate: true });
    assert(declined.download.map(e => e.id).join() === 'opt-two', 'declined mod downloaded: ' + declined.download.map(e => e.id));
  });
  await test('plan: "Auto update optimizations" and "Auto update mods" each cover only their own mods', () => {
    const index = { mods: [opt.entry, far2.entry] };
    const installed = { 'far-view': { version: '1.0.0', verified: true, modified: false } };
    const optOnly = modIndex.plan({ index, removed: null, installed, autoUpdate: { optimizations: true, mods: false } });
    assert(optOnly.download.map(e => e.id).join() === 'opt-one' && !optOnly.update.length, 'optimizations only: ' + JSON.stringify(optOnly));
    const modsOnly = modIndex.plan({ index, removed: null, installed, autoUpdate: { optimizations: false, mods: true } });
    assert(!modsOnly.download.length && modsOnly.update.map(e => e.id).join() === 'far-view', 'mods only: ' + JSON.stringify(modsOnly));
    const oldOpt = { 'opt-one': { version: '0.1.0', verified: true, modified: false } };
    assert(!modIndex.plan({ index, removed: null, installed: oldOpt, autoUpdate: { optimizations: false, mods: true } }).update.length, 'optimization updated with its setting off');
    assert(modIndex.plan({ index, removed: null, installed: oldOpt, autoUpdate: { optimizations: true, mods: false } }).update.map(e => e.id).join() === 'opt-one', 'optimization not updated with its setting on');
  });
  await test('plan: a mod without autoDownload is not downloaded, but updated once installed (not when changed or unsigned)', () => {
    const index = { mods: [far2.entry] };
    assert(!modIndex.plan({ index, removed: null, installed: {}, autoUpdate: true }).download.length, 'far-view auto-downloaded');
    const old = { 'far-view': { version: '1.0.0', verified: true, modified: false } };
    assert(modIndex.plan({ index, removed: null, installed: old, autoUpdate: true }).update.map(e => e.id).join() === 'far-view', 'not updated');
    assert(!modIndex.plan({ index, removed: null, installed: old, autoUpdate: false }).update.length, 'updated with the setting off');
    assert(!modIndex.plan({ index, removed: null, installed: { 'far-view': { ...old['far-view'], modified: true } }, autoUpdate: true }).update.length, 'a changed copy updated');
    assert(!modIndex.plan({ index, removed: null, installed: { 'far-view': { ...old['far-view'], verified: false } }, autoUpdate: true }).update.length, 'an unsigned copy updated');
    assert(!modIndex.plan({ index, removed: null, installed: { 'far-view': { ...old['far-view'], version: '1.1.0' } }, autoUpdate: true }).update.length, 'the same version updated');
    // The two settings: "Auto update mods" alone updates it; "Auto update optimizations" alone does not.
    assert(modIndex.plan({ index, removed: null, installed: old, autoUpdate: { optimizations: false, mods: true } }).update.map(e => e.id).join() === 'far-view', 'not updated with Auto update mods on');
    assert(!modIndex.plan({ index, removed: null, installed: old, autoUpdate: { optimizations: true, mods: false } }).update.length, 'updated with Auto update mods off');
    assert(modFolder.compareVersions('1.10.0', '1.9.2') === 1 && modFolder.compareVersions('2.0', '2.0.0') === 0 && modFolder.compareVersions('1.0.0', '1.0.1') === -1, 'compareVersions');
  });

  // ---------------------------------------------------------------- the whole launch
  const launch = ({ table, autoUpdate = true, modsDir, state, dir, timeoutMs }) => {
    const host = makeHost(modsDir, state, keys);
    const fetch = mockFetch(table);
    const ix = modIndex.create({ dir, keys, fetch, baseUrl: BASE, autoUpdate: () => autoUpdate, host, timeoutMs });
    ix.loadCached();
    return { ix, host, fetch };
  };
  const world = () => ({ modsDir: fresh('mods'), state: { mods: {}, builtins: {}, indexed: {} }, dir: fresh('index') });

  await test('launch with the setting on: autoDownload mods installed (on, approved), far-view offered, not downloaded', async () => {
    const w = world();
    const table = { [opt.entry.url]: opt.bytes, [far1.entry.url]: far1.bytes };
    serve(table, 'mods', signed('mods', modsIndex(1, [opt.entry, far1.entry]), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    const { ix, fetch } = launch({ ...w, table });
    const r = await ix.refresh();
    assert(r.installed.join() === 'opt-one' && !r.failed.length, JSON.stringify(r));
    assert(!fetch.calls.includes(far1.entry.url), 'far-view was downloaded');
    const info = format.readFolder(path.join(w.modsDir, 'opt-one'), keys);
    assert(info.verified && w.state.mods['opt-one'].enabled && w.state.mods['opt-one'].approvedHash === info.hash, JSON.stringify(w.state.mods));
    assert(ix.available().filter(m => !m.installed).map(m => m.id).join() === 'far-view', 'available: ' + JSON.stringify(ix.available()));
    assert(ix.available().filter(m => m.installed).length > 0 && ix.available().every(m => m.installed || m.id === 'far-view'), 'installed ones not listed as installed');
    assert(ix.status().ok === true, 'status');
  });
  await test('launch with the setting off: nothing downloaded or updated', async () => {
    const w = world();
    const table = { [opt.entry.url]: opt.bytes };
    serve(table, 'mods', signed('mods', modsIndex(1, [opt.entry]), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    const { ix, fetch } = launch({ ...w, table, autoUpdate: false });
    const r = await ix.refresh();
    assert(!r.installed.length && !fetch.calls.includes(opt.entry.url) && !fs.existsSync(path.join(w.modsDir, 'opt-one')), JSON.stringify(r));
  });
  await test('far-view: downloaded by the player (data folder), then updated when the index has a newer version; switched off stays off', async () => {
    const w = world();
    const table = { [far1.entry.url]: far1.bytes, [far2.entry.url]: far2.bytes };
    serve(table, 'mods', signed('mods', modsIndex(1, [far1.entry]), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    let { ix } = launch({ ...w, table });
    await ix.refresh();
    assert(!fs.existsSync(path.join(w.modsDir, 'far-view')), 'auto-downloaded');
    const d = await ix.download('far-view');
    assert(d.ok, JSON.stringify(d));
    const v1 = format.readFolder(path.join(w.modsDir, 'far-view'), keys);
    assert(v1.manifest.version === '1.0.0' && v1.data['a.bin'].equals(Buffer.from([1, 2, 3])), 'v1 data');
    w.state.mods['far-view'].enabled = false;          // the player switches it off
    serve(table, 'mods', signed('mods', modsIndex(2, [far2.entry]), key));
    ({ ix } = launch({ ...w, table }));
    const r = await ix.refresh();
    assert(r.installed.join() === 'far-view', JSON.stringify(r));
    const v2 = format.readFolder(path.join(w.modsDir, 'far-view'), keys);
    assert(v2.manifest.version === '1.1.0' && v2.data['a.bin'].equals(Buffer.from([1, 2, 4])), 'not updated');
    assert(w.state.mods['far-view'].enabled === false, 'switched back on by the update');
    assert(w.state.mods['far-view'].approvedHash === v2.hash, 'approval not moved to the new version');
  });
  await test('a deleted index mod is not downloaded again on its own, but the player can download it', async () => {
    const w = world();
    const table = { [opt.entry.url]: opt.bytes };
    serve(table, 'mods', signed('mods', modsIndex(1, [opt.entry]), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    let { ix } = launch({ ...w, table });
    await ix.refresh();
    fs.rmSync(path.join(w.modsDir, 'opt-one'), { recursive: true });   // deleted outside the app
    assert(modFolder.noteMissingIndexed(w.state, w.modsDir).join() === 'opt-one', 'not noted');
    let fetch;
    ({ ix, fetch } = launch({ ...w, table }));
    const r = await ix.refresh();
    assert(!r.installed.length && !fetch.calls.includes(opt.entry.url), 'downloaded again');
    assert(ix.available().find(m => m.id === 'opt-one').declined, 'not shown as declined');
    assert((await ix.download('opt-one')).ok && !modFolder.isDeclined(w.state, 'opt-one'), 'player download failed');
  });
  await test('a removed id is uninstalled with a notice, and blocked from download, install and seeding', async () => {
    const w = world();
    const table = { [opt.entry.url]: opt.bytes, [opt2.entry.url]: opt2.bytes };
    serve(table, 'mods', signed('mods', modsIndex(1, [opt.entry, opt2.entry]), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    let { ix } = launch({ ...w, table });
    await ix.refresh();
    assert(fs.existsSync(path.join(w.modsDir, 'opt-two')), 'not installed first');
    serve(table, 'removed', signed('removed', removedIndex(2, [{ id: 'opt-two', reason: 'broke the forge', date: '2026-12-13' }]), key));
    // With the setting off: removals still apply.
    let host;
    ({ ix, host } = launch({ ...w, table, autoUpdate: false }));
    const r = await ix.refresh();
    assert(r.removed.join() === 'opt-two' && !fs.existsSync(path.join(w.modsDir, 'opt-two')), JSON.stringify(r));
    assert(!w.state.mods['opt-two'] && !w.state.indexed['opt-two'], 'state kept');
    const n = ix.notices();
    assert(n.length === 1 && n[0].name === 'Mod opt-two' && n[0].reason === 'broke the forge', JSON.stringify(n));
    assert(ix.isRemoved('opt-two') && host.removed().get('opt-two').reason === 'broke the forge', 'not published to the host');
    const d = await ix.download('opt-two');
    assert(!d.ok && /removed/.test(d.error), JSON.stringify(d));
    assert(!ix.available().some(m => m.id === 'opt-two'), 'still offered');
    // The next start: the cached removed index is published before seeding,
    // and seed() leaves a bundled copy out.
    ({ ix, host } = launch({ ...w, table: {} }));
    assert(host.removed().has('opt-two'), 'cached removed index not loaded');
    const bundled = bundledOf(makeMod('opt-two', { key }), keys);
    const seeded = modFolder.seed({ bundled, modsDir: w.modsDir, keys, state: w.state, removed: new Set(host.removed().keys()) });
    assert(seeded[0].action === 'removed' && !fs.existsSync(path.join(w.modsDir, 'opt-two')), JSON.stringify(seeded));
    // Even with the setting on and a newer index listing it, it stays out.
    serve(table, 'mods', signed('mods', modsIndex(2, [opt.entry, opt2.entry]), key));
    ({ ix } = launch({ ...w, table }));
    await ix.refresh();
    assert(!fs.existsSync(path.join(w.modsDir, 'opt-two')), 'downloaded again');
  });
  // Every mod a release ever bundled or the index offered (add a new one here when it ships): one that is no longer
  // among the mods must be on the removed list, or players who got it keep it for good (22 Dec 2026: four retired on
  // 13 December had been forgotten).
  const SHIPPED = ['alchemy-notebook', 'asciiwraps-report', 'auto-half-resolution', 'character-uploads', 'combat-calls', 'discovery-sync', 'effect-overlay', 'far-terrain', 'forge-screen',
    'game-menu', 'gc-savings', 'ground-wear', 'hud-updates', 'instant-panels', 'interior-view', 'lake-mesh-memo', 'lake-render-cache', 'lazy-state', 'mesh-cache',
    'paint-containment', 'pose-calls', 'preset-density', 'readback-copy', 'region-crossing', 'region-edge-guide', 'screenshot-camera', 'structure-updates', 'waypoint-notebook', 'world-effects'];
  await test('no shipped mod was dropped without the removed list', async () => {
    const removed = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'index', 'removed.json'), 'utf8')).removed.map(r => r.id));
    const offered = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'index', 'mods.json'), 'utf8')).mods.map(m => m.id);
    for (const id of [...SHIPPED, ...offered]) {
      const here = fs.existsSync(path.join(__dirname, '..', 'builtin-mods', id, 'manifest.json'));
      assert(here !== removed.has(id), id + (here ? ' is on the removed list but still in builtin-mods' : ' is gone from builtin-mods but not on the removed list (build-index.js --remove)'));
    }
  });
  // The real files of index\, with the app's own key.
  await test('the retired mods in this repo\'s index: signed, neither bundled nor offered, and deleted from a player\'s mods folder', async () => {
    const official = [require('../src/mod-signing-key.js').PUBLIC_KEY_PEM], dir = path.join(__dirname, '..', 'index');
    const table = {};
    for (const n of ['mods.json', 'removed.json']) for (const f of [n, n + '.sig']) table[BASE + f] = fs.readFileSync(path.join(dir, f));
    const removed = JSON.parse(table[BASE + 'removed.json']).removed, offered = JSON.parse(table[BASE + 'mods.json']).mods.map(m => m.id);
    for (const id of ['readback-copy', 'lake-render-cache']) assert(removed.some(r => r.id === id), id + ' is not on the removed list');
    const w = world();
    for (const { id, reason } of removed) {
      assert(reason && !offered.includes(id) && !fs.existsSync(path.join(__dirname, '..', 'builtin-mods', id)), id + ': no reason, still offered or still bundled');
      // A player's copy: put in by an older app, or by the index; one changed by hand; one switched off.
      fs.mkdirSync(path.join(w.modsDir, id), { recursive: true });
      fs.writeFileSync(path.join(w.modsDir, id, 'manifest.json'), '{}');
      w.state.mods[id] = { enabled: id !== 'readback-copy' };
      w.state.builtins[id] = { seeded: 'x', deleted: false, modified: id === 'readback-copy' };
      w.state.indexed[id] = { version: '1.0.0', hash: 'x', deleted: false };
    }
    fs.mkdirSync(path.join(w.modsDir, 'my-own-mod')); fs.writeFileSync(path.join(w.modsDir, 'my-own-mod', 'manifest.json'), '{}');
    const host = makeHost(w.modsDir, w.state, official);
    // As scriptmods.js lists them: every mod folder, also one whose files are damaged (these are).
    host.installed = () => Object.fromEntries(fs.readdirSync(w.modsDir).map(id => [id, { name: id, version: '', verified: false, modified: false }]));
    const ix = modIndex.create({ dir: w.dir, keys: official, fetch: mockFetch(table), baseUrl: BASE, autoUpdate: () => false, host });
    ix.loadCached();
    await ix.refresh();
    const left = fs.readdirSync(w.modsDir);
    assert(left.join() === 'my-own-mod', 'left in the mods folder: ' + left.join());
    for (const { id } of removed) assert(!w.state.mods[id] && !w.state.indexed[id] && w.state.builtins[id].deleted && ix.isRemoved(id), id + ': still in the state');
  });
  await test('a removed index that does not verify is ignored: nothing is removed', async () => {
    const w = world();
    const table = { [opt.entry.url]: opt.bytes };
    serve(table, 'mods', signed('mods', modsIndex(1, [opt.entry]), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    let { ix } = launch({ ...w, table });
    await ix.refresh();
    const forged = signed('removed', removedIndex(9, [{ id: 'opt-one', reason: 'x' }]), other);
    serve(table, 'removed', forged);
    ({ ix } = launch({ ...w, table }));
    const r = await ix.refresh();
    assert(!r.removed.length && fs.existsSync(path.join(w.modsDir, 'opt-one')) && !ix.isRemoved('opt-one'), JSON.stringify(r));
    assert(ix.status().ok === false, 'the bad file was not reported');
  });
  await test('offline: the start goes on with the cached copies, removals from the cache still apply', async () => {
    const w = world();
    const table = { [opt.entry.url]: opt.bytes };
    serve(table, 'mods', signed('mods', modsIndex(1, [opt.entry]), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    let { ix } = launch({ ...w, table });
    await ix.refresh();
    // Cache a removed index, then go offline.
    serve(table, 'removed', signed('removed', removedIndex(2, [{ id: 'opt-one', reason: 'test' }]), key));
    const store = modIndex.createStore({ dir: w.dir, keys });
    store.load();
    store.accept('removed', table[BASE + 'removed.json'], table[BASE + 'removed.json.sig']);
    const offline = {};
    for (const k of Object.keys(table)) offline[k] = () => { throw new TypeError('fetch failed'); };
    ({ ix } = launch({ ...w, table: offline }));
    const r = await ix.refresh();
    assert(ix.status().ok === false && /could not be fetched/.test(ix.status().error), JSON.stringify(ix.status()));
    assert(r.removed.join() === 'opt-one', 'cached removal not applied: ' + JSON.stringify(r));
  });
  await test('a timeout counts as offline', async () => {
    const w = world();
    const never = opts => new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    const table = { [BASE + 'mods.json']: never, [BASE + 'mods.json.sig']: never, [BASE + 'removed.json']: never, [BASE + 'removed.json.sig']: never };
    const { ix } = launch({ ...w, table, timeoutMs: 50 });
    const r = await ix.refresh();
    assert(ix.status().ok === false && /did not answer/.test(ix.status().error) && !r.installed.length, JSON.stringify(ix.status()));
  });

  // ---------------------------------------------------------------- packages
  await test('a package whose sha256 or size does not match the index is refused', async () => {
    const workDir = fresh('work');
    const fetch = mockFetch({ [opt.entry.url]: opt.bytes });
    await refused(() => modIndex.stagePackage({ ...opt.entry, sha256: 'f'.repeat(64) }, { fetch, workDir, keys }), /sha256 does not match/);
    const swapped = mockFetch({ [opt.entry.url]: opt2.bytes });
    await refused(() => modIndex.stagePackage({ ...opt.entry, size: opt2.bytes.length }, { fetch: swapped, workDir, keys }), /sha256 does not match/);
    await refused(() => modIndex.stagePackage({ ...opt.entry, size: opt.entry.size - 1 }, { fetch, workDir, keys }), /larger than/);
    assert(!fs.existsSync(workDir) || !fs.readdirSync(workDir).length, 'left files behind');
  });
  await test('disallowed hosts are refused, also as a redirect; GitHub redirects are followed', async () => {
    await refused(() => modIndex.stagePackage({ ...opt.entry, url: 'https://example.com/x.asciimod' }, { fetch: mockFetch({}), workDir: fresh('work'), keys }), /not one of GitHub's/);
    const evil = mockFetch({ [opt.entry.url]: { status: 302, headers: { location: 'https://evil.example.com/x' } } });
    await refused(() => modIndex.stagePackage(opt.entry, { fetch: evil, workDir: fresh('work'), keys }), /not one of GitHub's/);
    assert(!evil.calls.includes('https://evil.example.com/x'), 'the bad host was contacted');
    const toHttp = mockFetch({ [opt.entry.url]: { status: 302, headers: { location: 'http://objects.githubusercontent.com/x' } } });
    await refused(() => modIndex.stagePackage(opt.entry, { fetch: toHttp, workDir: fresh('work'), keys }), /not https/);
    const cdn = 'https://release-assets.githubusercontent.com/asset/1?sig=abc';
    const ok = mockFetch({ [opt.entry.url]: { status: 302, headers: { location: cdn } }, [cdn]: opt.bytes });
    const staged = await modIndex.stagePackage(opt.entry, { fetch: ok, workDir: fresh('work'), keys });
    assert(staged.info.verified && staged.info.manifest.id === 'opt-one', 'not staged');
    staged.cleanup();
    const loop = mockFetch({ [opt.entry.url]: { status: 302, headers: { location: opt.entry.url } } });
    await refused(() => modIndex.stagePackage(opt.entry, { fetch: loop, workDir: fresh('work'), keys }), /Too many redirects/);
  });
  await test('an answer larger than the limit is refused (declared or streamed)', async () => {
    const big = Buffer.alloc(2048, 1);
    await refused(() => modIndex.fetchLimited(BASE + 'x', { fetch: mockFetch({ [BASE + 'x']: big }), maxBytes: 1024 }), /larger than 1024/);
    await refused(() => modIndex.fetchLimited(BASE + 'x', { fetch: mockFetch({ [BASE + 'x']: { body: big, headers: { 'content-length': '999999' } } }), maxBytes: 1024 }), /larger than 1024/);
  });
  await test("a package signed by another key, or with files the mod does not name, is refused", async () => {
    const foreign = makePackage(makeMod('opt-one', { key: other }));
    await refused(() => modIndex.stagePackage(foreign.entry, { fetch: mockFetch({ [foreign.entry.url]: foreign.bytes }), workDir: fresh('work'), keys }), /does not verify/);
    const extra = makePackage(makeMod('opt-one', { key }), { extra: [{ name: 'evil.js', data: 'x' }] });
    await refused(() => modIndex.stagePackage(extra.entry, { fetch: mockFetch({ [extra.entry.url]: extra.bytes }), workDir: fresh('work'), keys }), /not part of the mod/);
    const climb = makePackage(makeMod('far-view', { key, data: { 'a.bin': Buffer.from([1]) } }), { extra: [{ name: 'tiles/../../x.js', data: 'x' }] });
    await refused(() => modIndex.stagePackage(climb.entry, { fetch: mockFetch({ [climb.entry.url]: climb.bytes }), workDir: fresh('work'), keys }));
    const wrongVersion = { ...opt.entry, version: '9.9.9' };
    await refused(() => modIndex.stagePackage(wrongVersion, { fetch: mockFetch({ [opt.entry.url]: opt.bytes }), workDir: fresh('work'), keys }), /not 9\.9\.9/);
  });
  await test('an index package without a data folder is also a valid .asciimod (manual install)', async () => {
    const info = await format.readPackage(opt.file, keys);
    assert(info.verified && info.manifest.id === 'opt-one', 'not a valid .asciimod');
  });
  await test('installFromIndex refuses an unverified mod', async () => {
    const w = world();
    const mod = makeMod('opt-one', { key: other });
    const info = format.readFolder(mod.dir, keys);
    await refused(() => modFolder.installFromIndex({ info, fromDir: mod.dir, modsDir: w.modsDir, state: w.state, keys }), /Only Verified/);
  });

  // ---------------------------------------------------------------- bundled mods and the index
  await test('seed: an index copy newer than the bundled one is kept; a bundled one newer still replaces it', () => {
    const w = world();
    const bundledV1 = makeMod('opt-one', { key, version: '1.0.0' });
    const listed = mod => bundledOf(mod, keys);
    let out = modFolder.seed({ bundled: listed(bundledV1), modsDir: w.modsDir, keys, state: w.state });
    assert(out[0].action === 'added', JSON.stringify(out));
    const v2 = makeMod('opt-one', { key, version: '2.0.0' });
    modFolder.installFromIndex({ info: v2.info, fromDir: v2.dir, modsDir: w.modsDir, state: w.state, keys });
    out = modFolder.seed({ bundled: listed(bundledV1), modsDir: w.modsDir, keys, state: w.state });
    assert(out[0].action === 'index' && format.readFolder(path.join(w.modsDir, 'opt-one'), keys).manifest.version === '2.0.0', JSON.stringify(out));
    assert(!w.state.builtins['opt-one'].modified, 'marked modified');
    const v3 = makeMod('opt-one', { key, version: '3.0.0' });
    out = modFolder.seed({ bundled: listed(v3), modsDir: w.modsDir, keys, state: w.state });
    assert(out[0].action === 'updated' && format.readFolder(path.join(w.modsDir, 'opt-one'), keys).manifest.version === '3.0.0', JSON.stringify(out));
    assert(!w.state.indexed['opt-one'], 'index record kept');
  });

  // ---------------------------------------------------------------- themes and sound packs ("looks")
  const lookBytes = Buffer.from('a theme package');
  const look = (version, extra = {}) => ({ kind: 'theme', id: 'moon', name: 'Moon', version, url: REL + 'moon-' + version + '.theme', sha256: format.sha256(lookBytes), size: lookBytes.length, ...extra });
  await test('looks: optional in mods.json, checked when there, ignored by the mods list', async () => {
    assert(JSON.stringify(modIndex.validateIndex('mods', modsIndex(1, [])).looks) === '[]', 'no looks');
    const v = modIndex.validateIndex('mods', { ...modsIndex(1, [opt.entry]), looks: [look('2'), look('1.0.0', { kind: 'pack', id: 'moon-sounds' })] });
    assert(v.looks.length === 2 && v.mods.length === 1, JSON.stringify(v));
    await refused(() => modIndex.validateIndex('mods', { ...modsIndex(1, []), looks: [look('2', { kind: 'mod' })] }), /kind/);
    await refused(() => modIndex.validateIndex('mods', { ...modsIndex(1, []), looks: [look('2', { id: 'original' })] }), /id/);
    await refused(() => modIndex.validateIndex('mods', { ...modsIndex(1, []), looks: [look('2', { url: 'https://example.com/x.theme' })] }), /url/);
    await refused(() => modIndex.validateIndex('mods', { ...modsIndex(1, []), looks: [look('2'), look('3')] }), /twice/);
  });
  await test('share: an entry may carry a mod\'s "share" (checked, kept clean); one this app does not know is left out, not the whole index', async () => {
    const share = { noun: 'waypoint', button: 'Add waypoint', fields: [{ key: 'name', label: 'Name', type: 'text', max: 40 }, { key: 'x', label: 'X', type: 'int', min: -5, max: 5 }] };
    const v = modIndex.validateIndex('mods', modsIndex(1, [{ ...opt.entry, share }, opt2.entry]));
    assert(v.mods[0].share && v.mods[0].share.noun === 'waypoint' && v.mods[0].share.fields[1].min === -5 && v.mods[0].share.fields[0].optional === false, JSON.stringify(v.mods[0]));
    assert(!('share' in v.mods[1]), 'share added to an entry without one');
    // Read again, the clean copy is the same (build-index compares them).
    assert(JSON.stringify(modIndex.validateIndex('mods', modsIndex(1, JSON.parse(JSON.stringify(v.mods)))).mods) === JSON.stringify(v.mods), 'not stable');
    for (const patch of [{ share: { ...share, fields: [] } }, { share: { ...share, extra: 1 } }, { share: 'waypoint' }, { share: null }, { id: 'opt_one', share }]) {
      const got = modIndex.validateIndex('mods', modsIndex(1, [{ ...opt.entry, ...patch }, opt2.entry]));
      assert(got.mods.length === 2 && !('share' in got.mods[0]) && got.mods[0].version === opt.entry.version, JSON.stringify([patch, got.mods[0]]));
    }
  });
  // ---------------------------------------------------------------- uri.json
  const uriIndex = (sequence, routes) => ({ format: 1, kind: 'uri', sequence, routes });
  await test('uri.json: routes are checked (names, mod ids, each id once, at most 500)', async () => {
    const v = modIndex.validateIndex('uri', { ...uriIndex(2, { pins: 'way-points', 'old-maps': 'map-notes' }), generated: '2026-12-14T00:00:00Z' });
    assert(v.kind === 'uri' && v.sequence === 2 && v.routes.pins === 'way-points' && Object.keys(v.routes).join() === 'pins,old-maps', JSON.stringify(v));
    assert(Object.keys(modIndex.validateIndex('uri', uriIndex(1, {})).routes).length === 0, 'empty');
    const bad = (routes, pattern) => refused(() => modIndex.validateIndex('uri', uriIndex(1, routes)), pattern);
    for (const name of ['Pins', '-pins', 'pi_ns', 'p.ins', 'a'.repeat(33), '', 'pins/x', ' pins']) await bad({ [name]: 'way-points' }, /not a route/);
    for (const id of ['Way', 'way_points', '', 5, null, ['x'], 'a'.repeat(65), '../x']) await bad({ pins: id }, /mod id/);
    await bad({ pins: 'way-points', more: 'way-points' }, /two routes/);
    await bad(Object.fromEntries(Array.from({ length: 501 }, (_, i) => ['r' + i, 'm' + i])), /more than 500/);
    assert(Object.keys(modIndex.validateIndex('uri', uriIndex(1, Object.fromEntries(Array.from({ length: 500 }, (_, i) => ['r' + i, 'm' + i])))).routes).length === 500, '500');
    await refused(() => modIndex.validateIndex('uri', { format: 1, kind: 'uri', sequence: 1, routes: [] }), /routes/);
    await refused(() => modIndex.validateIndex('uri', { format: 1, kind: 'uri', sequence: 1 }), /routes/);
    await refused(() => modIndex.validateIndex('uri', { format: 1, kind: 'uri', sequence: 0, routes: {} }), /sequence/);
    await refused(() => modIndex.validateIndex('uri', { format: 1, kind: 'mods', sequence: 1, routes: {} }), /kind/);
    await refused(() => modIndex.validateIndex('uri', { format: 2, kind: 'uri', sequence: 1, routes: {} }), /format/);
    // A key that would be an object's own prototype elsewhere is just a bad name here.
    await refused(() => modIndex.validateIndex('uri', JSON.parse('{"format":1,"kind":"uri","sequence":1,"routes":{"__proto__":"x"}}')), /not a route/);
  });
  await test('uri.json: signed like the others (its own kind), rollbacks refused, cached', async () => {
    const dir = fresh('store');
    const store = modIndex.createStore({ dir, keys });
    const s3 = signed('uri', uriIndex(3, { pins: 'way-points' }), key);
    await refused(() => store.accept('uri', s3.bytes, modIndex.signIndex('mods', s3.bytes, key.privateKey)), /signature does not verify/);
    const byOther = signed('uri', uriIndex(3, { pins: 'way-points' }), other);
    await refused(() => store.accept('uri', byOther.bytes, byOther.sig), /signature does not verify/);
    const tampered = Buffer.from(s3.bytes.toString('utf8').replace('way-points', 'evil-mod'));
    await refused(() => store.accept('uri', tampered, s3.sig), /signature does not verify/);
    assert(store.accept('uri', s3.bytes, s3.sig).routes.pins === 'way-points', 'not accepted');
    const s2 = signed('uri', uriIndex(2, { pins: 'other-mod' }), key);
    await refused(() => store.accept('uri', s2.bytes, s2.sig), /lower than 3/);
    const s3b = signed('uri', uriIndex(3, { pins: 'other-mod' }), key);
    await refused(() => store.accept('uri', s3b.bytes, s3b.sig), /same sequence/);
    const again = modIndex.createStore({ dir, keys });
    again.load();
    assert(again.get('uri').routes.pins === 'way-points' && again.sequence('uri') === 3, 'cached copy not loaded');
    await refused(() => again.accept('uri', s2.bytes, s2.sig), /lower than 3/);
  });
  await test('uri.json: the app\'s own copy is used on a first run, and replaces an older cached one, never a newer one', async () => {
    const bundledDir = fresh('bundled');
    fs.mkdirSync(bundledDir, { recursive: true });
    const put = (dir, s) => { fs.writeFileSync(path.join(dir, 'uri.json'), s.bytes); fs.writeFileSync(path.join(dir, 'uri.json.sig'), s.sig + '\n'); };
    const s4 = signed('uri', uriIndex(4, { pins: 'way-points' }), key);
    put(bundledDir, s4);
    const dir = fresh('store');
    const first = modIndex.createStore({ dir, keys, bundledDir });
    first.load();
    assert(first.get('uri') && first.get('uri').sequence === 4, 'not seeded');
    assert(fs.readFileSync(path.join(dir, 'uri.json')).equals(s4.bytes), 'the seed is not cached');
    // A newer one fetched later stays; the older bundled copy does not replace it.
    const s6 = signed('uri', uriIndex(6, { pins: 'way-points', maps: 'map-notes' }), key);
    first.accept('uri', s6.bytes, s6.sig);
    const later = modIndex.createStore({ dir, keys, bundledDir });
    later.load();
    assert(later.get('uri').sequence === 6 && later.get('uri').routes.maps === 'map-notes', 'a newer cached copy was replaced');
    // An app update ships a newer copy: it is used.
    const s7 = signed('uri', uriIndex(7, { pins: 'way-points', maps: 'map-notes', notes: 'notes-mod' }), key);
    put(bundledDir, s7);
    const updated = modIndex.createStore({ dir, keys, bundledDir });
    updated.load();
    assert(updated.get('uri').sequence === 7, 'a newer bundled copy was not used');
    // A bundled copy that does not verify is not used (and logged).
    const badDir = fresh('bundled-bad');
    fs.mkdirSync(badDir, { recursive: true });
    put(badDir, { bytes: s4.bytes, sig: signed('uri', uriIndex(4, {}), other).sig });
    const logs = [];
    const bad = modIndex.createStore({ dir: fresh('store'), keys, bundledDir: badDir, log: t => logs.push(t) });
    bad.load();
    assert(bad.get('uri') === null && logs.some(t => /not used/.test(t)), JSON.stringify(logs));
    // Only uri.json is seeded from the app's folder.
    const modsDirB = fresh('bundled-mods');
    fs.mkdirSync(modsDirB, { recursive: true });
    const sm = signed('mods', modsIndex(1, [opt.entry]), key);
    fs.writeFileSync(path.join(modsDirB, 'mods.json'), sm.bytes); fs.writeFileSync(path.join(modsDirB, 'mods.json.sig'), sm.sig);
    const onlyUri = modIndex.createStore({ dir: fresh('store'), keys, bundledDir: modsDirB });
    onlyUri.load();
    assert(onlyUri.get('mods') === null, 'mods.json was seeded from the app\'s folder');
  });
  await test('refreshList: a mod listed since the last launch is found, nothing is installed; false when the list cannot be fetched', async () => {
    const w = world(), table = {};
    serve(table, 'mods', signed('mods', modsIndex(1, []), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    const ix = modIndex.create({ dir: w.dir, keys, fetch: mockFetch(table), baseUrl: BASE, autoUpdate: () => ({ optimizations: true, mods: true }), host: makeHost(w.modsDir, w.state, keys) });
    ix.loadCached();
    await ix.refresh();
    assert(!ix.available().length, 'listed too early');
    serve(table, 'mods', signed('mods', modsIndex(2, [opt.entry]), key));
    assert(await ix.refreshList() === true && ix.available().length === 1 && !ix.available()[0].installed, 'the new entry is not listed, or was installed');
    for (const k of Object.keys(table)) delete table[k];
    assert(await ix.refreshList() === false && ix.available().length === 1, 'a failed fetch lost the copy in use');
  });
  await test('uri.json: fetched at launch with the rest, resolves routes both ways; an unknown route can fetch it again; its failure is not an index error', async () => {
    const w = world();
    const table = {};
    serve(table, 'mods', signed('mods', modsIndex(1, []), key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    serve(table, 'uri', signed('uri', uriIndex(1, { pins: 'way-points' }), key));
    const fetch = mockFetch(table);
    const ix = modIndex.create({ dir: w.dir, keys, fetch, baseUrl: BASE, autoUpdate: false, host: makeHost(w.modsDir, w.state, keys) });
    ix.loadCached();
    assert(ix.resolveRoute('pins') === null && ix.routes() === null, 'a route before any uri.json');
    await ix.refresh();
    assert(fetch.calls.includes(BASE + 'uri.json') && fetch.calls.includes(BASE + 'uri.json.sig'), 'uri.json not fetched');
    assert(ix.resolveRoute('pins') === 'way-points' && ix.routeOf('way-points') === 'pins', 'resolve');
    assert(ix.resolveRoute('nope') === null && ix.routeOf('nope') === null && ix.resolveRoute('toString') === null, 'unknown');
    serve(table, 'uri', signed('uri', uriIndex(2, { pins: 'way-points', maps: 'map-notes' }), key));
    assert(await ix.refreshRoutes() === true && ix.resolveRoute('maps') === 'map-notes', 'fetched again');
    serve(table, 'uri', signed('uri', uriIndex(1, { maps: 'evil' }), key));
    assert(await ix.refreshRoutes() === false && ix.resolveRoute('maps') === 'map-notes', 'a rollback was taken');
    // Not published (404): only logged; the index status stays ok.
    const w2 = world();
    const t2 = {};
    serve(t2, 'mods', signed('mods', modsIndex(1, []), key));
    serve(t2, 'removed', signed('removed', removedIndex(1, []), key));
    const logs = [];
    const ix2 = modIndex.create({ dir: w2.dir, keys, fetch: mockFetch(t2), baseUrl: BASE, autoUpdate: false, host: makeHost(w2.modsDir, w2.state, keys), log: t => logs.push(t) });
    ix2.loadCached();
    await ix2.refresh();
    assert(ix2.status().ok === true && logs.some(t => /uri\.json not updated/.test(t)), JSON.stringify({ status: ix2.status(), logs }));
  });
  await test('uri.json: build-index\'s route rules: the mod must be in mods.json and share; a route never changes mods', () => {
    const shareDecl = { noun: 'pin', button: 'Add', fields: [{ key: 'n', label: 'N', type: 'int' }] };
    const mods = modIndex.validateIndex('mods', modsIndex(1, [{ ...opt.entry, share: shareDecl }, opt2.entry]));
    assert(modIndex.routeProblems({ pins: 'opt-one' }, mods, null).length === 0, 'a good route refused');
    assert(/not in index\/mods\.json/.test(modIndex.routeProblems({ pins: 'unknown-mod' }, mods, null).join()), 'unknown mod');
    assert(/declares no "share"/.test(modIndex.routeProblems({ pins: 'opt-two' }, mods, null).join()), 'no share');
    assert(/not in index\/mods\.json/.test(modIndex.routeProblems({ pins: 'opt-one' }, null, null).join()), 'no mods.json');
    const before = modIndex.validateIndex('uri', uriIndex(1, { pins: 'opt-two' }));
    assert(/cannot name opt-one now/.test(modIndex.routeProblems({ pins: 'opt-one' }, mods, before).join()), 'a route changed mods');
    assert(modIndex.routeProblems({ other: 'opt-one' }, mods, before).length === 0, 'a new route for the mod refused');
  });
  await test('looks: only installed ones are updated, only to a newer version, only with the setting on', () => {
    const index = { looks: [look('3'), look('1.0.0', { kind: 'pack', id: 'moon-sounds' })] };
    assert(modIndex.planLooks({ index, installed: { 'theme:moon': '2' }, on: true }).map(e => e.id).join() === 'moon', 'not updated');
    assert(!modIndex.planLooks({ index, installed: { 'theme:moon': '2' }, on: false }).length, 'updated with the setting off');
    assert(!modIndex.planLooks({ index, installed: { 'theme:moon': '3' }, on: true }).length, 'same version updated');
    assert(!modIndex.planLooks({ index, installed: {}, on: true }).length, 'a theme the player does not have was downloaded');
    assert(!modIndex.planLooks({ index, installed: { 'pack:moon-sounds': '1.0.0', 'theme:moon': '10' }, on: true }).length, 'older or same updated');
  });
  await test('looks: at launch the package is checked (size, sha256) and handed to the installer; a bad one is logged, not installed', async () => {
    for (const [bytes, ok] of [[lookBytes, true], [Buffer.from('a theme packagX'), false]]) {
      const w = world();
      const entry = look('3');
      const table = { [entry.url]: bytes };
      serve(table, 'mods', signed('mods', { ...modsIndex(1, []), looks: [entry] }, key));
      serve(table, 'removed', signed('removed', removedIndex(1, []), key));
      const host = makeHost(w.modsDir, w.state, keys);
      const got = [];
      host.installedLooks = () => ({ 'theme:moon': '2' });
      host.installLook = async (e, file) => { got.push([e.id, fs.readFileSync(file).equals(lookBytes)]); };
      const ix = modIndex.create({ dir: w.dir, keys, fetch: mockFetch(table), baseUrl: BASE, autoUpdate: () => ({ looks: true }), host });
      ix.loadCached();
      const r = await ix.refresh();
      if (ok) {
        assert(JSON.stringify(got) === '[["moon",true]]' && r.installed.join() === 'theme:moon', JSON.stringify({ got, r }));
        const c = ix.status().changes[0];
        assert(c && c.name === 'Moon' && c.from === '2' && c.version === '3', JSON.stringify(ix.status()));
      } else {
        assert(!got.length && r.failed.length === 1 && /sha256/.test(r.failed[0].error) && r.failed[0].name === 'Moon', JSON.stringify(r));
      }
      const dl = path.join(w.dir, 'downloads');
      assert(!fs.existsSync(dl) || !fs.readdirSync(dl).length, 'download left behind');
    }
  });
  await test('looks: Browse lists the ones the player does not have; Download installs one (setting off too)', async () => {
    const w = world();
    const entry = look('3');
    const pack = look('1.0.0', { kind: 'pack', id: 'moon-sounds', name: 'Moon sounds' });
    const table = { [entry.url]: lookBytes };
    serve(table, 'mods', signed('mods', { ...modsIndex(1, []), looks: [entry, pack] }, key));
    serve(table, 'removed', signed('removed', removedIndex(1, []), key));
    const host = makeHost(w.modsDir, w.state, keys);
    const have = { 'pack:moon-sounds': '1.0.0' };
    host.installedLooks = () => ({ ...have });
    host.installLook = async e => { have[e.kind + ':' + e.id] = e.version; };
    const ix = modIndex.create({ dir: w.dir, keys, fetch: mockFetch(table), baseUrl: BASE, autoUpdate: () => ({ looks: false }), host });
    ix.loadCached();
    await ix.refresh();
    assert(ix.availableLooks().filter(e => !e.installed).map(e => e.kind + ':' + e.id).join() === 'theme:moon', JSON.stringify(ix.availableLooks()));
    assert(ix.availableLooks().find(e => e.id === 'moon-sounds').installed, 'the installed pack is not shown as installed');
    const r = await ix.downloadLook('theme', 'moon');
    assert(r.ok && have['theme:moon'] === '3' && ix.availableLooks().every(e => e.installed), JSON.stringify(r));
    assert(!(await ix.downloadLook('theme', 'nope')).ok, 'an unknown theme downloaded');
  });
}

module.exports = { run };

if (require.main === module) {
  run().then(r => {
    console.log(`mod index tests: ${r.passed} passed, ${r.failed} failed`);
    process.exit(r.failed ? 1 : 0);
  });
}
