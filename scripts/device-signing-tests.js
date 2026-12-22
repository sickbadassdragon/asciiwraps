'use strict';
/* Tests for developer mode's signing key, per-mod storage and the state
   feed's extra fields. Plain node: Electron is replaced by a small stand-in
   (only while scriptmods.js and mod-broker.js are loaded here; their cache
   entries are dropped afterwards). Run by scripts/check.js (npm run check).

   - device-key.js: the key is made once and kept, encrypted with the
     (stand-in) safeStorage, or plain PEM without it; a new key replaces it.
   - scriptmod-format.js: which key verified (signer official/device).
   - scriptmods.js: a device-signed mod runs only with developer mode on,
     gets a Verified mod's network list, its approval records the signer
     (a change of signer has to be approved again), a new key stops it,
     and bundled seeding and the mod index refuse it.
   - the private key is never in what the launcher is given.
   - mod-storage.js: limits, coalesced writes, isolation, deletion with the
     mod; the broker's checks; the prelude's asciiwraps.storage.
   - the state feed's extra fields (prelude) and the page reader's
     data-asciiwraps-view (position-reader.js), on stand-in pages.

   Every key here is made fresh for the run; the real signing key is never read. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const Module = require('module');
const format = require('../src/scriptmod-format.js');
const modFolder = require('../src/mod-folder.js');
const modIndex = require('../src/mod-index.js');
const deviceKeyLib = require('../src/device-key.js');
const modStorage = require('../src/mod-storage.js');
const runtime = require('../src/scriptmod-runtime.js');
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
const quiet = { log() {}, warn() {}, error() {} };
const KEY_WORDS = 'PRIVATE' + ' KEY';     // spelled apart for the leak check

// A stand-in for Electron's safeStorage (reversible, not PEM-looking).
const fakeSafeStorage = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: text => Buffer.from('enc:' + Buffer.from(text).toString('hex')),
  decryptString: buf => Buffer.from(buf.toString().slice(4), 'hex').toString(),
});

let scratch;
let counter = 0;
const fresh = name => { const d = path.join(scratch, `${name}-${++counter}`); fs.mkdirSync(d, { recursive: true }); return d; };

const keyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKey };
};

// A mod folder signed with privateKey (a KeyObject or PEM), or unsigned.
function makeMod(dir, id, { privateKey = null, page = false, network = ['https://example.com'], version = '1.0.0' } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    format: 2, id, name: 'Mod ' + id, version, author: 'tester', type: 'Utility', description: 'A test.',
    main: 'mod.js', network, ...(page ? { page: 'page.js', pageOff: 'window.__t = 0;' } : {}),
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, 'mod.js'), 'asciiwraps.state.get();\n');
  if (page) fs.writeFileSync(path.join(dir, 'page.js'), 'window.__t = 1;\n');
  fs.rmSync(path.join(dir, 'signature.txt'), { force: true });
  if (privateKey) {
    const unsigned = format.readFolder(dir, [], { withoutSignature: true });
    fs.writeFileSync(path.join(dir, 'signature.txt'), format.sign(unsigned.message, privateKey) + '\n');
  }
  return dir;
}

async function run() {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-devkey-test-'));
  try { await tests(); }
  finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  return results;
}

async function tests() {
  // ---------------------------------------------------------------- device-key.js
  await test('the device key is made once, kept, and encrypted with safeStorage', async () => {
    const file = path.join(fresh('ud'), deviceKeyLib.FILE_NAME);
    const a = deviceKeyLib.create({ file, safeStorage: fakeSafeStorage(), log: quiet });
    assert(a.ensure().created === true, 'not made');
    const pub = a.publicPem();
    assert(/BEGIN PUBLIC KEY/.test(pub), 'no public key');
    const b = deviceKeyLib.create({ file, safeStorage: fakeSafeStorage(), log: quiet });
    assert(b.ensure().created === false, 'made again');
    assert(b.publicPem() === pub, 'a different key after a restart');
    const text = fs.readFileSync(file, 'utf8');
    assert(!text.includes(KEY_WORDS), 'the private key is on disk unencrypted');
    assert(JSON.parse(text).privateKey.encoding === 'safeStorage', 'not encrypted');
    const pem = b.privatePem();
    assert(pem.includes(KEY_WORDS), 'privatePem is not a PEM private key');
    const key = crypto.createPrivateKey(pem);
    assert(key.asymmetricKeyType === 'ed25519', 'not Ed25519');
    assert(crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString() === pub, 'private and public halves differ');
    assert(b.info().encrypted === true && /^[0-9a-f]{16}$/.test(b.info().fingerprint), 'info');
  });
  await test('without safeStorage the key is plain PEM (and the copied key signs for sign-mod)', async () => {
    const file = path.join(fresh('ud'), deviceKeyLib.FILE_NAME);
    const notes = [];
    const store = deviceKeyLib.create({ file, safeStorage: fakeSafeStorage(false), log: { ...quiet, warn: m => notes.push(m) } });
    store.ensure();
    assert(JSON.parse(fs.readFileSync(file, 'utf8')).privateKey.encoding === 'pem', 'not plain PEM');
    assert(notes.some(n => /not available/.test(n)), 'no log note');
    assert(store.info().encrypted === false, 'info says encrypted');
    // What Copy signing key gives works as ASCIIWRAPS_MOD_KEY for scripts/mod-signing.js.
    const keyFile = path.join(fresh('k'), 'key.pem');
    fs.writeFileSync(keyFile, store.privatePem());
    const signing = require('./mod-signing.js');
    const loaded = signing.loadKey(keyFile);
    assert(loaded.publicPem === store.publicPem(), 'sign-mod reads a different key');
    const dir = makeMod(fresh('m'), 'from-copy');
    const { signature, info } = signing.signFolder(dir, loaded);
    assert(format.verifySignature(info.message, signature, [store.publicPem()]), 'does not verify with the device key');
  });
  await test('an unreadable key file is replaced; regenerate makes a different key', async () => {
    const file = path.join(fresh('ud'), deviceKeyLib.FILE_NAME);
    fs.writeFileSync(file, '{ broken');
    const store = deviceKeyLib.create({ file, safeStorage: fakeSafeStorage(), log: quiet });
    assert(store.ensure().created, 'not made');
    const before = store.publicPem();
    store.regenerate();
    assert(store.publicPem() !== before, 'the same key after regenerate');
    assert(deviceKeyLib.create({ file, safeStorage: fakeSafeStorage(), log: quiet }).publicPem() === store.publicPem(), 'the new key was not kept');
  });

  // ---------------------------------------------------------------- the format layer
  const official = keyPair();
  const device = keyPair();
  await test('the format layer says which key verified', async () => {
    const dir = makeMod(fresh('m'), 'which-key', { privateKey: device.privateKey });
    const plain = format.readFolder(dir, [official.publicPem]);
    assert(plain.signed && !plain.verified && plain.signer === null, 'device-signed verified without device keys');
    const withDevice = format.readFolder(dir, [official.publicPem], { deviceKeys: [device.publicPem] });
    assert(withDevice.verified && withDevice.signer === 'device', 'signer: ' + withDevice.signer);
    makeMod(dir, 'which-key', { privateKey: official.privateKey });
    const off = format.readFolder(dir, [official.publicPem], { deviceKeys: [device.publicPem] });
    assert(off.verified && off.signer === 'official', 'signer: ' + off.signer);
    // Never mixed: a device key passed as an official key counts as official, so callers keep them apart.
    const file = path.join(fresh('p'), 'which-key.asciimod');
    makeMod(dir, 'which-key', { privateKey: device.privateKey });
    const info = format.readFolder(dir, [], { deviceKeys: [device.publicPem] });
    zipEntries([
      { name: 'manifest.json', data: fs.readFileSync(path.join(dir, 'manifest.json')) },
      ...Object.entries(info.scripts).map(([name, data]) => ({ name, data })),
      { name: 'signature.txt', data: info.signature + '\n' },
    ], file);
    const pkg = await format.readPackage(file, [official.publicPem], { deviceKeys: [device.publicPem] });
    assert(pkg.signer === 'device', 'package signer: ' + pkg.signer);
    assert((await format.readPackage(file, [official.publicPem])).verified === false, 'package verified without device keys');
  });

  // ---------------------------------------------------------------- official-only paths
  await test('bundled seeding and the mod index refuse a device-signed mod', async () => {
    const officialKeys = [official.publicPem];
    // Bundled: read with the official keys only, so not Verified, and its seeded approval is not a Verified one.
    const bundleDir = fresh('bundle');
    makeMod(path.join(bundleDir, 'dev-bundled'), 'dev-bundled', { privateKey: device.privateKey });
    const bundled = modFolder.listBundled(bundleDir, officialKeys);
    assert(bundled.length === 1 && !bundled[0].info.verified && bundled[0].info.signer === null, 'bundled device mod read as Verified');
    const state = { mods: {}, builtins: {}, indexed: {} };
    modFolder.seed({ bundled, modsDir: fresh('mods'), keys: officialKeys, state });
    assert(state.mods['dev-bundled'].approvedSigned === false && state.mods['dev-bundled'].approvedSigner === null, 'seeded as approved Verified');
    // installFromIndex: even an info that verified with the device key is refused.
    const dir = makeMod(fresh('m'), 'dev-index', { privateKey: device.privateKey });
    const info = format.readFolder(dir, officialKeys, { deviceKeys: [device.publicPem] });
    assert(info.verified && info.signer === 'device', 'setup');
    await refused(() => modFolder.installFromIndex({ info, fromDir: dir, modsDir: fresh('mods'), state, keys: officialKeys }), /Only Verified mods/);
    // The index's own download path (stagePackage) with the app's keys.
    const pkgFile = path.join(fresh('pkg'), 'dev-index-1.0.0.asciimod');
    zipEntries([
      { name: 'manifest.json', data: fs.readFileSync(path.join(dir, 'manifest.json')) },
      ...Object.entries(info.scripts).map(([name, data]) => ({ name, data })),
      { name: 'signature.txt', data: info.signature + '\n' },
    ], pkgFile);
    const bytes = fs.readFileSync(pkgFile);
    const url = 'https://github.com/test/repo/releases/download/mods/dev-index-1.0.0.asciimod';
    const entry = { id: 'dev-index', name: 'Mod dev-index', version: '1.0.0', type: 'Utility', url, sha256: format.sha256(bytes), size: bytes.length };
    const fetch = async u => (u === url ? new Response(bytes, { status: 200 }) : new Response('no', { status: 404 }));
    await refused(() => modIndex.stagePackage(entry, { fetch, workDir: fresh('work'), keys: officialKeys }), /does not verify/);
  });

  // ---------------------------------------------------------------- scriptmods.js, on a stand-in Electron
  const userData = fresh('userdata');
  const modsDir = path.join(userData, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });
  const testKeyFile = path.join(fresh('testkey'), 'official.pub.pem');
  fs.writeFileSync(testKeyFile, official.publicPem);
  let dialogAnswer = 0;
  const dialogs = [];
  const handlers = new Map();
  const fakeElectron = {
    app: { isPackaged: false, getPath: () => userData, on() {} },
    dialog: { showMessageBox: async (...a) => { dialogs.push(a[a.length - 1]); return { response: dialogAnswer }; } },
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    net: {}, session: { fromPartition: () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }) },
  };
  const env = { mods: process.env.ASCIILANDS_MODS_DIR, key: process.env.ASCIIWRAPS_TEST_MOD_PUBKEY };
  process.env.ASCIILANDS_MODS_DIR = modsDir;
  process.env.ASCIIWRAPS_TEST_MOD_PUBKEY = testKeyFile;
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === 'electron' ? fakeElectron : originalLoad.call(this, request, ...rest); };
  const loadedBefore = new Set(Object.keys(require.cache));
  const origWarn = console.warn, origLog = console.log;
  console.warn = () => {}; console.log = () => {};
  try {
    const scriptmods = require('../src/scriptmods.js');
    const broker = require('../src/mod-broker.js');
    const store = deviceKeyLib.create({ file: path.join(userData, deviceKeyLib.FILE_NAME), safeStorage: fakeSafeStorage(), log: quiet });
    store.ensure();
    const deviceKey = () => crypto.createPrivateKey(store.privatePem());
    makeMod(path.join(modsDir, 'dev-mod'), 'dev-mod', { privateKey: deviceKey(), page: true });
    makeMod(path.join(modsDir, 'loose-mod'), 'loose-mod', { network: [] });
    const frame = { url: 'https://asciilands.io/play/' };
    const contents = { isDestroyed: () => false, mainFrame: frame, send() {}, id: 1 };
    const injections = new Map();   // as mods.js: what a call of updateInjection finds
    const updates = [];
    const modsApi = {
      allocateWorld: (() => { let n = 1400; return () => n++; })(), addInjection(spec) { injections.set(spec.id, spec); },
      updateInjection(id) { const s = injections.get(id); if (s) updates.push({ id, on: s.enabled(), stop: s.stopMain ? s.stopMain() : null }); },
      setGameMods() {}, setStateFeed() {}, gameModsChanged() {}, isGamePage: url => /asciilands\.io\/play/.test(url),
      themeState: () => ({ active: null }),
    };
    scriptmods.setDeviceKey(store);
    scriptmods.setDeveloperMode(false);
    scriptmods.seedBuiltins({ dir: fresh('no-bundled') });
    scriptmods.init({ mods: modsApi, getGameContents: () => contents });
    const mod = id => scriptmods.list().find(m => m.id === id);
    const savedState = () => JSON.parse(fs.readFileSync(path.join(modsDir, 'mods.json'), 'utf8'));

    await test('a device-signed mod does not run while developer mode is off', async () => {
      const m = mod('dev-mod');
      assert(m.signer === 'device' && /Developer mode is off/.test(m.problem || ''), 'problem: ' + m.problem);
      const r = await scriptmods.setEnabled('dev-mod', true, { confirm: true });
      assert(!r.ok, 'switched on');
      assert(!scriptmods.runnable('dev-mod').ok, 'runnable');
    });
    await test('with developer mode on it runs like a Verified mod, and the approval records the signer', async () => {
      scriptmods.setDeveloperMode(true);
      assert(!mod('dev-mod').problem, 'problem: ' + mod('dev-mod').problem);
      dialogAnswer = 0;
      dialogs.length = 0;
      const r = await scriptmods.setEnabled('dev-mod', true, { confirm: true });
      assert(r.ok && r.enabled, JSON.stringify(r));
      assert(dialogs.length === 1 && /Signed on this device/.test(dialogs[0].detail), 'the approval dialog does not say Signed on this device');
      assert(/saved data/.test(dialogs[0].detail), 'the approval dialog does not mention storage');
      const entry = savedState().mods['dev-mod'];
      assert(entry.approvedSigner === 'device' && entry.approvedSigned === true, 'saved: ' + JSON.stringify(entry));
      const run = scriptmods.runnable('dev-mod');
      assert(run.ok && run.mod.signed && run.mod.network.join() === 'https://example.com', 'runnable: ' + JSON.stringify(run));
      assert(scriptmods.gameCodeRuns('dev-mod'), 'its game code does not run');
      // The app's services for official mods (photos, far buildings) are not for it.
      assert(!scriptmods.officialGameCodeRuns('dev-mod'), 'officialGameCodeRuns is true for a device-signed mod');
      assert(mod('dev-mod').verified && mod('dev-mod').signer === 'device' && !mod('dev-mod').builtin, 'summary');
      // The mod index never counts it as its own Verified copy.
      assert(scriptmods.indexInstalled()['dev-mod'].verified === false, 'indexInstalled says Verified');
    });
    await test('the same files signed with the official key have to be approved again', async () => {
      makeMod(path.join(modsDir, 'dev-mod'), 'dev-mod', { privateKey: official.privateKey, page: true });
      scriptmods.setDeveloperMode(true);         // reads the mods again
      const m = mod('dev-mod');
      assert(m.signer === 'official' && m.needsApproval, 'still approved after the signer changed: ' + JSON.stringify(m));
      assert(!scriptmods.runnable('dev-mod').ok, 'runs on the old approval');
      makeMod(path.join(modsDir, 'dev-mod'), 'dev-mod', { privateKey: deviceKey(), page: true });
      scriptmods.setDeveloperMode(true);
      assert(!mod('dev-mod').needsApproval, 'the device approval was lost');
    });
    await test('turning developer mode off stops it, with the reason', async () => {
      scriptmods.setDeveloperMode(false);
      const m = mod('dev-mod');
      assert(!m.enabled && /Developer mode is off/.test(m.problem || ''), JSON.stringify(m));
      assert(!scriptmods.gameCodeRuns('dev-mod') && !scriptmods.runnable('dev-mod').ok, 'still runs');
    });
    await test('a new key stops every mod signed with the old one', async () => {
      scriptmods.setDeveloperMode(true);
      assert(!mod('dev-mod').problem, 'setup');
      store.regenerate();
      scriptmods.setDeveloperMode(true);
      const m = mod('dev-mod');
      assert(/signature does not match/.test(m.problem || '') && m.signer === null, JSON.stringify(m));
      assert(!scriptmods.runnable('dev-mod').ok, 'still runnable');
    });
    await test('the private key is never in what the launcher is given', async () => {
      makeMod(path.join(modsDir, 'dev-mod'), 'dev-mod', { privateKey: deviceKey(), page: true });
      scriptmods.setDeveloperMode(true);
      const body = store.privatePem().split('\n').filter(l => l && !l.startsWith('-----')).join('');
      const given = JSON.stringify({ scriptMods: scriptmods.list(), deviceKey: store.info() });
      assert(!given.includes(KEY_WORDS) && !given.includes(body), 'the private key is in the launcher state');
      // main.js: launcherState gives deviceKey.info() only; privatePem() is called once, straight into the clipboard.
      const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
      const stateFn = main.slice(main.indexOf('function launcherState('), main.indexOf('\n}\n', main.indexOf('function launcherState(')));
      assert(/deviceKey\.info\(\)/.test(stateFn) && !/privatePem/.test(stateFn), 'launcherState');
      const calls = main.match(/privatePem\(/g) || [];
      assert(calls.length === 1 && /clipboard\.writeText\(deviceKey\.privatePem\(\)\)/.test(main), 'privatePem is used elsewhere in main.js');
      const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'launcher', 'launcher-preload.js'), 'utf8');
      assert(!/privatePem|clipboard\./.test(preload), 'the launcher preload touches the key or the clipboard');
    });

    // ---------------------------------------------------------------- storage through scriptmods and the broker
    const event = { sender: contents, senderFrame: frame };
    const storageHandler = handlers.get('asciimod:storage');
    await test('the broker gives storage to a running mod, signed or not, and refuses the rest', async () => {
      assert(typeof storageHandler === 'function', 'no asciimod:storage handler');
      dialogAnswer = 0;
      assert((await scriptmods.setEnabled('dev-mod', true, { confirm: true })).ok, 'dev-mod not on');
      let r = await storageHandler(event, 'dev-mod', 'set', 'a', '1');
      assert(r.value === true, JSON.stringify(r));
      r = await storageHandler(event, 'dev-mod', 'get', 'a');
      assert(r.value === '1', JSON.stringify(r));
      // Unsigned: refused while it does not run, then allowed.
      r = await storageHandler(event, 'loose-mod', 'set', 'a', '2');
      assert(r.error, 'an unsigned mod that does not run got storage');
      await scriptmods.setAllowUnsigned(true);
      dialogAnswer = 0;
      assert((await scriptmods.setEnabled('loose-mod', true, { confirm: true })).ok, 'loose-mod not on');
      r = await storageHandler(event, 'loose-mod', 'set', 'a', '2');
      assert(r.value === true, JSON.stringify(r));
      // Isolation: each mod sees its own value.
      assert((await storageHandler(event, 'dev-mod', 'get', 'a')).value === '1', 'dev-mod sees loose-mod\'s value');
      assert((await storageHandler(event, 'loose-mod', 'get', 'a')).value === '2', 'loose-mod sees dev-mod\'s value');
      // Not from the game page.
      r = await storageHandler({ sender: {}, senderFrame: frame }, 'dev-mod', 'get', 'a');
      assert(/game page/.test(r.error || ''), 'another sender got storage');
      r = await storageHandler(event, 'dev-mod', 'eval', 'a');
      assert(r.error, 'an unknown call');
      await scriptmods.setEnabled('loose-mod', false);
      assert((await storageHandler(event, 'loose-mod', 'get', 'a')).error, 'a mod that is off got storage');
    });
    await test('storage is kept when a mod is switched off and deleted with the mod', async () => {
      scriptmods.storage.flush();
      const file = scriptmods.storage.fileOf('loose-mod');
      assert(fs.existsSync(file), 'not written');
      assert(JSON.parse(fs.readFileSync(file, 'utf8')).a === 2, 'lost when switched off');
      assert((await scriptmods.remove('loose-mod')).ok, 'not removed');
      assert(!fs.existsSync(file), 'the data is still there after Delete');
      await scriptmods.storage.set('dev-mod', 'b', '"x"');
      scriptmods.storage.flush();
      assert(fs.existsSync(scriptmods.storage.fileOf('dev-mod')), 'setup');
      updates.length = 0;
      await scriptmods.removeForIndex('dev-mod');
      assert(!fs.existsSync(scriptmods.storage.fileOf('dev-mod')), 'the data is still there after the index removed the mod');
    });
    await test('a running mod that is deleted stops at once: its page code is off and its stop code is at hand', async () => {
      const stopped = id => updates.find(u => u.id === 'gamemod:' + id && !u.on && /window\.__t = 0;/.test(u.stop || ''));
      assert(stopped('dev-mod'), 'removed by the index: ' + JSON.stringify(updates));
      makeMod(path.join(modsDir, 'dev-mod'), 'dev-mod', { privateKey: deviceKey(), page: true });
      scriptmods.setDeveloperMode(true);
      dialogAnswer = 0;
      assert((await scriptmods.setEnabled('dev-mod', true, { confirm: true })).ok && scriptmods.gameCodeRuns('dev-mod'), 'setup');
      updates.length = 0;
      assert((await scriptmods.remove('dev-mod')).ok, 'not removed');
      assert(stopped('dev-mod'), 'deleted by the player: ' + JSON.stringify(updates));
    });
  } finally {
    console.warn = origWarn; console.log = origLog;
    Module._load = originalLoad;
    for (const k of Object.keys(require.cache)) if (!loadedBefore.has(k)) delete require.cache[k];
    if (env.mods === undefined) delete process.env.ASCIILANDS_MODS_DIR; else process.env.ASCIILANDS_MODS_DIR = env.mods;
    if (env.key === undefined) delete process.env.ASCIIWRAPS_TEST_MOD_PUBKEY; else process.env.ASCIIWRAPS_TEST_MOD_PUBKEY = env.key;
  }

  // ---------------------------------------------------------------- mod-storage.js
  await test('storage limits: key length, value type, 256 KB per mod', async () => {
    const s = modStorage.create({ dir: fresh('st'), log: quiet });
    assert(/128/.test(s.call('m1', 'set', 'k'.repeat(129), '1').error || ''), 'a 129-character key');
    assert(s.call('m1', 'set', '', '1').error, 'an empty key');
    assert(s.call('m1', 'set', 'k', 'not json').error, 'text that is not JSON');
    assert(s.call('m1', 'set', 'k'.repeat(128), '1').value === true, 'a 128-character key refused');
    const big = JSON.stringify('x'.repeat(200 * 1024));
    assert(s.call('m1', 'set', 'big', big).value === true, '200 KB refused');
    assert(/full/.test(s.call('m1', 'set', 'more', big).error || ''), 'more than 256 KB accepted');
    // Replacing a value counts only the new one.
    assert(s.call('m1', 'set', 'big', big).value === true, 'replacing a value counted twice');
    assert(s.usage('m1').bytes <= modStorage.LIMITS.bytes, 'over the limit');
    s.call('m1', 'remove', 'big');
    assert(s.call('m1', 'set', 'more', big).value === true, 'space not given back by remove');
  });
  await test('storage writes are coalesced and survive a restart', async () => {
    const dir = fresh('st');
    const s = modStorage.create({ dir, delayMs: 60000, log: quiet });
    for (let i = 0; i < 500; i++) s.call('m1', 'set', 'n', String(i));
    assert(!fs.existsSync(s.fileOf('m1')), 'written at once (not coalesced)');
    s.flush();
    const again = modStorage.create({ dir, log: quiet });
    assert(again.call('m1', 'get', 'n').value === '499', 'not kept');
    assert(JSON.stringify(again.call('m1', 'keys').value) === '["n"]', 'keys');
    again.call('m1', 'clear');
    again.flush();
    assert(!fs.existsSync(again.fileOf('m1')), 'clear left a file');
    assert(again.call('m1', 'get', 'n').value === null, 'missing is null');
    const t = modStorage.create({ dir, delayMs: 60000, log: quiet });
    t.call('m2', 'set', 'a', '1');
    assert(t.deleteMod('m2') && !fs.existsSync(t.fileOf('m2')), 'deleteMod');
    t.flush();
    assert(!fs.existsSync(t.fileOf('m2')), 'a pending write came back after deleteMod');
    await refused(() => t.keys('../evil'), /bad mod id/);
  });

  // ---------------------------------------------------------------- the prelude: storage and the state feed
  // A stand-in page for the mod's world: enough DOM for the prelude.
  function fakePage() {
    const attrs = new Map();
    const nodes = new Map();
    const bodyClasses = new Set();
    const root = {
      getAttribute: n => (attrs.has(n) ? attrs.get(n) : null),
      setAttribute: (n, v) => attrs.set(n, String(v)),
      removeAttribute: n => attrs.delete(n),
      hasAttribute: n => attrs.has(n),
      appendChild() {},
    };
    const document = {
      documentElement: root,
      body: { classList: { contains: c => bodyClasses.has(c) } },
      getElementById: id => nodes.get(id) || null,
      createElement: () => ({ setAttribute() {}, style: {}, attachShadow: () => ({}) }),
    };
    const g = {
      document, innerWidth: 1280, innerHeight: 720, console: quiet,
      URL: Object.assign(function () {}, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
      Blob: function () {}, MessageChannel: function () {}, Worker: function () {},
      MutationObserver: function () { return { observe() {}, disconnect() {} }; },
      setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
      navigator: {},
    };
    g.globalThis = g;
    return { g, attrs, nodes, bodyClasses };
  }
  function startPrelude(page, bridge, id = 'state-mod') {
    page.g.__asciimodBridge = () => bridge;
    const [prelude] = runtime.build({ id, name: id, signed: false, main: '' });
    const ctx = vm.createContext(page.g);
    vm.runInContext(prelude, ctx);
    return page.g.asciiwraps;
  }
  await test('the prelude\'s asciiwraps.storage round-trips JSON through the bridge', async () => {
    const s = modStorage.create({ dir: fresh('st'), log: quiet });
    const bridge = { storage: async (op, key, json) => s.call('pre-mod', op, key, json), onTheme() {}, theme: async () => null, onSocketEvent() {} };
    const api = startPrelude(fakePage(), bridge, 'pre-mod');
    await api.storage.set('o', { a: [1, 'b'], n: null });
    const back = await api.storage.get('o');
    assert(JSON.stringify(back) === '{"a":[1,"b"],"n":null}', 'got ' + JSON.stringify(back));
    assert(await api.storage.get('missing') === undefined, 'a missing key is not undefined');
    await api.storage.set('z', null);
    assert(await api.storage.get('z') === null, 'a stored null');
    await refused(() => api.storage.set('u', undefined), /JSON/);
    await refused(() => api.storage.get('k'.repeat(129)), /1 to 128/);
    assert(JSON.stringify(await api.storage.keys()) === '["o","z"]', 'keys');
    await api.storage.clear();
    assert((await api.storage.keys()).length === 0, 'clear');
  });
  await test('the state feed has the world time, camera, indoors, menu and window size', async () => {
    const page = fakePage();
    const api = startPrelude(page, null);
    let s = api.state.get();
    for (const k of ['inWorld', 'region', 'x', 'y', 'realm', 'theme', 'worldTime', 'dayPeriod', 'camera', 'indoors', 'menuOpen', 'viewport']) assert(k in s, 'no ' + k);
    assert(s.worldTime === null && s.dayPeriod === null && s.camera === null && s.realm === null && s.indoors === false && s.menuOpen === false, JSON.stringify(s));
    assert(s.viewport.width === 1280 && s.viewport.height === 720, 'viewport');
    page.nodes.set('zone-clock', { hidden: false, textContent: '☼ 14:05', title: 'Day, world time' });
    page.attrs.set('data-asciiwraps-view', JSON.stringify({ camera: 'telescope', indoors: true, realm: 'eu' }));
    page.attrs.set('data-position-readout', JSON.stringify({ zone: 'explore-p20-m11', x: 3, y: -4 }));
    page.bodyClasses.add('game-menu-open');
    page.g.innerWidth = 800;
    s = api.state.get();
    assert(s.worldTime === '14:05' && s.dayPeriod === 'Day', 'clock: ' + s.worldTime + ' ' + s.dayPeriod);
    assert(s.camera === 'telescope' && s.realm === 'eu' && s.indoors === true && s.menuOpen === true && s.viewport.width === 800, JSON.stringify(s));
    assert(s.inWorld && s.region === 'explore-p20-m11' && s.x === 3, 'position');
    assert(Object.isFrozen(s) && Object.isFrozen(s.viewport), 'not frozen');
    page.attrs.set('data-asciiwraps-view', JSON.stringify({ camera: 'hacked', indoors: 'yes', realm: 'xx' }));
    page.nodes.get('zone-clock').hidden = true;
    s = api.state.get();
    assert(s.camera === null && s.realm === null && s.indoors === false && s.worldTime === null, 'bad values are not dropped');
  });
  await test('the page reader writes the camera view and the interior view', async () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'position-reader.js'), 'utf8');
    const page = fakePage();
    const panel = { hidden: false };
    const mask = { hidden: true };
    page.nodes.set('zone-panel', panel);
    page.nodes.set('camera-telescope-mask', mask);
    let tick = null;
    page.g.setInterval = fn => { if (!tick) tick = fn; return 1; };
    page.g.window = page.g;
    const ctx = vm.createContext(page.g);
    vm.runInContext(source, ctx);
    const view = () => JSON.parse(page.attrs.get('data-asciiwraps-view'));
    assert(view().camera === 'play' && view().indoors === false && view().realm === null, JSON.stringify(view()));
    page.g.BROWSERLANDS_RUNTIME = { realm: 'na' };
    page.g.akCameraInspect = true;
    mask.hidden = false;
    page.g.__positionReader.start();
    assert(view().camera === 'telescope' && view().realm === 'na', 'telescope: ' + JSON.stringify(view()));
    mask.hidden = true;
    page.g.BrowserlandsInterior = { state: () => ({ active: true }) };
    page.g.__positionReader.start();
    assert(view().camera === 'freecam' && view().indoors === true, 'freecam/indoors: ' + JSON.stringify(view()));
    panel.hidden = true;
    page.g.__positionReader.start();
    assert(view().indoors === false, 'indoors outside the world');
    page.g.__positionReader.stop();
    assert(!page.attrs.has('data-asciiwraps-view'), 'stop() left the attribute');
  });
}

module.exports = { run };
if (require.main === module) run().then(r => { console.log(`device signing tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
