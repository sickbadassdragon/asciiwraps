'use strict';
/* Tests for the loader's own updates (src/loader-update.js and
   src/loader-update-helper.js). Plain node, no Electron, no network: fetch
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
   never touched. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const lu = require('../src/loader-update.js');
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
