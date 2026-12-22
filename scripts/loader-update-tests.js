'use strict';
/* Tests for the loader's own updates (src/loader-update.js,
   src/loader-update-helper.js, the entry point src/boot.js and
   src/test-build.js). Plain node, no Electron, no network: fetch
   is mocked, every folder is a temporary one, the "exes" are small node
   scripts, and every key is made fresh for the run (the real signing key is
   never read). Run by scripts/check.js (npm run check).

   Covered: the loader list's signature and its label (a mod index signature
   never passes for it, nor the other way round); the sequence (a lower one
   refused, also after a restart; the same one only with the same bytes);
   semver order, channels and never offering the running or an older
   version; the release address rules (in the list and on every redirect);
   size and sha256 mismatches and too large downloads refused, the partial
   file deleted; zips with "..", absolute names, backslashes, entries
   outside the app folder, or files shipped-files.json does not list
   refused; the staged app's version and channel (from app.asar); the app's
   side end to end (check, Update, the helper started, quit) with a mocked
   spawn, from source and in a folder without shipped-files.json; and the
   helper's swap in a temporary folder: success, the new exe failing (the
   old one put back and started), a file of someone else's in the way,
   the old app that does not close, and files not in shipped-files.json
   never touched. Code updates and the installer: the list's "code" and
   "installer" and "portable"; the portable copy (its helper's swap, rollback,
   cleanup and waiter); which update a copy takes (the same Electron and themes: the
   app.asar only; else the Setup exe for an installed copy, the zip for a
   zip copy); the stored code's checks and the start guard; boot.js with a
   fake app; the Settings > Apps version (reg.exe mocked). The installer's
   name in package.json. And released 1.3.4's own updater (from git)
   accepting a list and zip made the new way. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync, execFileSync } = require('child_process');
const Module = require('module');
const { EventEmitter } = require('events');
const lu = require('../src/loader-update.js');
const boot = require('../src/boot.js');
const testBuild = require('../src/test-build.js');
const { DISPLAY_NAME } = require('../src/app-name.js');
const modIndex = require('../src/mod-index.js');
const { zipEntries } = require('./zip.js');

const HELPER = path.join(__dirname, '..', 'src', 'loader-update-helper.js');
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

const keyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKey };
};
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const REL = 'https://github.com/sickbadassdragon/asciiwraps/releases/download/';

let scratch;
let counter = 0;
const fresh = name => path.join(scratch, `${name}-${++counter}`);

// A minimal app.asar holding only package.json (the real layout: a pickled
// JSON header, then the files).
function makeAsar(pkg) {
  const data = Buffer.from(JSON.stringify(pkg));
  const header = Buffer.from(JSON.stringify({ files: { 'package.json': { size: data.length, offset: '0' } } }));
  const padded = Math.ceil(header.length / 4) * 4;
  const pickle = Buffer.alloc(8 + padded);
  pickle.writeUInt32LE(4 + padded, 0);
  pickle.writeInt32LE(header.length, 4);
  header.copy(pickle, 8);
  const pre = Buffer.alloc(8);
  pre.writeUInt32LE(4, 0);
  pre.writeUInt32LE(pickle.length, 4);
  return Buffer.concat([pre, pickle, data]);
}
const shippedList = (files, dirs) => Buffer.from(JSON.stringify({ version: 1, app: lu.APP_NAME, files: [...files].sort(), dirs }, null, 2));

// A release zip: { file, bytes }. files: { rel: Buffer } (shipped-files.json and app.asar added).
function makeReleaseZip({ version = '1.4.0', channel = 'experimental', files = {}, extra = [], list = null } = {}) {
  const all = {
    [lu.EXE_NAME]: Buffer.from('new exe ' + version),
    [lu.ASAR]: makeAsar({ name: 'asciilands-desktop', productName: lu.APP_NAME, version, asciiwrapsChannel: channel }),
    'locales/en-US.pak': Buffer.from('pak'),
    ...files,
  };
  const names = [...Object.keys(all), lu.SHIPPED];
  all[lu.SHIPPED] = shippedList(list || names, ['locales', 'resources']);
  const entries = Object.entries(all).map(([rel, data]) => ({ name: `${lu.APP_NAME}/${rel}`, data }));
  const file = fresh('release') + '.zip';
  zipEntries([...entries, ...extra], file);
  return { file, bytes: fs.readFileSync(file) };
}

// A mocked fetch: url -> { status, body, headers } or a function.
function mockFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(url);
    let r = routes[url];
    if (typeof r === 'function') r = await r(url, init);
    if (!r) return new Response('not found', { status: 404 });
    const headers = new Headers(r.headers || {});
    return new Response(r.status >= 300 && r.status < 400 ? null : r.body, { status: r.status || 200, headers });
  };
  fn.calls = calls;
  return fn;
}

function signedList(value, key, label = 'loader') {
  const bytes = Buffer.from(JSON.stringify(value, null, 2));
  const sig = label === 'loader' ? lu.signIndex(bytes, key.privateKey) : modIndex.signIndex(label, bytes, key.privateKey);
  return { bytes, sig };
}
const listValue = (sequence, channels) => ({ format: 1, kind: 'loader', sequence, channels });
const entryFor = (version, zipBytes, name = `Asciilands-Desktop-${version}-win-x64.zip`) => ({
  version, url: `${REL}v${version}/${name}`, sha256: sha(zipBytes), size: zipBytes.length,
});

// ---------------------------------------------------------------- code updates and the installer
const ELECTRON = '45.5.0';
const INDEX_URL = 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/loader.json';
const codeAsar = (version, extra = {}) => makeAsar({ name: 'asciilands-desktop', productName: lu.APP_NAME, version, asciiwrapsChannel: 'experimental', ...extra });
const assetOf = (version, name, bytes) => ({ url: `${REL}v${version}/${name}`, sha256: sha(bytes), size: bytes.length });
const portableExe = version => Buffer.from('portable ' + version);
// A new-style list entry: the zip, the app.asar (code), the Setup exe and the portable exe.
function fullEntry(version, { zipBytes = Buffer.from('zip'), asar = codeAsar(version), electron = ELECTRON, themes, setup = Buffer.from('setup ' + version) }) {
  return {
    version, ...assetOf(version, `Asciiwraps-Modloader-${version}-win-x64.zip`, zipBytes),
    code: { ...assetOf(version, `Asciiwraps-Modloader-${version}-app.asar`, asar), electron, themes },
    installer: assetOf(version, `Asciiwraps-Modloader-Setup-${version}.exe`, setup),
    portable: assetOf(version, `Asciiwraps-Modloader-${version}-portable.exe`, portableExe(version)),
  };
}
const fakeSpawner = (spawned, probeAnswer = 'asciiwraps-helper-ok') => (cmd, args, options) => {
  spawned.push({ cmd, args, options });
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.pid = 4242;
  child.unref = () => {};
  child.kill = () => {};
  setImmediate(() => {
    child.emit('spawn');
    if (args[0] === '-e') { child.stdout.emit('data', probeAnswer); child.emit('exit', 0); }
  });
  return child;
};

// A copy of 1.3.5 (installed, unzipped or portable) and a release on a mocked GitHub.
function codeSide(key, { installed = false, portable = false, probeAnswer = 'asciiwraps-helper-ok', themeFiles = {}, listedThemes, electron = ELECTRON, userData = null, entry: change = {}, booted = { shippedVersion: '1.3.5', code: null, reason: '', stale: false } } = {}) {
  const base = fresh('codeside');
  // A portable copy: the app in the stub's folder in "temp", the saved exe elsewhere.
  const tmpdir = path.join(base, 'tmp');
  const appDir = portable ? path.join(tmpdir, 'OldStubFolder0123456789') : path.join(base, lu.APP_NAME);
  const portableFile = path.join(base, 'My Games', 'Asciiwraps-Modloader-1.3.5-portable.exe');
  if (portable) writeTree(base, { 'My Games/Asciiwraps-Modloader-1.3.5-portable.exe': 'old portable' });
  const ud = userData || path.join(base, 'userData');
  writeTree(appDir, { [lu.EXE_NAME]: 'exe', ...themeFiles, ...(installed ? { [lu.UNINSTALLER_NAME]: 'u' } : {}) });
  writeTree(appDir, { [lu.SHIPPED]: shippedList([lu.EXE_NAME, lu.SHIPPED, ...Object.keys(themeFiles)], ['resources']) });
  const asar = codeAsar('1.4.0');
  const setup = Buffer.from('setup 1.4.0');
  const release = makeReleaseZip({ version: '1.4.0' });
  const themes = listedThemes || lu.themesFingerprint(appDir);
  const entry = { ...fullEntry('1.4.0', { zipBytes: release.bytes, asar, setup, themes, electron: ELECTRON }), ...change };
  const list = signedList(listValue(2, { experimental: entry }), key);
  const routes = { [INDEX_URL]: { body: list.bytes }, [INDEX_URL + '.sig']: { body: list.sig }, [entry.url]: { body: release.bytes } };
  if (entry.code) routes[entry.code.url] = { body: asar };
  if (entry.installer) routes[entry.installer.url] = { body: setup };
  if (entry.portable) routes[entry.portable.url] = { body: portableExe('1.4.0') };
  const fetch = mockFetch(routes);
  const spawned = [];
  const make = (over = {}) => lu.create({
    userData: ud, appDir, execPath: path.join(appDir, lu.EXE_NAME), pid: 999, version: '1.3.5', channel: 'experimental', isPackaged: true,
    keys: [key.publicPem], fetch, indexUrl: INDEX_URL, spawn: fakeSpawner(spawned, probeAnswer), electron, boot: booted, displayName: DISPLAY_NAME,
    run: async () => { throw new Error('reg must not run'); },
    env: portable ? { PORTABLE_EXECUTABLE_FILE: portableFile } : {}, tmpdir, extraArgs: ['--user-data-dir=X'], retryMs: [], ...over,
  });
  return { updater: make(), make, appDir, userData: ud, fetch, spawned, entry, asar, list, codeDir: lu.codeDirOf(ud), tmpdir, portableFile };
}
const go = async s => {
  await s.updater.check();
  const done = { quit: 0, restart: 0 };
  done.result = await s.updater.update({ quit: () => { done.quit++; }, restart: () => { done.restart++; } });
  return done;
};
// A stored code update, as the updater leaves it.
function stored(key, { version = '1.4.0', asar = codeAsar(version), electron = ELECTRON } = {}) {
  const userData = fresh('stored');
  const dir = lu.codeDirOf(userData);
  const entry = fullEntry(version, { asar, electron, themes: sha('') });
  const list = signedList(listValue(3, { experimental: entry }), key);
  fs.mkdirSync(dir, { recursive: true });
  const downloaded = path.join(dir, 'x.download');
  fs.writeFileSync(downloaded, asar);
  const file = lu.storeCode({ dir, downloaded, token: '0123456789abcdef', version, code: entry.code, listBytes: list.bytes, sig: list.sig });
  const choose = (over = {}) => lu.chooseCode({ dir, shippedVersion: '1.3.5', channel: 'experimental', electron: ELECTRON, keys: [key.publicPem], ...over });
  const forStart = () => lu.codeForStart({ dir, shippedVersion: '1.3.5', channel: 'experimental', electron: ELECTRON, keys: [key.publicPem] });
  return { userData, dir, file, choose, forStart };
}
// boot.js with a fake Electron.
function bootRun(key, userData, { load = () => {}, windows = 1, env = {}, spawn: spawnWith } = {}) {
  const loaded = [];
  const relaunches = [];
  const exits = [];
  let ready = null;
  let timer = null;
  const app = {
    isPackaged: true, getPath: () => userData, setPath: () => {}, setVersion: () => {}, setAppPath: () => {},
    once: (name, fn) => { if (name === 'ready') ready = fn; }, relaunch: o => relaunches.push(o), exit: c => exits.push(c),
  };
  const proc = new EventEmitter();
  proc.pid = 1;
  const state = boot.start({
    app, proc, env, spawn: spawnWith, argv: ['app.exe', '--x'], electronVersion: ELECTRON, pkg: { version: '1.3.5', asciiwrapsChannel: 'experimental' },
    shippedRoot: path.join(userData, 'shipped'), publicKeyPem: key.publicPem, BrowserWindow: { getAllWindows: () => new Array(windows) },
    timers: { setTimeout: fn => { timer = fn; return {}; }, clearTimeout: () => { timer = null; } },
    load: file => { loaded.push(file); load(file); },
  });
  return { state, loaded, relaunches, exits, proc, ready: () => ready && ready(), expire: () => timer && timer() };
}

// ---------------------------------------------------------------- the portable swap
// The "exes" are node scripts (started with job.launcher = node, tests only):
// each writes what it was started with into ran-<name>.json beside it.
const FAKE_EXE = label => `require('fs').writeFileSync(require('path').join(__dirname, 'ran-${label}.json'), JSON.stringify({ args: process.argv.slice(2), runAsNode: process.env.ELECTRON_RUN_AS_NODE || null, portable: process.env.PORTABLE_EXECUTABLE_FILE || null }));`;
const PORTABLE_NAME = 'Asciiwraps Modloader.exe';
function portableSetup({ newMissing = false } = {}) {
  const dir = fresh('portable');
  const token = crypto.randomBytes(8).toString('hex');
  const target = path.join(dir, PORTABLE_NAME);
  const newFile = `${target}.download-${token}`;
  writeTree(dir, { [PORTABLE_NAME]: FAKE_EXE('old'), 'notes.txt': 'mine', ...(newMissing ? {} : { [path.basename(newFile)]: FAKE_EXE('new') }) });
  const work = fresh('work');
  fs.mkdirSync(work);
  const helperFile = path.join(work, 'portable-helper.js');
  fs.writeFileSync(helperFile, lu.PORTABLE_HELPER_SOURCE);
  const job = { target, newFile, old: `${target}.old-${token}`, startArgs: ['--user-data-dir=X'], waitMs: 5000, logFile: path.join(work, 'update.log'), launcher: process.execPath };
  return { dir, target, newFile, work, helperFile, job };
}
// Runs the helper the way the app does: a separate process, ELECTRON_RUN_AS_NODE and the stub's variables set.
async function runPortableHelper(s, job = s.job) {
  const jobFile = path.join(s.work, 'portable-job.json');
  fs.writeFileSync(jobFile, JSON.stringify(job));
  const child = spawn(process.execPath, [s.helperFile, jobFile], { stdio: 'ignore', cwd: s.work, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORTABLE_EXECUTABLE_FILE: s.target } });
  await new Promise(r => child.on('exit', r));
  return { log: fs.existsSync(job.logFile) ? fs.readFileSync(job.logFile, 'utf8') : '', jobLeft: fs.existsSync(jobFile) };
}
async function waitFor(fn, ms) { const until = Date.now() + ms; while (Date.now() < until) { if (fn()) return true; await sleep(50); } return false; }
const ran = (dir, label) => { const f = path.join(dir, `ran-${label}.json`); return waitFor(() => fs.existsSync(f), 5000).then(ok => (ok ? JSON.parse(fs.readFileSync(f, 'utf8')) : null)); };
// Holds a file open without delete sharing, as the portable exe's stub holds its own exe.
function holdFile(file, ms) {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `$f = [System.IO.File]::Open('${file.replace(/'/g, "''")}', 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); Start-Sleep -Milliseconds ${ms}; $f.Close()`;
  const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  return new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', d => { out += d; if (out.includes('held')) resolve(child); });
    child.on('error', reject);
    child.on('exit', () => reject(new Error('powershell did not hold the file')));
  });
}

async function portableTests(key) {
  await test('portable: the install kind; the saved exe must be there', () => {
    const dir = fresh('kind');
    writeTree(dir, { [lu.UNINSTALLER_NAME]: 'u', 'saved/p.exe': 'x' });
    const saved = path.join(dir, 'saved', 'p.exe');
    const kind = env => lu.installKind({ isPackaged: true, appDir: dir, env });
    assert(kind({ PORTABLE_EXECUTABLE_FILE: saved }) === 'portable', 'portable is checked before installer');
    assert(kind({ PORTABLE_EXECUTABLE_FILE: saved + '.missing.exe' }) === 'folder', 'a portable file that is not there');
    assert(kind({ PORTABLE_EXECUTABLE_FILE: 'relative.exe' }) === 'folder', 'a relative portable file');
    assert(kind({}) === 'installer' && lu.portableFileOf({ PORTABLE_EXECUTABLE_FILE: saved }) === saved);
  });
  await test('portable helper: the old exe aside, the new one in place and started without ELECTRON_RUN_AS_NODE', async () => {
    const s = portableSetup();
    const { log, jobLeft } = await runPortableHelper(s);
    assert(fs.readFileSync(s.target, 'utf8') === FAKE_EXE('new'), 'the exe is not the new one\n' + log);
    assert(fs.readFileSync(s.job.old, 'utf8') === FAKE_EXE('old'), 'the old exe is not kept aside');
    assert(!fs.existsSync(s.newFile) && readTree(s.dir, 'notes.txt') === 'mine');
    const r = await ran(s.dir, 'new');
    assert(r && JSON.stringify(r.args) === '["--user-data-dir=X"]' && r.runAsNode === null && r.portable === null, 'the new exe was not started as it should be: ' + JSON.stringify(r));
    assert(!fs.existsSync(path.join(s.dir, 'ran-old.json')), 'the old exe was started');
    assert(/is the new version now/.test(log) && !jobLeft, log);
  });
  await test('portable helper: when the new exe cannot be put in place, the old one is put back and started', async () => {
    const s = portableSetup({ newMissing: true });
    const { log } = await runPortableHelper(s);
    assert(fs.readFileSync(s.target, 'utf8') === FAKE_EXE('old') && !fs.existsSync(s.job.old), 'the old exe was not put back\n' + log);
    assert(await ran(s.dir, 'old'), 'the old exe was not started again');
    assert(/could not be put in place/.test(log) && /put back/.test(log), log);
  });
  await test('portable helper: a job naming files in another folder is refused; nothing changes or starts', async () => {
    const s = portableSetup();
    const { log } = await runPortableHelper(s, { ...s.job, newFile: path.join(scratch, 'elsewhere.exe') });
    assert(/not usable/.test(log), log);
    assert(fs.readFileSync(s.target, 'utf8') === FAKE_EXE('old') && fs.existsSync(s.newFile));
    await sleep(300);
    assert(!fs.readdirSync(s.dir).some(n => n.startsWith('ran-')), 'something was started');
  });
  if (process.platform === 'win32') {
    // The portable exe's stub keeps its own file open until it exits.
    await test('portable helper: waits while the old exe is held open, then swaps', async () => {
      const s = portableSetup();
      const holder = await holdFile(s.target, 1500);
      let threw = null;
      try { fs.renameSync(s.target, s.target + '.x'); fs.renameSync(s.target + '.x', s.target); } catch (err) { threw = err.code; }
      assert(threw === 'EBUSY' || threw === 'EPERM', 'a held file could be renamed: the test does not hold it the way the stub does (' + threw + ')');
      const { log } = await runPortableHelper(s);
      holder.kill();
      assert(fs.readFileSync(s.target, 'utf8') === FAKE_EXE('new'), 'not swapped after the file was released\n' + log);
      assert(await ran(s.dir, 'new'), 'the new exe was not started');
    });
    await test('portable helper: an old exe that stays held is left alone, the download deleted, the old one started', async () => {
      const s = portableSetup();
      const holder = await holdFile(s.target, 4000);
      const { log } = await runPortableHelper(s, { ...s.job, waitMs: 600 });
      holder.kill();
      assert(fs.readFileSync(s.target, 'utf8') === FAKE_EXE('old'), 'the old exe changed\n' + log);
      assert(!fs.existsSync(s.newFile) && !fs.existsSync(s.job.old), 'leftovers');
      assert(/nothing changed/.test(log), log);
      await new Promise(r => holder.exitCode !== null ? r() : holder.on('exit', r));
      assert(await ran(s.dir, 'old'), 'the old exe was not started again');
    });
  }
  await test('portable cleanup removes only this exe\'s .old-<token> and .download-<token> files', () => {
    const s = portableSetup();
    const keep = ['notes.txt', PORTABLE_NAME, PORTABLE_NAME + '.old', 'Other.exe.old-0123456789abcdef', PORTABLE_NAME + '.old-xyz'];
    for (const n of keep) fs.writeFileSync(path.join(s.dir, n), 'k');
    fs.writeFileSync(`${s.target}.old-0123456789abcdef`, 'x');
    lu.cleanupPortable(s.target);
    const left = fs.readdirSync(s.dir);
    for (const n of keep) assert(left.includes(n), `${n} was removed`);
    assert(left.length === keep.length, 'left: ' + left.join(', '));
  });
  await test('portable: the old temp folder is removed only when it is exactly that', () => {
    const tmp = fresh('tmp');
    const ok = path.join(tmp, '2qGfPZ0m3bQyT5Xz7Lk9VwJ1abc');
    writeTree(ok, { [lu.EXE_NAME]: 'x', ['sub/' + lu.EXE_NAME]: 'x' });
    const ctx = { tmpdir: tmp, execPath: path.join(tmp, 'other', lu.EXE_NAME) };
    assert(lu.oldTempProblem(ok, ctx) === null, lu.oldTempProblem(ok, ctx));
    assert(lu.oldTempProblem(path.join(ok, 'sub'), ctx), 'a folder deeper down');
    assert(lu.oldTempProblem(tmp, ctx), 'temp itself');
    assert(lu.oldTempProblem(ok, { ...ctx, execPath: path.join(ok, lu.EXE_NAME) }), 'the running app\'s own folder');
    writeTree(tmp, { 'SomeOtherFolder123/readme.txt': 'x', ['short/' + lu.EXE_NAME]: 'x' });
    assert(lu.oldTempProblem(path.join(tmp, 'SomeOtherFolder123'), ctx), 'no app exe in it');
    assert(lu.oldTempProblem(path.join(tmp, 'short'), ctx), 'not the stub\'s kind of name');
  });
  await test('the app (portable copy): a full update downloads beside the exe, checks the helper and starts it; the next start cleans up', async () => {
    const s = codeSide(key, { portable: true, electron: '46.0.0' });   // another Electron: no code update
    const done = await go(s);
    assert(done.result.ok && done.quit === 1 && done.restart === 0, JSON.stringify(done));
    assert(s.spawned.length === 2, 'expected the probe and the helper');
    const [probe, helper] = s.spawned;
    assert(probe.args[0] === '-e' && probe.cmd === path.join(s.appDir, lu.EXE_NAME) && probe.options.env.ELECTRON_RUN_AS_NODE === '1', 'no helper check');
    assert(helper.cmd === probe.cmd && helper.options.detached && helper.options.env.ELECTRON_RUN_AS_NODE === '1', 'the helper is not this exe as Node, detached');
    assert(helper.options.cwd === path.join(s.userData, 'loader-update'), 'the helper\'s folder is not the work folder (it would hold the stub\'s temp folder)');
    assert(fs.readFileSync(helper.args[0], 'utf8') === lu.PORTABLE_HELPER_SOURCE, 'the helper file differs');
    const job = JSON.parse(fs.readFileSync(helper.args[1], 'utf8'));
    assert(job.target === s.portableFile && job.old.startsWith(s.portableFile + '.old-') && JSON.stringify(job.startArgs) === '["--user-data-dir=X"]' && !job.launcher, JSON.stringify(job));
    assert(path.dirname(job.newFile) === path.dirname(s.portableFile) && /\.download-[0-9a-f]{16}$/.test(job.newFile), job.newFile);
    assert(fs.readFileSync(job.newFile).equals(portableExe('1.4.0')), 'the download is not the signed exe');
    assert(fs.readFileSync(s.portableFile, 'utf8') === 'old portable', 'the exe changed before the app quit');
    const pending = JSON.parse(fs.readFileSync(path.join(s.userData, 'loader-update', 'pending.json'), 'utf8'));
    assert(pending.how === 'portable' && pending.oldTemp === s.appDir, JSON.stringify(pending));
    // What the helper does after the app has quit (tested above), then the new version's start.
    fs.renameSync(s.portableFile, job.old);
    fs.renameSync(job.newFile, s.portableFile);
    const newDir = path.join(s.tmpdir, 'NewStubFolder0123456789');
    s.make({ version: '1.4.0', appDir: newDir, execPath: path.join(newDir, lu.EXE_NAME) }).started([]);
    assert(fs.readdirSync(path.dirname(s.portableFile)).length === 1, 'leftovers: ' + fs.readdirSync(path.dirname(s.portableFile)).join(', '));
    assert(!fs.existsSync(s.appDir), 'the old version\'s temp folder was kept');
    assert(!fs.readdirSync(path.join(s.userData, 'loader-update')).some(n => n.startsWith('portable-') || n === 'pending.json'), 'the helper files were kept');
  });
  await test('the app (portable copy): a small update like any copy, the saved exe untouched', async () => {
    const s = codeSide(key, { portable: true });
    const done = await go(s);
    assert(done.result.ok && done.restart === 1 && done.quit === 0 && s.spawned.length === 0, JSON.stringify(done));
    assert(!s.fetch.calls.includes(s.entry.portable.url), 'the portable exe was downloaded');
    assert(fs.readFileSync(s.portableFile, 'utf8') === 'old portable' && fs.readdirSync(path.dirname(s.portableFile)).length === 1);
  });
  await test('the app (portable copy): a helper that cannot run as Node stops the update before the app quits', async () => {
    const s = codeSide(key, { portable: true, electron: '46.0.0', probeAnswer: 'nope' });
    const done = await go(s);
    assert(!done.result.ok && done.quit === 0 && /cannot run/.test(done.result.error), JSON.stringify(done));
    assert(s.spawned.length === 1, 'the helper was started anyway');
    assert(fs.readdirSync(path.dirname(s.portableFile)).length === 1 && fs.readFileSync(s.portableFile, 'utf8') === 'old portable', 'the folder changed');
    assert(!fs.readdirSync(path.join(s.userData, 'loader-update')).some(n => n === 'pending.json' || n.startsWith('portable-')), 'leftovers in the work folder');
  });
  await test('the app (portable copy): the download page when the folder cannot be written to or the list has no portable exe', async () => {
    for (const [change, gone, why] of [[{}, true, /cannot write/], [{ portable: undefined }, false, /no portable exe/]]) {
      const s = codeSide(key, { portable: true, electron: '46.0.0', entry: change });
      await s.updater.check();
      if (gone) fs.rmSync(path.dirname(s.portableFile), { recursive: true, force: true });   // a folder it cannot write to
      const r = await s.updater.update({ quit: () => { throw new Error('quit'); } });
      assert(!r.ok && s.updater.status().state === 'blocked' && why.test(r.error), JSON.stringify(r));
      assert(!s.fetch.calls.some(u => u.includes('/releases/download/')), 'it downloaded anyway');
    }
  });
  await test('portable: starting again is app.relaunch for other copies, a waiter for the portable exe', async () => {
    const relaunched = [];
    const app = { relaunch: o => relaunched.push(o) };
    assert((await lu.relaunchApp({ app, args: ['--a'] })).how === 'relaunch' && JSON.stringify(relaunched) === '[{"args":["--a"]}]');
    const spawned = [];
    const launcherSpawn = (cmd, args, options) => {
      spawned.push({ cmd, args, options });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => { child.emit('spawn'); child.stdout.emit('data', 'asciiwraps-waiter 5150'); child.emit('exit', 0); });
      return child;
    };
    const portable = 'C:\\Games\\My Games\\Asciiwraps-Modloader-1.3.5-portable.exe';
    const r = await lu.relaunchApp({ app, portable, env: { SystemRoot: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', PORTABLE_EXECUTABLE_FILE: portable, KEEP: 'y' }, ppid: 4321, args: ['--user-data-dir=C:\\Some Folder\\', '--x'], spawn: launcherSpawn });
    assert(r.how === 'portable' && r.pid === 5150 && relaunched.length === 1, JSON.stringify(r));
    const sp = spawned[0];
    assert(/WindowsPowerShell\\v1\.0\\powershell\.exe$/i.test(sp.cmd) && !sp.options.detached && sp.options.windowsHide && sp.args.includes(lu.RESTART_LAUNCHER), JSON.stringify(sp.cmd));
    const e = sp.options.env;
    assert(e.ASCIIWRAPS_RESTART_PID === '4321' && e.ASCIIWRAPS_RESTART_EXE === portable && e.KEEP === 'y' && !e.ELECTRON_RUN_AS_NODE && !e.PORTABLE_EXECUTABLE_FILE, JSON.stringify(e));
    assert(e.ASCIIWRAPS_RESTART_ARGS === '"--user-data-dir=C:\\Some Folder\\\\" "--x"', e.ASCIIWRAPS_RESTART_ARGS);
    assert(!lu.RESTART_LAUNCHER.includes(portable) && !lu.RESTART_WAITER.includes('4321'), 'values in the script text');
    const failing = () => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.kill = () => {}; setImmediate(() => { c.emit('spawn'); c.emit('exit', 1); }); return c; };
    await refused(() => lu.relaunchApp({ app, portable, env: {}, ppid: 1, spawn: failing }), /did not start/);
    await refused(() => lu.relaunchApp({ app, portable: 'relative.exe', ppid: 1, spawn: failing }), /cannot be started again/);
    assert(lu.quoteArg('a b') === '"a b"' && lu.quoteArg('say "hi"') === '"say \\"hi\\""');
  });
  if (process.platform === 'win32') {
    await test('portable: the waiter outlives the app, waits for the old stub to exit, then starts the exe', async () => {
      const dir = fresh('waiter');
      fs.mkdirSync(dir);
      const out = path.join(dir, 'started.txt');
      const stubDone = path.join(dir, 'stub-exited.txt');
      // A stand-in for the old stub: lives ~2 s, notes when it ends.
      const stub = spawn(process.execPath, ['-e', 'setTimeout(() => require("fs").writeFileSync(process.argv[1], String(Date.now())), 2000)', stubDone], { stdio: 'ignore', detached: true });
      stub.unref();
      // A stand-in for the app: asks for the restart and exits at once, as the app does.
      const appScript = `require(${JSON.stringify(path.join(__dirname, '..', 'src', 'loader-update.js'))}).relaunchApp({ app: {}, portable: process.execPath, ppid: ${stub.pid}, args: ['-e', 'require("fs").writeFileSync(process.argv[1], String(Date.now()))', ${JSON.stringify(out)}] }).then(r => { console.log(JSON.stringify(r)); process.exit(0); }, e => { console.log('ERR ' + e.message); process.exit(1); });`;
      const appRun = spawnSync(process.execPath, ['-e', appScript], { encoding: 'utf8', timeout: 30000 });
      assert(appRun.status === 0 && /"how":"portable"/.test(appRun.stdout), 'the restart was not set up: ' + appRun.stdout + appRun.stderr);
      assert(await waitFor(() => fs.existsSync(out) && fs.readFileSync(out, 'utf8'), 20000), 'the exe was not started after the app exited');
      assert(Number(fs.readFileSync(out, 'utf8')) >= Number(fs.readFileSync(stubDone, 'utf8')), 'started before the old stub had exited');
    });
  }
  await test('boot: a portable copy whose update fails starts its saved exe again, not app.relaunch', async () => {
    const s = stored(key);
    const dir = fresh('bootportable');
    writeTree(dir, { 'p.exe': 'x' });
    const spawned = [];
    const run = bootRun(key, s.userData, {
      load: file => { if (file.includes('.asar')) throw new Error('broken'); },
      env: { PORTABLE_EXECUTABLE_FILE: path.join(dir, 'p.exe') },
      spawn: (cmd, args, options) => {
        spawned.push({ cmd, options });
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.kill = () => {};
        setImmediate(() => { child.stdout.emit('data', 'asciiwraps-waiter 1'); child.emit('exit', 0); });
        return child;
      },
    });
    assert(await waitFor(() => run.exits.length, 5000), 'did not exit');
    assert(run.relaunches.length === 0 && spawned.length === 1 && spawned[0].options.env.ASCIIWRAPS_RESTART_EXE === path.join(dir, 'p.exe'), JSON.stringify([run.relaunches, spawned]));
  });
  await test('portable: the asciiwraps: links name the saved exe, and are removed as registered', () => {
    const calls = [];
    const app = {
      isPackaged: true, getAppPath: () => 'unused',
      setAsDefaultProtocolClient: (...a) => { calls.push(['set', ...a]); return true; },
      isDefaultProtocolClient: (...a) => { calls.push(['is', ...a]); return true; },
      removeAsDefaultProtocolClient: (...a) => { calls.push(['remove', ...a]); return true; },
    };
    const load = Module._load;
    const file = require.resolve('../src/share-receive.js');
    const saved = process.env.PORTABLE_EXECUTABLE_FILE;
    const quiet = process.env.ASCIIWRAPS_QUIET;
    const exe = 'D:\\My Games\\Asciiwraps-Modloader-1.3.5-portable.exe';
    try {
      Module._load = function (name, ...rest) { return name === 'electron' ? { app, dialog: {}, clipboard: {} } : load.call(this, name, ...rest); };
      delete require.cache[file];
      const receive = require(file);
      process.env.PORTABLE_EXECUTABLE_FILE = exe;
      delete process.env.ASCIIWRAPS_QUIET;
      receive.registerProtocol({ argv: ['app.exe'] });
      receive.unregisterProtocol();
    } finally {
      Module._load = load;
      delete require.cache[file];
      if (saved === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE; else process.env.PORTABLE_EXECUTABLE_FILE = saved;
      if (quiet !== undefined) process.env.ASCIIWRAPS_QUIET = quiet;
    }
    assert(JSON.stringify(calls) === JSON.stringify(['set', 'is', 'remove'].map(c => [c, 'asciiwraps', exe, []])), JSON.stringify(calls));
  });
}

// ---------------------------------------------------------------- the helper's swap
const FAKE_NEW_OK = `const fs=require('fs'),p=require('path');fs.writeFileSync(p.join(__dirname,'ran-new.txt'),process.argv.slice(2).join(' '));const m=process.argv.find(a=>a.startsWith('--marker='));if(m)fs.writeFileSync(m.slice(9),'up');setTimeout(()=>{},300);`;
const FAKE_NEW_FAILS = `process.exit(3);`;
const FAKE_OLD = `const fs=require('fs'),p=require('path');fs.writeFileSync(p.join(__dirname,'ran-old.txt'),process.argv.slice(2).join(' '));`;

function writeTree(root, files) {
  for (const [rel, data] of Object.entries(files)) {
    const f = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
  }
}
const readTree = (root, rel) => { try { return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'); } catch { return null; } };

// Old app, new staged app, user files; returns the job (not yet run).
function swapSetup({ newExe = FAKE_NEW_OK, userInTheWay = false } = {}) {
  const base = fresh('swap');
  const appDir = path.join(base, 'app', lu.APP_NAME);
  const stageDir = path.join(base, 'userData', 'loader-update', 'stage-x', lu.APP_NAME);
  const work = path.join(base, 'userData', 'loader-update');
  const oldFiles = {
    [lu.EXE_NAME]: FAKE_OLD,
    'resources/app.asar': 'old asar',
    'locales/en-US.pak': 'old pak',
    'old-only/old.dll': 'old only',
  };
  writeTree(appDir, oldFiles);
  writeTree(appDir, { [lu.SHIPPED]: shippedList([...Object.keys(oldFiles), lu.SHIPPED], ['old-only', 'locales', 'resources']) });
  // Files that are not the app's own.
  writeTree(appDir, { 'user-notes.txt': 'mine', 'resources/user-extra.txt': 'mine too', 'mods-local/x.txt': 'mine three' });
  if (userInTheWay) writeTree(appDir, { 'new-only.dll': 'someone else\'s' });
  const newFiles = {
    [lu.EXE_NAME]: newExe,
    'resources/app.asar': 'new asar',
    'locales/en-US.pak': 'new pak',
    'new-only.dll': 'new only',
  };
  writeTree(stageDir, newFiles);
  writeTree(stageDir, { [lu.SHIPPED]: shippedList([...Object.keys(newFiles), lu.SHIPPED], ['locales', 'resources']) });
  fs.mkdirSync(work, { recursive: true });
  const token = crypto.randomBytes(8).toString('hex');
  const markerFile = path.join(work, `started-${token}`);
  const job = {
    format: 1, token, pid: 0, appName: lu.APP_NAME, exeName: lu.EXE_NAME, appDir, stageDir,
    backupDir: path.join(appDir, lu.BACKUP_PREFIX + token), markerFile,
    resultFile: path.join(work, `result-${token}.json`), logFile: path.join(work, `update-${token}.log`),
    version: '1.4.0', from: '1.3.0',
    startArgs: [`--asciiwraps-updated=${token}`, `--marker=${markerFile}`],
    restoreArgs: [`--asciiwraps-update-failed=${token}`],
    waitMs: 10000, startMs: 8000, settleMs: 0,
    launcher: process.execPath,      // tests only: the "exes" are node scripts
  };
  return { appDir, stageDir, work, job };
}
// The old app: a node process that lives for ms, its pid in the job.
function fakeOldApp(ms) {
  const child = spawn(process.execPath, ['-e', `setTimeout(()=>{},${ms})`], { stdio: 'ignore' });
  return child;
}
// Runs the helper as the app does (a separate process with the job file).
async function runHelper(job) {
  const jobFile = path.join(path.dirname(job.resultFile), `job-${job.token}.json`);
  fs.writeFileSync(jobFile, JSON.stringify(job));
  const child = spawn(process.execPath, [HELPER, jobFile], { stdio: 'ignore' });
  const code = await new Promise(r => child.on('exit', r));
  return { code, result: JSON.parse(fs.readFileSync(job.resultFile, 'utf8')), log: fs.readFileSync(job.logFile, 'utf8') };
}
async function waitFor(fn, ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (fn()) return true; await sleep(50); }
  return false;
}
function userFilesUntouched(appDir) {
  assert(readTree(appDir, 'user-notes.txt') === 'mine', 'user-notes.txt changed');
  assert(readTree(appDir, 'resources/user-extra.txt') === 'mine too', 'resources/user-extra.txt changed');
  assert(readTree(appDir, 'mods-local/x.txt') === 'mine three', 'mods-local/x.txt changed');
}

// The updater released as 1.3.4 (commit 8edf66c), or null without git.
function oldUpdater() {
  const git = args => execFileSync('git', args, { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 });
  let files;
  try { files = String(git(['ls-tree', '--name-only', '8edf66c', 'src/'])).split('\n').filter(f => f.endsWith('.js')); }
  catch { return null; }
  const dir = fresh('src134');
  writeTree(dir, Object.fromEntries(files.map(f => [f, git(['show', '8edf66c:' + f])])));
  return require(path.join(dir, 'src', 'loader-update.js'));
}

async function run() {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-loader-update-'));
  const key = keyPair();
  const other = keyPair();
  try {
    // ------------------------------------------------------------ signatures
    // Found in a real update (13 Dec 2026): in a packaged app the helper's
    // source is inside app.asar, which original-fs cannot read.
    await test('the helper\'s source is read with the asar-aware fs, not original-fs', () => {
      const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'loader-update.js'), 'utf8');
      assert(/appFs\.readFileSync\(path\.join\(__dirname, 'loader-update-helper\.js'\)\)/.test(src), 'the helper is not read through the asar-aware fs');
      assert(/const appFs = require\('fs'\)/.test(src), 'appFs is not plain fs');
      assert(!/[^p]fs\.readFileSync\(path\.join\(__dirname/.test(src.replace(/appFs\.readFileSync/g, '')), 'another file of the app is read with original-fs');
    });
    await test('a loader list signed with the loader label verifies; other keys do not', () => {
      const { bytes, sig } = signedList(listValue(1, {}), key);
      assert(lu.verifyIndex(bytes, sig, [key.publicPem]), 'did not verify');
      assert(!lu.verifyIndex(bytes, sig, [other.publicPem]), 'verified with another key');
      assert(lu.parseIndex(bytes, sig, [key.publicPem]).sequence === 1);
    });
    await test('a mod index signature never passes for the loader list, nor the other way round', async () => {
      const value = listValue(1, {});
      for (const kind of ['mods', 'removed']) {
        const { bytes, sig } = signedList(value, key, kind);
        assert(modIndex.verifyIndex(kind, bytes, sig, [key.publicPem]), 'the mod index signature itself should verify');
        assert(!lu.verifyIndex(bytes, sig, [key.publicPem]), `a ${kind}.json signature passed as a loader signature`);
        await refused(() => lu.parseIndex(bytes, sig, [key.publicPem]), /signature does not verify/);
      }
      const { bytes, sig } = signedList(value, key);
      for (const kind of ['mods', 'removed']) assert(!modIndex.verifyIndex(kind, bytes, sig, [key.publicPem]), `a loader signature passed as ${kind}.json's`);
    });
    await test('a tampered list or a missing signature is refused', async () => {
      const { bytes, sig } = signedList(listValue(1, {}), key);
      const changed = Buffer.from(bytes.toString().replace('"sequence": 1', '"sequence": 9'));
      await refused(() => lu.parseIndex(changed, sig, [key.publicPem]), /does not verify/);
      await refused(() => lu.parseIndex(bytes, '', [key.publicPem]), /no signature/);
    });

    // ------------------------------------------------------------ sequence
    await test('a lower sequence is refused, also after a restart; the same one only with the same bytes', async () => {
      const dir = fresh('state');
      const a = signedList(listValue(5, {}), key);
      const s1 = lu.createState(dir);
      assert(s1.accept(a.bytes, a.sig, [key.publicPem]).sequence === 5);
      assert(s1.accept(a.bytes, a.sig, [key.publicPem]).sequence === 5, 'the same copy again should be fine');
      const older = signedList(listValue(4, {}), key);
      await refused(() => s1.accept(older.bytes, older.sig, [key.publicPem]), /lower than 5/);
      const s2 = lu.createState(dir);
      assert(s2.sequence() === 5, 'the sequence was not kept');
      await refused(() => s2.accept(older.bytes, older.sig, [key.publicPem]), /lower than 5/);
      const same = signedList({ ...listValue(5, {}), generated: 'other' }, key);
      await refused(() => s2.accept(same.bytes, same.sig, [key.publicPem]), /same sequence/);
      const newer = signedList(listValue(6, {}), key);
      assert(s2.accept(newer.bytes, newer.sig, [key.publicPem]).sequence === 6);
    });

    // ------------------------------------------------------------ versions and channels
    await test('semver order', () => {
      const c = lu.compareVersions;
      assert(c('1.3.0', '1.3.0') === 0);
      assert(c('1.10.0', '1.9.9') === 1, '1.10.0 > 1.9.9');
      assert(c('1.3.1', '1.3.0') === 1);
      assert(c('2.0.0', '10.0.0') === -1);
      assert(c('1.4.0-beta.1', '1.4.0') === -1, 'a pre-release is lower than its release');
      assert(c('1.4.0-beta.2', '1.4.0-beta.10') === -1, 'numeric pre-release parts');
      assert(c('1.4.0-beta.1', '1.3.9') === 1);
      assert(!lu.parseVersion('1.3') && !lu.parseVersion('v1.3.0') && !lu.parseVersion('01.3.0') && !lu.parseVersion(''), 'loose versions accepted');
    });
    await test('channels: the field, else 1.x is experimental and the rest stable', () => {
      assert(lu.channelOf({ version: '1.3.0' }) === 'experimental');
      assert(lu.channelOf({ version: '2.2.1' }) === 'stable');
      assert(lu.channelOf({ version: '1.9.0', asciiwrapsChannel: 'stable' }) === 'stable');
      assert(lu.channelOf({ version: '2.0.0', asciiwrapsChannel: 'nightly' }) === 'stable', 'an unknown channel name falls back');
      assert(lu.channelOf(require('../package.json')) === 'experimental', 'this build should be experimental');
    });
    await test('only a higher version on the app\'s own channel is offered', () => {
      const z = Buffer.from('x');
      const index = lu.validateIndex(listValue(1, { experimental: entryFor('1.4.0', z), stable: entryFor('2.3.0', z) }));
      assert(lu.pickUpdate(index, { version: '1.3.0', channel: 'experimental' }).version === '1.4.0');
      assert(lu.pickUpdate(index, { version: '1.4.0', channel: 'experimental' }) === null, 'the running version offered');
      assert(lu.pickUpdate(index, { version: '1.5.0', channel: 'experimental' }) === null, 'an older version offered');
      assert(lu.pickUpdate(index, { version: '2.2.1', channel: 'stable' }).version === '2.3.0');
      const onlyStable = lu.validateIndex(listValue(1, { stable: entryFor('2.3.0', z) }));
      assert(lu.pickUpdate(onlyStable, { version: '1.3.0', channel: 'experimental' }) === null, 'experimental offered the stable line');
      const onlyExp = lu.validateIndex(listValue(1, { experimental: entryFor('1.9.0', z) }));
      assert(lu.pickUpdate(onlyExp, { version: '2.2.1', channel: 'stable' }) === null, 'stable offered the experimental line');
      return refused(() => lu.validateIndex(listValue(1, { nightly: entryFor('1.4.0', z) })), /not a channel/);
    });

    // ------------------------------------------------------------ addresses
    await test('the release address must be an https .zip release asset of this repository on github.com', async () => {
      const ok = `${REL}v1.4.0/Asciilands-Desktop-1.4.0-win-x64.zip`;
      assert(lu.releaseUrlProblem(ok) === null, 'a good address refused');
      assert(lu.releaseUrl('1.4.0', 'Asciilands-Desktop-1.4.0-win-x64.zip') === ok);
      const bad = [
        ok.replace('https:', 'http:'),
        ok.replace('github.com', 'evil.example'),
        ok.replace('github.com', 'objects.githubusercontent.com'),
        ok.replace('sickbadassdragon/asciiwraps', 'someone/else'),
        ok.replace('.zip', '.exe'),
        ok.replace('github.com', 'github.com:8443'),
        ok.replace('https://', 'https://user:pw@'),
        ok + '?x=1',
        `https://github.com/sickbadassdragon/asciiwraps/archive/v1.4.0.zip`,
      ];
      for (const u of bad) assert(lu.releaseUrlProblem(u), `allowed: ${u}`);
      for (const u of bad.slice(0, 5)) await refused(() => lu.validateIndex(listValue(1, { experimental: { version: '1.4.0', url: u, sha256: 'a'.repeat(64), size: 10 } })), /"url"/);
    });
    await test('a redirect off GitHub\'s hosts is refused; one to its asset host is followed', async () => {
      const body = Buffer.from('zip bytes');
      const url = `${REL}v1.4.0/a.zip`;
      const evil = mockFetch({ [url]: { status: 302, headers: { location: 'https://evil.example/a.zip' } } });
      const f1 = fresh('dl');
      await refused(() => lu.downloadToFile(url, f1, { fetch: evil, size: body.length, sha256: sha(body) }), /evil\.example.*not one of GitHub/);
      assert(!fs.existsSync(f1), 'a file was left');
      const good = mockFetch({
        [url]: { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/x/a.zip?sig=1' } },
        'https://release-assets.githubusercontent.com/x/a.zip?sig=1': { body },
      });
      const f2 = fresh('dl');
      const seen = [];
      await lu.downloadToFile(url, f2, { fetch: good, size: body.length, sha256: sha(body), onProgress: (r, t) => seen.push([r, t]) });
      assert(fs.readFileSync(f2).equals(body), 'wrong bytes');
      assert(seen.length >= 2 && seen[seen.length - 1][0] === body.length, 'no progress');
      const httpHop = mockFetch({ [url]: { status: 301, headers: { location: 'http://github.com/a.zip' } } });
      await refused(() => lu.downloadToFile(url, fresh('dl'), { fetch: httpHop, size: body.length, sha256: sha(body) }), /not https/);
    });

    // ------------------------------------------------------------ size and sha256
    await test('a download with the wrong size or sha256, or larger than signed, is refused and deleted', async () => {
      const body = Buffer.from('the real zip');
      const url = `${REL}v1.4.0/a.zip`;
      const f = mockFetch({ [url]: { body } });
      const f1 = fresh('dl');
      await refused(() => lu.downloadToFile(url, f1, { fetch: f, size: body.length, sha256: sha(Buffer.from('other')) }), /sha256 does not match/);
      assert(!fs.existsSync(f1), 'the bad file was kept');
      const f2 = fresh('dl');
      await refused(() => lu.downloadToFile(url, f2, { fetch: f, size: body.length + 5, sha256: sha(body) }), /not the \d+ the signed list says/);
      assert(!fs.existsSync(f2));
      const f3 = fresh('dl');
      const noLength = mockFetch({ [url]: async () => ({ body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(body)); c.enqueue(new Uint8Array(body)); c.close(); } }) }) });
      await refused(() => lu.downloadToFile(url, f3, { fetch: noLength, size: body.length, sha256: sha(body) }), /larger than/);
      assert(!fs.existsSync(f3));
      await refused(() => lu.downloadToFile(url, fresh('dl'), { fetch: f, size: lu.LIMITS.zip + 1, sha256: sha(body) }), /no usable size/);
    });

    // ------------------------------------------------------------ the zip
    await test('a good release zip unpacks, with its version and channel checked', async () => {
      const { file } = makeReleaseZip({ version: '1.4.0', files: { 'resources/themes/a/theme.json': Buffer.from('{}') } });
      const { appDir, shipped } = await lu.extractAppZip(file, fresh('stage'));
      assert(fs.readFileSync(path.join(appDir, lu.EXE_NAME), 'utf8') === 'new exe 1.4.0');
      assert(shipped.files.includes('resources/themes/a/theme.json'));
      assert(lu.checkStagedApp(appDir, { version: '1.4.0', channel: 'experimental' }).version === '1.4.0');
      await refused(() => lu.checkStagedApp(appDir, { version: '1.5.0', channel: 'experimental' }), /holds version 1\.4\.0/);
      await refused(() => lu.checkStagedApp(appDir, { version: '1.4.0', channel: 'stable' }), /experimental channel/);
    });
    await test('zip names that climb out, are absolute, use a backslash or a drive are refused', async () => {
      for (const name of [`${lu.APP_NAME}/../evil.txt`, '/evil.txt', `${lu.APP_NAME}\\evil.txt`, 'C:/evil.txt', `${lu.APP_NAME}/a/../../evil.txt`]) {
        const { file } = makeReleaseZip({ extra: [{ name, data: Buffer.from('x') }] });
        const dest = fresh('stage');
        await refused(() => lu.extractAppZip(file, dest), /climbs out|absolute|backslash|drive letter/);
        assert(!fs.existsSync(dest), `something was written for ${name}`);
      }
      assert(!fs.existsSync(path.join(scratch, 'evil.txt')), 'a file escaped');
    });
    await test('entries outside the app folder, unlisted files and missing parts are refused', async () => {
      const outside = makeReleaseZip({ extra: [{ name: 'readme.txt', data: Buffer.from('x') }] });
      await refused(() => lu.extractAppZip(outside.file, fresh('stage')), /outside the "Asciilands Desktop" folder/);
      const unlisted = makeReleaseZip({ extra: [{ name: `${lu.APP_NAME}/extra.dll`, data: Buffer.from('x') }] });
      await refused(() => lu.extractAppZip(unlisted.file, fresh('stage')), /does not list/);
      const missing = makeReleaseZip({ list: [lu.EXE_NAME, lu.ASAR, lu.SHIPPED, 'locales/en-US.pak', 'ghost.dll'] });
      await refused(() => lu.extractAppZip(missing.file, fresh('stage')), /not in the zip/);
      const noList = fresh('nolist') + '.zip';
      zipEntries([{ name: `${lu.APP_NAME}/${lu.EXE_NAME}`, data: Buffer.from('x') }], noList);
      await refused(() => lu.extractAppZip(noList, fresh('stage')), /shipped-files\.json/);
      const traversalList = makeReleaseZip({ list: [lu.EXE_NAME, lu.ASAR, lu.SHIPPED, 'locales/en-US.pak', '../evil.dll'] });
      await refused(() => lu.extractAppZip(traversalList.file, fresh('stage')), /lists "\.\.\/evil\.dll"/);
    });

    // ------------------------------------------------------------ the app's side
    // An installed old app (shipped-files.json beside the exe) and a zip on a mocked GitHub.
    function appSide({ version = '1.3.0', channel = 'experimental', zipVersion = '1.4.0', zipChannel = 'experimental', withList = true, isPackaged = true, listSequence = 1 } = {}) {
      const base = fresh('appside');
      const appDir = path.join(base, lu.APP_NAME);
      const userData = path.join(base, 'userData');
      writeTree(appDir, { [lu.EXE_NAME]: 'old', ...(withList ? { [lu.SHIPPED]: shippedList([lu.EXE_NAME, lu.SHIPPED], []) } : {}) });
      const release = makeReleaseZip({ version: zipVersion, channel: zipChannel });
      const entry = entryFor(zipVersion, release.bytes);
      const list = signedList(listValue(listSequence, { [channel]: entry }), key);
      const indexUrl = 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/loader.json';
      const fetch = mockFetch({
        [indexUrl]: { body: list.bytes }, [indexUrl + '.sig']: { body: list.sig },
        [entry.url]: { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/r/zip' } },
        'https://release-assets.githubusercontent.com/r/zip': { body: release.bytes, headers: { 'content-length': String(release.bytes.length) } },
      });
      const spawned = [];
      const fakeSpawn = (cmd, args, options) => {
        spawned.push({ cmd, args, options });
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.pid = 4242;
        child.unref = () => {};
        child.kill = () => {};
        setImmediate(() => {
          child.emit('spawn');
          if (args[0] === '-e') { child.stdout.emit('data', 'asciiwraps-helper-ok'); child.emit('exit', 0); }
        });
        return child;
      };
      const changes = [];
      const updater = lu.create({
        userData, appDir, execPath: path.join(appDir, lu.EXE_NAME), pid: 999, version, channel, isPackaged,
        keys: [key.publicPem], fetch, indexUrl, spawn: fakeSpawn, extraArgs: ['--user-data-dir=X'], onChange: () => changes.push(1),
      });
      return { updater, appDir, userData, fetch, spawned, changes };
    }
    await test('the app: an update is found, downloaded, checked, unpacked, and the helper started before quitting', async () => {
      const s = appSide();
      await s.updater.check();
      const st = s.updater.status();
      assert(st.state === 'available' && st.latest === '1.4.0' && st.current === '1.3.0', JSON.stringify(st));
      let quit = 0;
      const r = await s.updater.update({ quit: () => { quit++; } });
      assert(r.ok, JSON.stringify(r));
      assert(quit === 1, 'quit was not called once');
      assert(s.updater.status().state === 'quitting');
      assert(s.spawned.length === 2, 'expected the probe and the helper');
      const helper = s.spawned[1];
      assert(helper.options.env.ELECTRON_RUN_AS_NODE === '1' && helper.options.detached, 'the helper is not run as Node, detached');
      assert(path.basename(helper.cmd) === lu.EXE_NAME && helper.cmd.includes('stage-'), 'the helper does not run on the staged exe');
      const job = JSON.parse(fs.readFileSync(helper.args[1], 'utf8'));
      assert(job.pid === 999 && job.appDir === s.appDir && job.version === '1.4.0');
      assert(job.backupDir === path.join(s.appDir, lu.BACKUP_PREFIX + job.token));
      assert(job.startArgs.includes('--user-data-dir=X') && job.startArgs.includes(`--asciiwraps-updated=${job.token}`));
      assert(fs.readFileSync(helper.args[0], 'utf8') === fs.readFileSync(HELPER, 'utf8'), 'the helper file differs');
      assert(fs.existsSync(path.join(job.stageDir, lu.SHIPPED)), 'nothing staged');
      assert(!fs.readdirSync(path.join(s.userData, 'loader-update')).some(n => n.endsWith('.zip')), 'the zip was kept');
    });
    await test('the app: from source nothing is fetched', async () => {
      const s = appSide({ isPackaged: false });
      await s.updater.check();
      assert(s.fetch.calls.length === 0 && s.updater.status().state === 'source');
    });
    await test('the app: the running version, an older one, or another channel\'s is not offered', async () => {
      for (const o of [{ zipVersion: '1.3.0' }, { zipVersion: '1.2.0' }]) {
        const s = appSide(o);
        await s.updater.check();
        assert(s.updater.status().state === 'none', JSON.stringify(o));
      }
      const s = appSide({ channel: 'stable', version: '1.3.0' });   // the list's only entry is for stable; this app reads...
      // ...but an experimental app must not see it:
      const e = lu.create({ userData: fresh('ud'), appDir: s.appDir, execPath: '', pid: 1, version: '1.3.0', channel: 'experimental', isPackaged: true, keys: [key.publicPem], fetch: s.fetch, indexUrl: 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/loader.json' });
      await e.check();
      assert(e.status().state === 'none', 'another channel was offered');
    });
    await test('the app: a zip of the wrong channel is refused before anything is swapped', async () => {
      const s = appSide({ zipChannel: 'stable' });
      await s.updater.check();
      const r = await s.updater.update({ quit: () => { throw new Error('quit'); } });
      assert(!r.ok && /stable channel/.test(r.error), JSON.stringify(r));
      assert(s.updater.status().state === 'error' && s.spawned.length === 0);
      assert(!fs.readdirSync(path.join(s.userData, 'loader-update')).some(n => /^stage-/.test(n)), 'the stage was kept');
    });
    await test('the app: a folder without shipped-files.json cannot update itself (the download page instead)', async () => {
      const s = appSide({ withList: false });
      await s.updater.check();
      const r = await s.updater.update({ quit: () => { throw new Error('quit'); } });
      assert(!r.ok && r.blocked && /shipped-files\.json/.test(r.error), JSON.stringify(r));
      assert(s.updater.status().state === 'blocked');
      assert(/releases\/tag\/v1\.4\.0$/.test(s.updater.downloadPage()));
      assert(s.fetch.calls.length === 2, 'the zip was downloaded anyway');
    });
    await test('the app: an old list is not used once a newer one was accepted', async () => {
      const s = appSide({ listSequence: 3 });
      await s.updater.check();
      const s2 = appSide({ listSequence: 2 });
      // Same userData as the first.
      const again = lu.create({ userData: s.userData, appDir: s2.appDir, execPath: '', pid: 1, version: '1.3.0', channel: 'experimental', isPackaged: true, keys: [key.publicPem], fetch: s2.fetch, indexUrl: 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/loader.json' });
      await again.check();
      assert(again.status().state === 'none' && /lower than 3/.test(again.status().checkError), JSON.stringify(again.status()));
    });
    await test('the app: after an update the new version says it started; after a failed one the reason is shown', async () => {
      const s = appSide();
      const token = 'ab'.repeat(8);
      s.updater.started(['exe', `--asciiwraps-updated=${token}`]);
      assert(fs.existsSync(path.join(s.userData, 'loader-update', `started-${token}`)), 'no marker');
      const s2 = appSide();
      fs.mkdirSync(path.join(s2.userData, 'loader-update'), { recursive: true });
      fs.writeFileSync(path.join(s2.userData, 'loader-update', `result-${token}.json`), JSON.stringify({ ok: false, version: '1.4.0', error: 'it would not start' }));
      fs.mkdirSync(path.join(s2.appDir, lu.BACKUP_PREFIX + 'cd'.repeat(8)));
      s2.updater.started(['exe', `--asciiwraps-update-failed=${token}`, '--asciiwraps-updated=../../evil']);
      const st = s2.updater.status();
      assert(st.state === 'error' && /1\.4\.0 could not be installed/.test(st.error) && /it would not start/.test(st.error), st.error);
      assert(!fs.existsSync(path.join(s2.appDir, lu.BACKUP_PREFIX + 'cd'.repeat(8))), 'an old backup was left');
      assert(!fs.readdirSync(path.join(s2.userData, 'loader-update')).some(n => n.includes('evil')), 'a bad token was used');
    });

    // ------------------------------------------------------------ code updates and the installer
    await test('the list: "code", "installer" and "portable" are checked; extra fields are ignored', () => {
      const good = fullEntry('1.4.0', { themes: sha('') });
      const parse = entry => lu.validateIndex(listValue(1, { experimental: entry })).channels.experimental;
      const e = parse({ ...good, something: 1 });
      assert(e.code.electron === ELECTRON && e.installer.size === good.installer.size && e.portable.size === good.portable.size && e.something === undefined, JSON.stringify(e));
      assert(parse(entryFor('1.4.0', Buffer.from('z'))).code === null, 'an entry without them');
      for (const [bad, pattern] of [
        [{ code: { ...good.code, url: good.url } }, /\.asar release asset/],
        [{ code: { ...good.code, url: good.code.url.replace('v1.4.0', 'v1.3.0') } }, /release v1\.4\.0/],
        [{ code: { ...good.code, url: 'https://example.com/a.asar' } }, /github\.com/],
        [{ code: { ...good.code, sha256: 'AB' } }, /sha256/],
        [{ code: { ...good.code, size: lu.LIMITS.code + 1 } }, /size/],
        [{ code: { ...good.code, electron: '45' } }, /electron/],
        [{ code: { ...good.code, themes: undefined } }, /themes/],
        [{ installer: { ...good.installer, url: good.code.url } }, /\.exe release asset/],
        [{ installer: 'x' }, /object/],
        [{ portable: { ...good.portable, url: good.code.url } }, /\.exe release asset/],
        [{ portable: { ...good.portable, url: good.portable.url.replace('v1.4.0', 'v1.3.0') } }, /release v1\.4\.0/],
        [{ portable: { ...good.portable, sha256: 'AB' } }, /sha256/],
      ]) {
        let message = '';
        try { parse({ ...good, ...bad }); } catch (err) { message = err.message; }
        assert(pattern.test(message), `${JSON.stringify(bad)}: ${message || 'accepted'}`);
      }
    });
    await test('code update: the same Electron and themes download only the app.asar, store it and restart', async () => {
      for (const installed of [false, true]) {
        const s = codeSide(key, { installed, themeFiles: { 'resources/themes/a/theme.json': '{}' } });
        await s.updater.check();
        const st = s.updater.status();
        assert(st.how === 'code' && st.download === s.asar.length, JSON.stringify(st));
        const done = await go(s);
        assert(done.result.ok && done.restart === 1 && done.quit === 0, JSON.stringify(done.result));
        assert(s.spawned.length === 0 && !s.fetch.calls.includes(s.entry.url) && !s.fetch.calls.includes(s.entry.installer.url), 'more than the app.asar was downloaded');
        const d = lu.chooseCode({ dir: s.codeDir, shippedVersion: '1.3.5', channel: 'experimental', electron: ELECTRON, keys: [key.publicPem] });
        assert(d.use && d.version === '1.4.0' && fs.readFileSync(d.file).equals(s.asar), d.reason);
      }
    });
    await test('full update: another Electron, other themes, a disabled version or no "code" take the Setup exe (installed) or the zip', async () => {
      const cases = { electron: { electron: '44.0.0' }, themes: { listedThemes: sha('other') }, noCode: { entry: { code: undefined } }, noBoot: { booted: null } };
      for (const [name, o] of Object.entries(cases)) {
        const s = codeSide(key, { installed: true, ...o });
        const done = await go(s);
        assert(done.result.ok && done.result.how === 'installer' && done.quit === 1 && done.restart === 0, `${name}: ${JSON.stringify(done.result)}`);
        assert(s.spawned.length === 1 && s.spawned[0].args.join(' ') === '/S --updated --force-run' && s.spawned[0].options.detached, `${name}: the installer's arguments`);
        assert(fs.readFileSync(s.spawned[0].cmd, 'utf8') === 'setup 1.4.0', `${name}: not the Setup exe`);
        const zip = codeSide(key, o);
        const z = await go(zip);
        assert(z.result.ok && z.result.how === 'zip' && zip.fetch.calls.includes(zip.entry.url), `${name}: ${JSON.stringify(z.result)}`);
      }
      const disabled = codeSide(key, { installed: true });
      lu.disableCode(disabled.codeDir, '1.4.0', 'test');
      await disabled.updater.check();
      assert(disabled.updater.status().how === 'installer', 'a disabled version was offered as a code update');
      const none = codeSide(key, { installed: true, electron: '44.0.0', entry: { installer: undefined } });
      const n = await go(none);
      assert(!n.result.ok && n.result.blocked, 'an installed copy with no installer listed is sent to the download page');
    });
    await test('a code download that is not this version is refused and nothing is stored', async () => {
      const asar = codeAsar('1.5.0');
      const s = codeSide(key, {});
      const t = codeSide(key, { entry: { code: { ...s.entry.code, sha256: sha(asar), size: asar.length } } });
      const done = await go(t);
      assert(!done.result.ok && done.restart === 0, JSON.stringify(done.result));
      assert(!fs.existsSync(path.join(t.codeDir, 'current.json')) && !fs.readdirSync(t.codeDir).length, 'something was kept');
    });
    await test('the themes fingerprint follows the shipped theme files only', () => {
      const s = codeSide(key, { themeFiles: { 'resources/themes/a/theme.json': '{}' } });
      const before = lu.themesFingerprint(s.appDir);
      writeTree(s.appDir, { 'resources/themes/mine/theme.json': '{}' });
      assert(lu.themesFingerprint(s.appDir) === before, 'the player\'s own file counted');
      writeTree(s.appDir, { 'resources/themes/a/theme.json': '{ }' });
      assert(lu.themesFingerprint(s.appDir) !== before, 'a changed theme did not count');
    });
    await test('stored code runs only when everything still checks out', () => {
      const ok = stored(key);
      assert(ok.choose().use, ok.choose().reason);
      assert(/does not verify/.test(ok.choose({ keys: [other.publicPem] }).reason), 'another key');
      assert(/Electron/.test(ok.choose({ electron: '46.0.0' }).reason), 'another Electron');
      assert(/not newer/.test(ok.choose({ shippedVersion: '1.4.0' }).reason), 'not newer than the shipped one');
      assert(/signed list names no/.test(ok.choose({ channel: 'stable' }).reason), 'another channel');
      assert(/test build/.test(ok.choose({ shippedTest: true }).reason), 'a test build ran release code');
      const b = fs.readFileSync(ok.file);
      b[b.length - 2] ^= 1;
      fs.writeFileSync(ok.file, b);
      assert(/sha256/.test(ok.choose().reason), 'a changed file ran');
      const record = stored(key);
      const file = path.join(record.dir, 'current.json');
      const r = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify({ ...r, size: r.size + 1 }));
      assert(/does not match/.test(record.choose().reason), 'an edited record');
      fs.writeFileSync(file, 'garbage');
      assert(!record.choose().use && !stored(key, { asar: codeAsar('1.4.0', { asciiwrapsUpdateTest: {} }) }).choose().use, 'garbage or test code ran');
    });
    await test('the start guard: two unfinished starts disable the version; a clean quit does not count', () => {
      const s = stored(key);
      for (let i = 0; i < 3; i++) { assert(s.forStart().use); lu.codeStartAbandoned(s.dir, '1.4.0'); }
      for (let i = 0; i < 3; i++) { assert(s.forStart().use); lu.codeStartFinished(s.dir, '1.4.0'); }
      assert(s.forStart().use && s.forStart().use);
      const third = s.forStart();
      assert(!third.use && third.disabled && lu.isDisabled(s.dir, '1.4.0'), third.reason);
      assert(/disabled/.test(s.choose().reason));
      lu.cleanupCode({ dir: s.dir, keep: null, recordStale: true, shippedVersion: '1.3.5' });
      assert(!fs.existsSync(s.file) && !fs.existsSync(path.join(s.dir, 'current.json')) && lu.isDisabled(s.dir, '1.4.0'), 'cleanup');
      lu.cleanupCode({ dir: s.dir, shippedVersion: '1.4.0' });
      assert(!lu.isDisabled(s.dir, '1.4.0'), 'a disabled version the shipped one caught up with is kept');
    });
    await test('boot: the shipped code without an update; a good update runs and is kept once loaded', () => {
      const none = bootRun(key, fresh('boot'));
      assert(none.loaded.length === 1 && none.loaded[0].includes('shipped') && none.state.code === null && none.state.version === '1.3.5');
      const s = stored(key);
      const run = bootRun(key, s.userData);
      assert(run.loaded[0] === path.join(s.file, 'src', 'main.js') && run.state.version === '1.4.0' && run.state.shippedVersion === '1.3.5', run.state.reason);
      run.ready();
      run.state.loaded();
      run.proc.emit('exit');
      assert(lu.readGuard(s.dir).starting === null && !lu.isDisabled(s.dir, '1.4.0'));
      const skipped = bootRun(key, s.userData);
      skipped.state.skip();
      assert(lu.readGuard(s.dir).starting === null, 'a link-only start was counted');
    });
    await test('boot: an update that fails to start is disabled and the shipped code starts again', () => {
      const broken = {
        'it cannot be loaded': s => bootRun(key, s.userData, { load: () => { throw new Error('broken'); } }),
        'an uncaught error': s => { const r = bootRun(key, s.userData); r.proc.emit('uncaughtException', new Error('broken')); return r; },
        'no window': s => { const r = bootRun(key, s.userData, { windows: 0 }); r.ready(); r.expire(); return r; },
      };
      for (const [name, start] of Object.entries(broken)) {
        const s = stored(key);
        const r = start(s);
        assert(lu.isDisabled(s.dir, '1.4.0') && r.relaunches.length === 1 && r.exits[0] === 1, `${name}: not disabled and restarted`);
        const next = bootRun(key, s.userData);
        assert(next.state.code === null && next.loaded[0].includes('shipped') && next.state.stale, `${name}: ${next.state.reason}`);
      }
    });
    await test('after a code update that did not run, the reason is shown', async () => {
      const s = codeSide(key, { booted: { shippedVersion: '1.3.5', code: null, reason: '1.4.0 was disabled by the start guard', stale: true } });
      fs.mkdirSync(path.join(s.userData, 'loader-update'), { recursive: true });
      fs.writeFileSync(path.join(s.userData, 'loader-update', 'pending.json'), JSON.stringify({ from: '1.3.5', to: '1.4.0', how: 'code' }));
      s.updater.started(['exe']);
      const st = s.updater.status();
      assert(st.state === 'error' && /1\.4\.0 did not finish/.test(st.error) && /start guard/.test(st.error), st.error);
      assert(!fs.existsSync(path.join(s.userData, 'loader-update', 'pending.json')));
    });
    await test('Settings > Apps: only this install\'s own entry gets the running version', async () => {
      const dir = 'C:\\Users\\T\\AppData\\Local\\Programs\\Asciiwraps Modloader';
      const k = `${lu.UNINSTALL_KEY}\\abc`.replace('HKCU', 'HKEY_CURRENT_USER');
      const calls = [];
      const run = (folder, name) => async (cmd, args) => {
        calls.push(args.join(' '));
        if (args.includes('/s')) return `${k}\r\n    UninstallString    REG_SZ    "${folder}\\${lu.UNINSTALLER_NAME}" /currentuser\r\n`;
        return `${k}\r\n    DisplayName    REG_SZ    ${name}\r\n    DisplayVersion    REG_SZ    1.3.5\r\n`;
      };
      const sync = (folder, name) => lu.syncDisplayVersion({ installDir: dir, name: DISPLAY_NAME, version: '1.4.0', run: run(folder, name) });
      assert(await sync(dir, DISPLAY_NAME) === 'changed' && calls.pop().includes('DisplayVersion /t REG_SZ /d 1.4.0'));
      assert(await sync(dir, 'Asciilands Desktop') === 'none' && await sync('C:\\Other', DISPLAY_NAME) === 'none');
      assert(!calls.some(c => c.startsWith('add')), 'another entry was written');
    });
    await test('package.json: the entry point, the installer\'s name, no test settings', () => {
      const pkg = require('../package.json');
      assert(pkg.main === 'src/boot.js' && pkg.asciiwrapsUpdateTest === undefined);
      assert(pkg.productName === lu.APP_NAME, 'the internal name must stay (released 1.3.4 checks it)');
      assert(pkg.build.nsis.shortcutName === DISPLAY_NAME && pkg.build.nsis.uninstallDisplayName === DISPLAY_NAME);
      assert(pkg.build.appId === 'io.github.sickbadassdragon.asciiwraps.modloader' && pkg.build.nsis.perMachine === false);
    });
    await test('test builds: only a local server, their own folders and link scheme', () => {
      const good = { server: 'http://127.0.0.1:5000', publicKeyPem: 'k', userData: 'C:\\t\\ud', sharedDir: 'C:\\t\\s', name: 'T', appId: 'a.test', scheme: 'asciiwraps-test' };
      assert(testBuild.read({ asciiwrapsUpdateTest: good }) && testBuild.read({ version: '1' }) === null);
      for (const bad of [{ server: 'http://example.com:80' }, { scheme: 'asciiwraps' }, { userData: 'relative' }, { name: '' }]) {
        let threw = false;
        try { testBuild.read({ asciiwrapsUpdateTest: { ...good, ...bad } }); } catch { threw = true; }
        assert(threw, JSON.stringify(bad));
      }
    });

    await portableTests(key);

    // ------------------------------------------------------------ released 1.3.4
    // Its own updater, from git, against a list and a zip made the new way.
    const old = oldUpdater();
    if (!old) console.log('loader update tests: skipped the 1.3.4 compatibility test (no git history here)');
    else {
      await test('released 1.3.4 reads a new-style list and stages a new zip', async () => {
        const release = makeReleaseZip({ version: '1.4.0' });
        const entry = fullEntry('1.4.0', { zipBytes: release.bytes, themes: sha('') });
        const list = signedList(listValue(9, { experimental: entry }), key);
        const appDir = path.join(fresh('old134'), lu.APP_NAME);
        writeTree(appDir, { [lu.EXE_NAME]: 'old', [lu.SHIPPED]: shippedList([lu.EXE_NAME, lu.SHIPPED], []) });
        const fetch = mockFetch({ [INDEX_URL]: { body: list.bytes }, [INDEX_URL + '.sig']: { body: list.sig }, [entry.url]: { body: release.bytes } });
        const spawned = [];
        const updater = old.create({
          userData: path.join(appDir, '..', 'userData'), appDir, execPath: path.join(appDir, lu.EXE_NAME), pid: 999,
          version: '1.3.4', channel: 'experimental', isPackaged: true, keys: [key.publicPem], fetch, indexUrl: INDEX_URL, spawn: fakeSpawner(spawned),
        });
        await updater.check();
        assert(updater.status().state === 'available' && updater.status().latest === '1.4.0', JSON.stringify(updater.status()));
        let quit = 0;
        const r = await updater.update({ quit: () => { quit++; } });
        assert(r.ok && quit === 1 && spawned.length === 2, JSON.stringify(r));
      });
    }

    // ------------------------------------------------------------ the helper's swap
    await test('swap: the new version goes in and starts; files not in shipped-files.json are untouched', async () => {
      const { appDir, job } = swapSetup();
      const old = fakeOldApp(600);
      job.pid = old.pid;
      const { code, result, log } = await runHelper(job);
      assert(code === 0 && result.ok, `failed: ${JSON.stringify(result)}\n${log}`);
      assert(readTree(appDir, lu.EXE_NAME) === FAKE_NEW_OK, 'the exe was not replaced');
      assert(readTree(appDir, 'resources/app.asar') === 'new asar' && readTree(appDir, 'new-only.dll') === 'new only');
      assert(readTree(appDir, 'old-only/old.dll') === null && !fs.existsSync(path.join(appDir, 'old-only')), 'an old file was left');
      assert(JSON.parse(readTree(appDir, lu.SHIPPED)).files.includes('new-only.dll'), 'the new list is not in place');
      userFilesUntouched(appDir);
      assert(!fs.existsSync(job.backupDir), 'the backup was not deleted');
      assert(await waitFor(() => readTree(appDir, 'ran-new.txt')), 'the new exe did not run');
      assert(readTree(appDir, 'ran-new.txt').includes(`--asciiwraps-updated=${job.token}`));
      assert(/waiting for the app/.test(log) && /the app has closed/.test(log), log);
    });
    await test('swap: a new exe that fails to start is rolled back and the old one started', async () => {
      const { appDir, job } = swapSetup({ newExe: FAKE_NEW_FAILS });
      job.pid = 2 ** 30;     // already gone
      const { code, result, log } = await runHelper(job);
      assert(code === 1 && !result.ok && result.restored, `${JSON.stringify(result)}\n${log}`);
      assert(/exited with code 3/.test(result.error), result.error);
      assert(readTree(appDir, lu.EXE_NAME) === FAKE_OLD, 'the old exe is not back');
      assert(readTree(appDir, 'resources/app.asar') === 'old asar' && readTree(appDir, 'locales/en-US.pak') === 'old pak');
      assert(readTree(appDir, 'old-only/old.dll') === 'old only', 'an old file is missing');
      assert(readTree(appDir, 'new-only.dll') === null, 'a new file was left');
      assert(!JSON.parse(readTree(appDir, lu.SHIPPED)).files.includes('new-only.dll'), 'the new list was left');
      userFilesUntouched(appDir);
      assert(!fs.existsSync(job.backupDir), 'the backup was left after a full restore');
      assert(await waitFor(() => readTree(appDir, 'ran-old.txt')), 'the old exe was not started');
      assert(readTree(appDir, 'ran-old.txt').includes(`--asciiwraps-update-failed=${job.token}`));
    });
    await test('swap: a file of someone else\'s where a new file goes stops it before anything changes', async () => {
      const { appDir, job } = swapSetup({ userInTheWay: true });
      job.pid = 2 ** 30;
      const { result } = await runHelper(job);
      assert(!result.ok && /not one of its files/.test(result.error), JSON.stringify(result));
      assert(readTree(appDir, lu.EXE_NAME) === FAKE_OLD && readTree(appDir, 'old-only/old.dll') === 'old only');
      assert(readTree(appDir, 'new-only.dll') === 'someone else\'s', 'the other file was touched');
      userFilesUntouched(appDir);
      assert(!fs.existsSync(job.backupDir));
      await sleep(200);
      assert(readTree(appDir, 'ran-old.txt') === null && readTree(appDir, 'ran-new.txt') === null, 'something was started');
    });
    await test('swap: an app that does not close changes nothing', async () => {
      const { appDir, job } = swapSetup();
      const old = fakeOldApp(5000);
      job.pid = old.pid;
      job.waitMs = 400;
      const { result } = await runHelper(job);
      old.kill();
      assert(!result.ok && /did not close/.test(result.error), JSON.stringify(result));
      assert(readTree(appDir, lu.EXE_NAME) === FAKE_OLD && readTree(appDir, 'new-only.dll') === null);
      userFilesUntouched(appDir);
    });
    await test('swap: a job that names a backup outside the app folder is refused', async () => {
      const { appDir, job } = swapSetup();
      job.pid = 2 ** 30;
      job.backupDir = path.join(path.dirname(appDir), lu.BACKUP_PREFIX + job.token);
      const { result } = await runHelper(job);
      assert(!result.ok && /job file is not usable/.test(result.error));
      assert(readTree(appDir, lu.EXE_NAME) === FAKE_OLD);
    });
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
  return results;
}

module.exports = { run };

if (require.main === module) {
  run().then(r => { console.log(`loader update tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
}
