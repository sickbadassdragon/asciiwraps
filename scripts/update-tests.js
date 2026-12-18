'use strict';
/* Tests for the app's own updates (src/update.js, the parts of
   src/main.js that choose its settings, scripts/build-update-index.js).
   Plain node, no Electron, no network: fetch is mocked, every folder is a
   temporary one, and every key is made fresh for the run (the real signing
   key is never read). Run by scripts/check.js.

   Covered: the list's signature (a good one, another key, another label:
   the modloader line's lists never pass for it), a tampered list; the
   sequence (a lower one refused, also after a restart; the same one only
   with the same bytes); semver order and never offering the running, an
   older or another channel's version; the address rules (in the list, per
   asset, and on every redirect) and that a local test server is allowed
   only with an explicit test origin; size and sha256 mismatches and too
   large downloads refused, the partial file deleted; how a copy was
   installed (source, installer, portable, folder); the portable helper run
   as its own process in a temporary folder (success, the old exe put back
   and started when the new one cannot be put in place, a bad job refused,
   and on Windows an old exe held open the way the portable stub holds it:
   waited for, or left alone with the download deleted); which temp folder
   may be removed; the app's side end to end with a mocked fetch and spawn
   (installer, portable with its helper check, folder, from source, a bad
   list, a bad download); that release builds cannot use the test settings;
   and build-update-index.js (signs, checks, refuses an older version, the
   same version with other bytes, and a key the app does not trust).

   Code updates: the list's "code" entry; what the entry point (boot.js,
   update.codeForStart) runs: a good stored code update, and the shipped
   code for a wrong sha256, a tampered file, a tampered record, another
   key's signature, another label, another Electron, an older or the same
   version (then cleaned up), a disabled version and garbage of every kind
   (never throwing); the start guard (unfinished starts counted, disabled
   at the limit and never offered again, an early clean quit not counted,
   an exception or no window disabling at once); the app's side (a code
   update chosen only for the same Electron, downloaded, checked, stored and
   recorded; the full update otherwise); clean-up after a full update;
   starting the app again (portable: the waiter); and the Apps & features
   entry's DisplayVersion. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { EventEmitter } = require('events');
const up = require('../src/update.js');

const ROOT = path.join(__dirname, '..');
const results = { passed: 0, failed: 0, skipped: [] };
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
  return { publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), signingKey: privateKey };
};
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
// A minimal app.asar (Electron's format: a pickled JSON header, then the files).
function makeAsar(files) {
  const tree = { files: {} };
  const bodies = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    let node = tree;
    const parts = name.split('/');
    for (const p of parts.slice(0, -1)) node = (node.files[p] = node.files[p] || { files: {} });
    node.files[parts[parts.length - 1]] = { size: data.length, offset: String(offset) };
    bodies.push(data);
    offset += data.length;
  }
  const json = Buffer.from(JSON.stringify(tree));
  const pad = (4 - (json.length % 4)) % 4;
  const header = Buffer.alloc(8 + json.length + pad);
  header.writeUInt32LE(4 + json.length + pad, 0);
  header.writeInt32LE(json.length, 4);
  json.copy(header, 8);
  const lead = Buffer.alloc(8);
  lead.writeUInt32LE(4, 0);
  lead.writeUInt32LE(header.length, 4);
  return Buffer.concat([lead, header, ...bodies]);
}
const appAsar = (version, extra = {}) => makeAsar({
  'package.json': JSON.stringify({ name: 'asciilands-desktop', version, main: 'src/boot.js', asciiwrapsChannel: 'stable', ...extra }),
  'src/main.js': `/* ${version} */`,
});
const REL = 'https://github.com/sickbadassdragon/asciiwraps/releases/download/';
const INDEX_URL = up.INDEX_BASE_URL + up.INDEX_FILE;

let scratch;
let counter = 0;
const fresh = name => path.join(scratch, `${name}-${++counter}`);

const assetFor = (kind, version, bytes) => {
  const name = { installer: `Asciilands-Desktop-Setup-${version}.exe`, portable: `Asciilands-Desktop-${version}-portable.exe`, zip: `Asciilands-Desktop-${version}-win-x64.zip` }[kind];
  return { url: `${REL}v${version}/${name}`, sha256: sha(bytes), size: bytes.length };
};
const listValue = (sequence, version, files = {}, extra = {}) => ({
  format: 1, kind: 'stable', sequence, version, ...extra,
  assets: Object.fromEntries(Object.entries(files).map(([kind, bytes]) => [kind, assetFor(kind, version, bytes)])),
});
function signed(value, key, label = null) {
  const bytes = Buffer.from(JSON.stringify(value, null, 2));
  const sig = label === null ? up.signIndex(bytes, key.signingKey)
    : crypto.sign(null, Buffer.concat([Buffer.from(label), bytes]), key.signingKey).toString('base64');
  return { bytes, sig };
}

// A mocked fetch: url -> { status, body, headers } or a function.
function mockFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(url);
    assert(init && init.redirect === 'manual' && init.credentials === 'omit', 'fetch without the rules');
    let r = routes[url];
    if (typeof r === 'function') r = await r(url, init);
    if (!r) return new Response('not found', { status: 404 });
    const headers = new Headers(r.headers || {});
    return new Response(r.status >= 300 && r.status < 400 ? null : r.body, { status: r.status || 200, headers });
  };
  fn.calls = calls;
  return fn;
}
// probeAnswer: what a "-e" probe (the helper check) prints.
function fakeSpawner({ probeAnswer = 'asciilands-helper-ok' } = {}) {
  const spawned = [];
  const fn = (cmd, args, options) => {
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
  fn.spawned = spawned;
  return fn;
}

async function run() {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciilands-update-'));
  const key = keyPair();
  const other = keyPair();
  try {
    // ------------------------------------------------------------ signatures
    await test('a list signed with the stable label verifies; another key does not', () => {
      const { bytes, sig } = signed(listValue(1, '2.3.0'), key);
      assert(up.verifyIndex(bytes, sig, [key.publicPem]), 'did not verify');
      assert(!up.verifyIndex(bytes, sig, [other.publicPem]), 'verified with another key');
      assert(up.parseIndex(bytes, sig, [key.publicPem]).version === '2.3.0');
      return refused(() => up.parseIndex(bytes, sig, [other.publicPem]), /does not verify/);
    });
    await test('a signature over another label (the modloader line\'s lists, no label) never passes', async () => {
      const value = listValue(1, '2.3.0');
      for (const label of ['asciiwraps-loader-v1\n', 'asciiwraps-index-v1\nmods\n', 'asciiwraps-index-v1\nremoved\n', '']) {
        const { bytes, sig } = signed(value, key, label);
        assert(!up.verifyIndex(bytes, sig, [key.publicPem]), `a signature with the label ${JSON.stringify(label)} passed`);
        await refused(() => up.parseIndex(bytes, sig, [key.publicPem]), /signature does not verify/);
      }
      assert(up.MAGIC === 'asciiwraps-stable-v1\n', 'the label changed');
    });
    await test('a tampered list, a missing or malformed signature is refused', async () => {
      const { bytes, sig } = signed(listValue(1, '2.3.0'), key);
      const changed = Buffer.from(bytes.toString().replace('"2.3.0"', '"9.9.9"'));
      await refused(() => up.parseIndex(changed, sig, [key.publicPem]), /does not verify/);
      await refused(() => up.parseIndex(bytes, '', [key.publicPem]), /no signature/);
      await refused(() => up.parseIndex(bytes, 'AAAA', [key.publicPem]), /does not verify/);
      await refused(() => up.parseIndex(Buffer.alloc(up.LIMITS.index + 1, 32), sig, [key.publicPem]), /larger than/);
    });
    await test('the list\'s shape: kind, format, version, assets, notes', async () => {
      const z = Buffer.from('x');
      const ok = listValue(1, '2.3.0', { installer: z, portable: z, zip: z }, { notes: 'Faster towns.' });
      assert(up.validateIndex(ok).notes === 'Faster towns.');
      await refused(() => up.validateIndex({ ...ok, kind: 'loader' }), /"kind"/);
      await refused(() => up.validateIndex({ ...ok, format: 2 }), /"format"/);
      await refused(() => up.validateIndex({ ...ok, version: 'v2.3.0' }), /"version"/);
      await refused(() => up.validateIndex({ ...ok, sequence: 0 }), /"sequence"/);
      await refused(() => up.validateIndex({ ...ok, notes: 'x'.repeat(501) }), /"notes"/);
      await refused(() => up.validateIndex({ ...ok, notes: 'bell\x07' }), /"notes"/);
      await refused(() => up.validateIndex({ ...ok, assets: { ...ok.assets, msi: ok.assets.zip } }), /not an asset/);
      await refused(() => up.validateIndex({ ...ok, assets: { zip: { ...ok.assets.zip, sha256: 'A'.repeat(64) } } }), /"sha256"/);
      await refused(() => up.validateIndex({ ...ok, assets: { zip: { ...ok.assets.zip, size: up.LIMITS.asset + 1 } } }), /"size"/);
    });

    // ------------------------------------------------------------ sequence
    await test('a lower sequence is refused, also after a restart; the same one only with the same bytes', async () => {
      const dir = fresh('state');
      const a = signed(listValue(5, '2.3.0'), key);
      const s1 = up.createState(dir);
      assert(s1.accept(a.bytes, a.sig, [key.publicPem]).sequence === 5);
      assert(s1.accept(a.bytes, a.sig, [key.publicPem]).sequence === 5, 'the same copy again should be fine');
      const older = signed(listValue(4, '2.4.0'), key);
      await refused(() => s1.accept(older.bytes, older.sig, [key.publicPem]), /lower than 5/);
      const s2 = up.createState(dir);
      assert(s2.sequence() === 5, 'the sequence was not kept');
      await refused(() => s2.accept(older.bytes, older.sig, [key.publicPem]), /lower than 5/);
      const same = signed({ ...listValue(5, '2.3.0'), generated: 'other' }, key);
      await refused(() => s2.accept(same.bytes, same.sig, [key.publicPem]), /same sequence/);
      const newer = signed(listValue(6, '2.3.1'), key);
      assert(s2.accept(newer.bytes, newer.sig, [key.publicPem]).sequence === 6);
      const unsignedNewer = signed(listValue(9, '2.9.0'), other);
      await refused(() => s2.accept(unsignedNewer.bytes, unsignedNewer.sig, [key.publicPem]), /does not verify/);
      assert(up.createState(dir).sequence() === 6, 'a list that did not verify moved the sequence');
    });

    // ------------------------------------------------------------ versions
    await test('semver order', () => {
      const c = up.compareVersions;
      assert(c('2.2.1', '2.2.1') === 0);
      assert(c('2.10.0', '2.9.9') === 1, '2.10.0 > 2.9.9');
      assert(c('2.2.2', '2.2.1') === 1);
      assert(c('2.0.0', '10.0.0') === -1);
      assert(c('2.3.0-beta.1', '2.3.0') === -1, 'a pre-release is lower than its release');
      assert(c('2.3.0-beta.2', '2.3.0-beta.10') === -1, 'numeric pre-release parts');
      assert(c('2.3.0-beta.1', '2.2.9') === 1);
      assert(!up.parseVersion('2.3') && !up.parseVersion('v2.3.0') && !up.parseVersion('02.3.0') && !up.parseVersion(''), 'loose versions accepted');
    });
    await test('only a strictly higher version, only to a stable build', () => {
      const index = up.validateIndex(listValue(1, '2.3.0'));
      assert(up.pickUpdate(index, { version: '2.2.1', channel: 'stable' }).version === '2.3.0');
      assert(up.pickUpdate(index, { version: '2.3.0', channel: 'stable' }) === null, 'the running version offered');
      assert(up.pickUpdate(index, { version: '2.4.0', channel: 'stable' }) === null, 'an older version offered');
      assert(up.pickUpdate(index, { version: '2.3.0-beta.1', channel: 'stable' }).version === '2.3.0');
      assert(up.pickUpdate(index, { version: '1.3.0', channel: 'experimental' }) === null, 'the modloader line offered the stable line');
      assert(up.channelOf({ version: '2.2.1' }) === 'stable' && up.channelOf({ version: '1.3.0' }) === 'experimental');
      assert(up.channelOf(require('../package.json')) === 'stable' && require('../package.json').asciiwrapsChannel === 'stable', 'this build should be stable');
    });

    // ------------------------------------------------------------ addresses
    await test('asset addresses: https, github.com, this repository, the release\'s tag, the asset\'s type', async () => {
      const ok = `${REL}v2.3.0/Asciilands-Desktop-Setup-2.3.0.exe`;
      assert(up.releaseUrlProblem(ok, { version: '2.3.0', asset: 'installer' }) === null, 'a good address refused');
      assert(up.releaseUrl('2.3.0', 'Asciilands-Desktop-Setup-2.3.0.exe') === ok);
      const bad = [
        ok.replace('https:', 'http:'),
        ok.replace('github.com', 'evil.example'),
        ok.replace('github.com', 'objects.githubusercontent.com'),
        ok.replace('sickbadassdragon/asciiwraps', 'someone/else'),
        ok.replace('.exe', '.zip'),
        ok.replace('/v2.3.0/', '/v2.2.0/'),
        ok.replace('github.com', 'github.com:8443'),
        ok.replace('https://', 'https://user:pw@'),
        ok + '?x=1',
        'https://github.com/sickbadassdragon/asciiwraps/archive/v2.3.0.exe',
        'http://127.0.0.1:8080/sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-Setup-2.3.0.exe',
      ];
      for (const u of bad) assert(up.releaseUrlProblem(u, { version: '2.3.0', asset: 'installer' }), `allowed: ${u}`);
      assert(up.releaseUrlProblem(`${REL}v2.3.0/a.exe`, { version: '2.3.0', asset: 'zip' }), 'an .exe allowed as the zip');
      for (const u of bad) await refused(() => up.validateIndex({ format: 1, kind: 'stable', sequence: 1, version: '2.3.0', assets: { installer: { url: u, sha256: 'a'.repeat(64), size: 10 } } }), /"url"/);
    });
    await test('a local test server is allowed only with an explicit test origin on 127.0.0.1 over http', () => {
      const local = 'http://127.0.0.1:8080/sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-Setup-2.3.0.exe';
      assert(up.urlProblem(local), 'allowed without a test origin');
      assert(up.urlProblem(local, { testOrigin: 'http://127.0.0.1:9090' }), 'allowed with another port');
      assert(up.releaseUrlProblem(local, { version: '2.3.0', asset: 'installer', testOrigin: 'http://127.0.0.1:8080' }) === null, 'refused with its test origin');
      for (const o of ['http://localhost:8080', 'https://127.0.0.1:8080', 'http://10.0.0.1:8080', 'http://127.0.0.1:8080/x', 'http://evil.example']) assert(!up.isTestOrigin(o), `${o} counted as a test origin`);
      assert(up.urlProblem('http://localhost:8080/x', { testOrigin: 'http://localhost:8080' }), 'localhost allowed');
    });
    await test('a redirect off GitHub\'s hosts is refused; one to its asset host is followed', async () => {
      const body = Buffer.from('setup bytes');
      const url = `${REL}v2.3.0/a.exe`;
      const evil = mockFetch({ [url]: { status: 302, headers: { location: 'https://evil.example/a.exe' } } });
      const f1 = fresh('dl');
      await refused(() => up.downloadToFile(url, f1, { fetch: evil, size: body.length, sha256: sha(body) }), /evil\.example.*not one of GitHub/);
      assert(!fs.existsSync(f1), 'a file was left');
      const good = mockFetch({
        [url]: { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/x/a.exe?sig=1' } },
        'https://release-assets.githubusercontent.com/x/a.exe?sig=1': { body },
      });
      const f2 = fresh('dl');
      const seen = [];
      await up.downloadToFile(url, f2, { fetch: good, size: body.length, sha256: sha(body), onProgress: (r, t) => seen.push([r, t]) });
      assert(fs.readFileSync(f2).equals(body), 'wrong bytes');
      assert(seen.length >= 2 && seen[seen.length - 1][0] === body.length, 'no progress');
      const httpHop = mockFetch({ [url]: { status: 301, headers: { location: 'http://github.com/a.exe' } } });
      await refused(() => up.downloadToFile(url, fresh('dl'), { fetch: httpHop, size: body.length, sha256: sha(body) }), /not https/);
      const loop = mockFetch({ [url]: { status: 302, headers: { location: url } } });
      await refused(() => up.downloadToFile(url, fresh('dl'), { fetch: loop, size: body.length, sha256: sha(body) }), /Too many redirects/);
    });

    // ------------------------------------------------------------ size and sha256
    await test('a download with the wrong size or sha256, or larger than signed, is refused and deleted', async () => {
      const body = Buffer.from('the real setup');
      const url = `${REL}v2.3.0/a.exe`;
      const f = mockFetch({ [url]: { body } });
      const f1 = fresh('dl');
      await refused(() => up.downloadToFile(url, f1, { fetch: f, size: body.length, sha256: sha(Buffer.from('other')) }), /sha256 does not match/);
      assert(!fs.existsSync(f1), 'the bad file was kept');
      const f2 = fresh('dl');
      await refused(() => up.downloadToFile(url, f2, { fetch: f, size: body.length + 5, sha256: sha(body) }), /not the \d+ the signed list says/);
      assert(!fs.existsSync(f2));
      const f3 = fresh('dl');
      const noLength = mockFetch({ [url]: async () => ({ body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(body)); c.enqueue(new Uint8Array(body)); c.close(); } }) }) });
      await refused(() => up.downloadToFile(url, f3, { fetch: noLength, size: body.length, sha256: sha(body) }), /larger than/);
      assert(!fs.existsSync(f3));
      await refused(() => up.downloadToFile(url, fresh('dl'), { fetch: f, size: up.LIMITS.asset + 1, sha256: sha(body) }), /no usable size/);
      const existing = fresh('dl');
      fs.writeFileSync(existing, 'someone else\'s');
      await refused(() => up.downloadToFile(url, existing, { fetch: f, size: body.length, sha256: sha(body) }), /did not work/);
      assert(fs.readFileSync(existing, 'utf8') === 'someone else\'s', 'an existing file was overwritten or deleted');
    });

    // ------------------------------------------------------------ how a copy was installed
    await test('install kind: source, installer, portable, folder', () => {
      const dir = fresh('kind');
      fs.mkdirSync(dir);
      const exe = path.join(dir, up.EXE_NAME);
      fs.writeFileSync(exe, 'x');
      assert(up.installKind({ isPackaged: false, execPath: exe, env: {} }).kind === 'source');
      assert(up.installKind({ isPackaged: true, execPath: exe, env: {} }).kind === 'folder', 'a folder without the uninstaller is not "folder"');
      fs.writeFileSync(path.join(dir, up.UNINSTALLER_NAME), 'x');
      const inst = up.installKind({ isPackaged: true, execPath: exe, env: {} });
      assert(inst.kind === 'installer' && inst.dir === dir, JSON.stringify(inst));
      const saved = path.join(fresh('portable'), 'Asciilands-Desktop-2.2.1-portable.exe');
      fs.mkdirSync(path.dirname(saved));
      fs.writeFileSync(saved, 'x');
      const p = up.installKind({ isPackaged: true, execPath: path.join(os.tmpdir(), 'x', up.EXE_NAME), env: { PORTABLE_EXECUTABLE_FILE: saved } });
      assert(p.kind === 'portable' && p.file === saved, JSON.stringify(p));
      assert(up.installKind({ isPackaged: true, execPath: exe, env: { PORTABLE_EXECUTABLE_FILE: saved + '.missing.exe' } }).kind === 'folder', 'a portable file that is not there');
      assert(up.installKind({ isPackaged: true, execPath: exe, env: { PORTABLE_EXECUTABLE_FILE: 'relative.exe' } }).kind === 'folder', 'a relative portable file');
    });

    // ------------------------------------------------------------ the portable swap (the helper)
    // The "exes" are node scripts (started with job.launcher = node, tests only):
    // each writes what it was started with into ran-<name>.json beside it.
    const FAKE_EXE = label => `require('fs').writeFileSync(require('path').join(__dirname, 'ran-${label}.json'), JSON.stringify({ args: process.argv.slice(2), runAsNode: process.env.ELECTRON_RUN_AS_NODE || null, portable: process.env.PORTABLE_EXECUTABLE_FILE || null }));`;
    function portableSetup({ newMissing = false } = {}) {
      const dir = fresh('swap');
      fs.mkdirSync(dir);
      const target = path.join(dir, 'Asciilands Desktop.exe');
      const token = crypto.randomBytes(8).toString('hex');
      const newFile = `${target}.download-${token}`;
      fs.writeFileSync(target, FAKE_EXE('old'));
      if (!newMissing) fs.writeFileSync(newFile, FAKE_EXE('new'));
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
      const work = fresh('work');
      fs.mkdirSync(work);
      const helperFile = path.join(work, 'portable-helper.js');
      fs.writeFileSync(helperFile, up.PORTABLE_HELPER_SOURCE);
      const job = { target, newFile, old: `${target}.old-${token}`, startArgs: ['--user-data-dir=X'], waitMs: 5000, logFile: path.join(work, 'update.log'), launcher: process.execPath };
      return { dir, target, token, newFile, work, helperFile, job };
    }
    // Runs the helper the way the app does: a separate process, ELECTRON_RUN_AS_NODE and the stub's variables set.
    async function runPortableHelper(s, job = s.job) {
      const jobFile = path.join(s.work, 'portable-job.json');
      fs.writeFileSync(jobFile, JSON.stringify(job));
      const child = spawn(process.execPath, [s.helperFile, jobFile], { stdio: 'ignore', cwd: s.work, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORTABLE_EXECUTABLE_FILE: s.target } });
      await new Promise(r => child.on('exit', r));
      return { log: fs.existsSync(job.logFile) ? fs.readFileSync(job.logFile, 'utf8') : '', jobLeft: fs.existsSync(jobFile) };
    }
    const ran = (dir, label) => { const f = path.join(dir, `ran-${label}.json`); return waitFor(() => fs.existsSync(f), 5000).then(ok => (ok ? JSON.parse(fs.readFileSync(f, 'utf8')) : null)); };
    async function waitFor(fn, ms) { const until = Date.now() + ms; while (Date.now() < until) { if (fn()) return true; await sleep(50); } return false; }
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
    await test('portable helper: the old exe aside, the new one in place and started without ELECTRON_RUN_AS_NODE', async () => {
      const s = portableSetup();
      const { log, jobLeft } = await runPortableHelper(s);
      assert(fs.readFileSync(s.target, 'utf8') === FAKE_EXE('new'), 'the exe is not the new one\n' + log);
      assert(fs.readFileSync(s.job.old, 'utf8') === FAKE_EXE('old'), 'the old exe is not kept aside');
      assert(!fs.existsSync(s.newFile), 'the download is still there');
      assert(fs.readFileSync(path.join(s.dir, 'notes.txt'), 'utf8') === 'mine');
      const r = await ran(s.dir, 'new');
      assert(r && JSON.stringify(r.args) === '["--user-data-dir=X"]' && r.runAsNode === null && r.portable === null, 'the new exe was not started as it should be: ' + JSON.stringify(r));
      assert(!fs.existsSync(path.join(s.dir, 'ran-old.json')), 'the old exe was started');
      assert(/is the new version now/.test(log) && !jobLeft, log);
    });
    await test('portable helper: when the new exe cannot be put in place, the old one is put back and started', async () => {
      const s = portableSetup({ newMissing: true });
      const { log } = await runPortableHelper(s);
      assert(fs.readFileSync(s.target, 'utf8') === FAKE_EXE('old'), 'the old exe was not put back\n' + log);
      assert(!fs.existsSync(s.job.old), 'an .old file was left');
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
      // Found in the end-to-end test: the portable exe's stub keeps its own file open until it exits.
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
    } else results.skipped.push('the held-file portable tests (Windows only)');
    await test('portable cleanup removes only this exe\'s .old-<token> and .download-<token> files', () => {
      const s = portableSetup();
      const keep = ['notes.txt', 'Asciilands Desktop.exe', 'Asciilands Desktop.exe.old', 'Other.exe.old-0123456789abcdef', 'Asciilands Desktop.exe.old-xyz'];
      for (const n of keep) fs.writeFileSync(path.join(s.dir, n), 'k');
      fs.writeFileSync(`${s.target}.old-0123456789abcdef`, 'x');
      up.cleanupPortable(s.target);
      const left = fs.readdirSync(s.dir);
      for (const n of keep) assert(left.includes(n), `${n} was removed`);
      assert(!left.includes('Asciilands Desktop.exe.old-0123456789abcdef'), 'the old exe was kept');
      assert(!left.some(n => n.includes('.download-')), 'the download was kept');
    });
    await test('the old portable temp folder is removed only when it is exactly that', () => {
      const tmp = fresh('tmp');
      const ok = path.join(tmp, '2qGfPZ0m3bQyT5Xz7Lk9VwJ1abc');
      fs.mkdirSync(ok, { recursive: true });
      fs.writeFileSync(path.join(ok, up.EXE_NAME), 'x');
      const ctx = { tmpdir: tmp, execPath: path.join(tmp, 'other', up.EXE_NAME) };
      assert(up.oldTempProblem(ok, ctx) === null, up.oldTempProblem(ok, ctx));
      assert(up.oldTempProblem(path.join(ok, 'sub'), ctx), 'a folder deeper down');
      assert(up.oldTempProblem(path.join(tmp, 'has space'), ctx), 'another name');
      assert(up.oldTempProblem(ok, { ...ctx, execPath: path.join(ok, up.EXE_NAME) }), 'its own folder');
      const empty = path.join(tmp, 'abcdefghijklmnop');
      fs.mkdirSync(empty);
      assert(up.oldTempProblem(empty, ctx), 'a folder without the exe');
      assert(up.oldTempProblem('relative', ctx) && up.oldTempProblem(path.dirname(tmp), ctx), 'not in the temp folder');
    });

    // ------------------------------------------------------------ the app's side
    // A copy of the given kind, a list on a mocked GitHub. Returns the updater and its world.
    function appSide({ kind = 'installer', version = '2.2.1', listVersion = '2.3.0', isPackaged = true, listKey = key, sequence = 1, corrupt = '', probeAnswer } = {}) {
      const base = fresh('app');
      const userData = path.join(base, 'userData');
      const tmpdir = path.join(base, 'Temp');
      // The portable exe's stub unpacks the app into a folder in %TEMP%.
      const installDir = kind === 'portable' ? path.join(tmpdir, '2qGfPZ0m3bQyT5Xz7Lk9VwJ1abc') : path.join(base, 'Programs', up.APP_NAME);
      fs.mkdirSync(installDir, { recursive: true });
      const execPath = path.join(installDir, up.EXE_NAME);
      fs.writeFileSync(execPath, 'old app');
      if (kind === 'installer') fs.writeFileSync(path.join(installDir, up.UNINSTALLER_NAME), 'uninstaller');
      const env = {};
      let portableFile = null;
      if (kind === 'portable') {
        portableFile = path.join(base, 'Games', 'Asciilands-Desktop-2.2.1-portable.exe');
        fs.mkdirSync(path.dirname(portableFile), { recursive: true });
        fs.writeFileSync(portableFile, 'old portable');
        env.PORTABLE_EXECUTABLE_FILE = portableFile;
      }
      const files = { installer: Buffer.from('new setup ' + listVersion), portable: Buffer.from('new portable ' + listVersion), zip: Buffer.from('new zip') };
      const value = listValue(sequence, listVersion, files, { notes: 'Faster towns.' });
      const list = signed(value, listKey);
      const routes = { [INDEX_URL]: { body: list.bytes }, [INDEX_URL + '.sig']: { body: list.sig } };
      for (const k of up.ASSETS) {
        const hop = `https://release-assets.githubusercontent.com/r/${k}`;
        routes[value.assets[k].url] = { status: 302, headers: { location: hop } };
        routes[hop] = { body: corrupt === k ? Buffer.from(files[k].toString().toUpperCase()) : files[k] };   // same size, other bytes
      }
      const fetch = mockFetch(routes);
      const spawner = fakeSpawner({ probeAnswer });
      const logs = [];
      const make = (v = version, more = {}) => up.create({ userData, execPath, env, version: v, channel: 'stable', isPackaged, keys: [key.publicPem], fetch, spawn: spawner, log: t => logs.push(t), extraArgs: ['--user-data-dir=X'], tmpdir, ...more });
      return { updater: make(), make, userData, installDir, execPath, portableFile, fetch, spawner, logs, files, value, tmpdir };
    }
    await test('the app (installer copy): found, downloaded, checked, the installer run silently, the result seen at the next start', async () => {
      const s = appSide();
      const offer = await s.updater.check();
      assert(offer && offer.version === '2.3.0' && offer.notes === 'Faster towns.', JSON.stringify(offer));
      assert(s.updater.plan().how === 'installer');
      assert(!s.fetch.calls.some(u => u.includes('/releases/')), 'something was downloaded before Update');
      const progress = [];
      const r = await s.updater.update({ onProgress: (a, b) => progress.push([a, b]) });
      assert(r.ok && r.how === 'installer', JSON.stringify(r));
      assert(fs.readFileSync(r.file).equals(s.files.installer), 'the installer is not the signed one');
      assert(progress.length >= 2, 'no progress');
      assert(s.spawner.spawned.length === 0, 'the installer ran before run()');
      await r.run();
      const sp = s.spawner.spawned[0];
      assert(sp.cmd === r.file && JSON.stringify(sp.args) === JSON.stringify(['/S', '--updated', '--force-run']) && sp.options.detached, JSON.stringify(sp));
      const pending = JSON.parse(fs.readFileSync(path.join(s.userData, 'update', 'pending.json'), 'utf8'));
      assert(pending.from === '2.2.1' && pending.to === '2.3.0' && pending.how === 'installer');
      // The next start, as the new version: it arrived; the download is removed.
      const after = s.make('2.3.0').started();
      assert(after && after.ok && after.to === '2.3.0', JSON.stringify(after));
      assert(!fs.existsSync(r.file), 'the installer download was kept');
      assert(!fs.existsSync(path.join(s.userData, 'update', 'pending.json')));
      assert(fs.readFileSync(path.join(s.installDir, up.EXE_NAME), 'utf8') === 'old app', 'the app\'s own files were touched by the app');
    });
    await test('the app: an installer update that did not arrive is reported once at the next start', async () => {
      const s = appSide();
      await s.updater.check();
      const r = await s.updater.update();
      await r.run();
      const again = s.make('2.2.1');
      const res = again.started();
      assert(res && !res.ok && res.to === '2.3.0', JSON.stringify(res));
      assert(again.started() === null, 'reported twice');
    });
    await test('the app (portable copy): downloaded beside the exe, the helper checked and started; the next start cleans up', async () => {
      const s = appSide({ kind: 'portable' });
      await s.updater.check();
      assert(s.updater.plan().how === 'portable');
      const r = await s.updater.update();
      assert(r.ok && r.how === 'portable' && typeof r.run === 'function', JSON.stringify(r));
      assert(path.dirname(r.file) === path.dirname(s.portableFile) && /\.download-[0-9a-f]{16}$/.test(r.file), r.file);
      assert(fs.readFileSync(r.file).equals(s.files.portable), 'the download is not the signed exe');
      assert(fs.readFileSync(s.portableFile, 'utf8') === 'old portable', 'the exe changed before the app quit');
      assert(s.spawner.spawned.length === 0, 'something ran before run()');
      await r.run();
      const [probe, helper] = s.spawner.spawned;
      assert(probe && probe.args[0] === '-e' && probe.cmd === s.execPath && probe.options.env.ELECTRON_RUN_AS_NODE === '1', 'no helper check');
      assert(helper && helper.cmd === s.execPath && helper.options.detached && helper.options.env.ELECTRON_RUN_AS_NODE === '1', 'the helper is not this exe as Node, detached');
      assert(helper.options.cwd === path.join(s.userData, 'update'), 'the helper\'s folder is not the work folder (it would hold the stub\'s temp folder)');
      assert(fs.readFileSync(helper.args[0], 'utf8') === up.PORTABLE_HELPER_SOURCE, 'the helper file differs');
      const job = JSON.parse(fs.readFileSync(helper.args[1], 'utf8'));
      assert(job.target === s.portableFile && job.newFile === r.file && job.old.startsWith(s.portableFile + '.old-') && JSON.stringify(job.startArgs) === '["--user-data-dir=X"]' && !job.launcher, JSON.stringify(job));
      const pending = JSON.parse(fs.readFileSync(path.join(s.userData, 'update', 'pending.json'), 'utf8'));
      assert(pending.how === 'portable' && pending.oldTemp === s.installDir, JSON.stringify(pending));
      // What the helper does after the app has quit (tested above), then the new version's start.
      fs.renameSync(s.portableFile, job.old);
      fs.renameSync(job.newFile, s.portableFile);
      const res = s.make('2.3.0', { execPath: path.join(s.tmpdir, 'NewStubFolder0123456789', up.EXE_NAME) }).started();
      assert(res && res.ok, JSON.stringify(res));
      assert(fs.readdirSync(path.dirname(s.portableFile)).length === 1, 'leftovers: ' + fs.readdirSync(path.dirname(s.portableFile)).join(', '));
      assert(!fs.existsSync(s.installDir), 'the old version\'s temp folder was kept');
      assert(!fs.readdirSync(path.join(s.userData, 'update')).some(n => n.startsWith('portable-')), 'the helper files were kept');
    });
    await test('the app (portable copy): a helper that cannot run as Node stops the update before the app quits', async () => {
      const s = appSide({ kind: 'portable', probeAnswer: 'nope' });
      await s.updater.check();
      const r = await s.updater.update();
      await refused(() => r.run(), /cannot run/);
      assert(s.spawner.spawned.length === 1, 'the helper was started anyway');
      assert(fs.readdirSync(path.dirname(s.portableFile)).length === 1 && fs.readFileSync(s.portableFile, 'utf8') === 'old portable', 'the folder changed');
      assert(!fs.readdirSync(path.join(s.userData, 'update')).some(n => n === 'pending.json' || n.startsWith('portable-')), 'leftovers in the work folder');
    });
    await test('the app (portable copy): a folder it cannot write to gets the release page', async () => {
      const s = appSide({ kind: 'portable' });
      await s.updater.check();
      fs.rmSync(path.dirname(s.portableFile), { recursive: true, force: true });   // a folder it cannot write to
      const r = await s.updater.update();
      assert(!r.ok && r.how === 'page' && /releases\/tag\/v2\.3\.0$/.test(r.page) && /cannot write/.test(r.why), JSON.stringify(r));
      assert(!s.fetch.calls.some(u => u.includes('/releases/download/')), 'it downloaded anyway');
    });
    await test('the app (unzipped copy): Update gives the release page, nothing is downloaded', async () => {
      const s = appSide({ kind: 'folder' });
      await s.updater.check();
      const r = await s.updater.update();
      assert(!r.ok && r.how === 'page' && r.page === 'https://github.com/sickbadassdragon/asciiwraps/releases/tag/v2.3.0', JSON.stringify(r));
      assert(s.fetch.calls.length === 2 && s.spawner.spawned.length === 0, 'something was downloaded or run');
    });
    await test('the app: a download with the wrong bytes is refused, deleted, and nothing runs', async () => {
      for (const kind of ['installer', 'portable']) {
        const s = appSide({ kind, corrupt: kind });
        await s.updater.check();
        const r = await s.updater.update();
        assert(!r.ok && /sha256 does not match/.test(r.error), JSON.stringify(r));
        assert(s.spawner.spawned.length === 0, 'something ran');
        if (kind === 'portable') assert(fs.readdirSync(path.dirname(s.portableFile)).length === 1 && fs.readFileSync(s.portableFile, 'utf8') === 'old portable', 'the portable exe changed');
        else assert(!fs.readdirSync(path.join(s.userData, 'update')).some(n => n.endsWith('.exe')), 'the bad installer was kept');
      }
    });
    await test('the app: from source nothing is fetched; a list signed by another key, an older or the same version offer nothing', async () => {
      const src = appSide({ isPackaged: false });
      assert(await src.updater.check() === null && src.fetch.calls.length === 0, 'fetched from source');
      const bad = appSide({ listKey: other });
      assert(await bad.updater.check() === null && bad.logs.some(l => /does not verify/.test(l)), 'a list by another key was used');
      assert((await bad.updater.update()).ok === false);
      for (const listVersion of ['2.2.1', '2.2.0']) {
        const s = appSide({ listVersion });
        assert(await s.updater.check() === null, `${listVersion} offered to 2.2.1`);
      }
      const offline = appSide();
      const s = up.create({ userData: offline.userData, execPath: path.join(offline.installDir, up.EXE_NAME), env: {}, version: '2.2.1', channel: 'stable', isPackaged: true, keys: [key.publicPem], fetch: async () => { throw new Error('offline'); }, log: () => {} });
      assert(await s.check() === null, 'offline threw or offered');
    });

    // ------------------------------------------------------------ code updates: the list
    const CODE_URL = v => `${REL}v${v}/Asciilands-Desktop-${v}-app.asar`;
    const codeEntry = (v, bytes, electron = '45.5.0') => ({ url: CODE_URL(v), sha256: sha(bytes), size: bytes.length, electron });
    await test('code updates: the list\'s "code" entry (release .asar asset, sha256, size, exact Electron)', async () => {
      const asar = appAsar('2.2.2');
      const ok = { ...listValue(1, '2.2.2', { installer: Buffer.from('i') }), code: codeEntry('2.2.2', asar) };
      const v = up.validateIndex(ok);
      assert(v.code && v.code.electron === '45.5.0' && v.code.size === asar.length, JSON.stringify(v.code));
      assert(up.validateIndex(listValue(1, '2.2.2')).code === null, 'a list without code should still be fine');
      const bad = [
        { ...ok.code, url: ok.code.url.replace('.asar', '.exe') },
        { ...ok.code, url: ok.code.url.replace('https:', 'http:') },
        { ...ok.code, url: ok.code.url.replace('/v2.2.2/', '/v2.2.1/') },
        { ...ok.code, electron: 'latest' },
        { ...ok.code, electron: undefined },
        { ...ok.code, size: up.LIMITS.code + 1 },
        { ...ok.code, sha256: 'x' },
        'code',
      ];
      for (const c of bad) await refused(() => up.validateIndex({ ...ok, code: c }), /"code"/);
    });

    // A stored code update as the updater leaves it: { userData, dir, file, record, asar, list }.
    function storedCode({ version = '2.2.2', electron = '45.5.0', listKey = key, label = null, asar = appAsar(version), sequence = 3 } = {}) {
      const userData = fresh('profile');
      const dir = up.codeDirOf(userData);
      fs.mkdirSync(dir, { recursive: true });
      const value = { ...listValue(sequence, version, { installer: Buffer.from('i'), portable: Buffer.from('p'), zip: Buffer.from('z') }), code: codeEntry(version, asar, electron) };
      const list = signed(value, listKey, label);
      const token = crypto.randomBytes(8).toString('hex');
      const part = path.join(dir, up.codeFileName(version, token) + '.download');
      fs.writeFileSync(part, asar);
      const file = up.storeCode({ dir, downloaded: part, token, version, code: value.code, listBytes: list.bytes, sig: list.sig });
      return { userData, dir, file, asar, list, value, record: path.join(dir, up.CODE_RECORD) };
    }
    const startOpts = (s, more = {}) => ({ dir: s.dir, shippedVersion: '2.2.1', electron: '45.5.0', keys: [key.publicPem], ...more });
    await test('code updates: a good stored code update is chosen; the start guard counts the start', () => {
      const s = storedCode();
      const d = up.codeForStart(startOpts(s));
      assert(d.use && d.version === '2.2.2' && d.file === s.file, JSON.stringify(d));
      const g = up.readGuard(s.dir);
      assert(g.starting && g.starting.version === '2.2.2' && g.starting.count === 1, JSON.stringify(g));
      up.codeStartFinished(s.dir, '2.2.2');
      assert(up.readGuard(s.dir).starting === null, 'loaded() did not clear the mark');
    });
    await test('code updates: wrong sha256, a tampered file, a tampered record, another key, another label: the shipped code runs', () => {
      const cases = [];
      { // the list names another sha256 than the file has
        const s = storedCode();
        const other = appAsar('2.2.2', { description: 'other build' });
        const value = { ...s.value, code: { ...codeEntry('2.2.2', other), size: s.asar.length } };
        const list = signed(value, key);
        const r = JSON.parse(fs.readFileSync(s.record, 'utf8'));
        fs.writeFileSync(s.record, JSON.stringify({ ...r, sha256: value.code.sha256, list: list.bytes.toString('base64'), sig: list.sig }));
        cases.push(['wrong sha256', s, /signed sha256/]);
      }
      { // a byte of the stored file changed (same size)
        const s = storedCode();
        const b = fs.readFileSync(s.file); b[b.length - 2] ^= 1; fs.writeFileSync(s.file, b);
        cases.push(['tampered file', s, /signed sha256/]);
      }
      { // the file replaced by a bigger one
        const s = storedCode();
        fs.appendFileSync(s.file, 'more');
        cases.push(['longer file', s, /not the signed/]);
      }
      { // the record's own fields changed (they must match the signed list)
        const s = storedCode();
        const r = JSON.parse(fs.readFileSync(s.record, 'utf8'));
        fs.writeFileSync(s.record, JSON.stringify({ ...r, version: '2.9.9' }));
        cases.push(['tampered record (version)', s, /does not match its signed list/]);
      }
      { // the list in the record changed
        const s = storedCode();
        const r = JSON.parse(fs.readFileSync(s.record, 'utf8'));
        const changed = Buffer.from(Buffer.from(r.list, 'base64').toString().replace('"sequence": 3', '"sequence": 4'));
        fs.writeFileSync(s.record, JSON.stringify({ ...r, list: changed.toString('base64') }));
        cases.push(['tampered record (list)', s, /does not verify/]);
      }
      { // another file named by the record
        const s = storedCode();
        const r = JSON.parse(fs.readFileSync(s.record, 'utf8'));
        fs.writeFileSync(s.record, JSON.stringify({ ...r, file: '..\\..\\evil.asar' }));
        cases.push(['record names another file', s, /incomplete/]);
      }
      cases.push(['another key', storedCode({ listKey: other }), /does not verify/]);
      cases.push(['the modloader line\'s label', storedCode({ label: 'asciiwraps-loader-v1\n' }), /does not verify/]);
      cases.push(['no label', storedCode({ label: '' }), /does not verify/]);
      cases.push(['an asar of another version', storedCode({ asar: appAsar('2.2.3') }), /not the stable line's 2\.2\.2/]);
      cases.push(['an updater test build in a release', storedCode({ asar: appAsar('2.2.2', { asciiwrapsUpdateTest: { baseUrl: 'http://127.0.0.1:1/' } }) }), /test build/]);
      for (const [name, s, why] of cases) {
        const d = up.codeForStart(startOpts(s));
        assert(!d.use, `${name}: used`);
        assert(why.test(d.reason), `${name}: reason "${d.reason}" does not match ${why}`);
        assert(d.stale, `${name}: not stale`);
        assert(up.readGuard(s.dir).starting === null, `${name}: counted as a start`);
      }
    });
    await test('code updates: another Electron: the stored copy is ignored, and the updater picks the full update', async () => {
      const s = storedCode({ electron: '45.5.1' });
      const d = up.codeForStart(startOpts(s));
      assert(!d.use && /needs Electron 45\.5\.1, this copy has 45\.5\.0/.test(d.reason), JSON.stringify(d));
    });
    await test('code updates: an older or the same version than the shipped one is ignored and cleaned up', () => {
      for (const shippedVersion of ['2.2.2', '2.3.0']) {
        const s = storedCode();
        fs.writeFileSync(path.join(s.dir, 'app-2.2.0-0123456789abcdef.asar'), 'an older one');
        fs.writeFileSync(path.join(s.dir, 'notes.txt'), 'not ours');
        const d = up.codeForStart(startOpts(s, { shippedVersion }));
        assert(!d.use && /not newer than the shipped/.test(d.reason) && d.stale, JSON.stringify(d));
        up.cleanupCode({ dir: s.dir, keep: null, recordStale: d.stale, shippedVersion });
        const left = fs.readdirSync(s.dir);
        assert(JSON.stringify(left) === '["notes.txt"]', 'left: ' + left.join(', '));
      }
    });
    await test('code updates: garbage of every kind never throws and runs the shipped code', () => {
      const garbage = [
        ['{', 'not JSON'], [Buffer.from([0, 255, 1, 2]), 'binary'], ['null', 'null'], ['[]', 'an array'], ['{"format":1}', 'empty'],
        [JSON.stringify({ format: 1, version: {}, file: 7, list: [], sig: null }), 'wrong types'],
        [JSON.stringify({ format: 1, version: '2.2.2', file: 'app-2.2.2-0123456789abcdef.asar', list: 'not base64!!', sig: 'x' }), 'bad list'],
        [Buffer.alloc(up.LIMITS.record + 10, 32), 'huge'],
      ];
      for (const [content, name] of garbage) {
        const s = storedCode();
        fs.writeFileSync(s.record, content);
        fs.writeFileSync(path.join(s.dir, up.CODE_GUARD), name === 'binary' ? content : '{"starting":{"version":5,"count":"x"},"disabled":"no"}');
        let d;
        try { d = up.codeForStart(startOpts(s)); } catch (err) { throw new Error(`${name}: threw ${err.message}`); }
        assert(!d.use, `${name}: used`);
      }
      { const s = storedCode(); fs.rmSync(s.file); fs.mkdirSync(s.file); assert(!up.codeForStart(startOpts(s)).use, 'a folder in place of the file'); }
      { const s = storedCode(); fs.rmSync(s.record); fs.mkdirSync(s.record); assert(!up.codeForStart(startOpts(s)).use, 'a folder in place of the record'); }
      { const s = storedCode(); fs.writeFileSync(s.file, Buffer.alloc(s.asar.length)); assert(!up.codeForStart(startOpts(s)).use, 'zeros'); }
      assert(!up.codeForStart(startOpts({ dir: path.join(scratch, 'no', 'such', 'folder') })).use, 'no folder');
      assert(!up.codeForStart({}).use && !up.codeForStart({ dir: 5 }).use, 'no options');
      // An asar header that lies about its sizes.
      for (const bad of [Buffer.alloc(3), Buffer.from('not an asar at all, but long enough'), (() => { const b = appAsar('2.2.2'); b.writeUInt32LE(0x7fffffff, 4); return b; })()]) {
        let threw = null;
        try { up.readAsarPackage(bad); } catch (err) { threw = err; }
        assert(threw instanceof up.UpdateError, 'readAsarPackage did not refuse garbage: ' + threw);
      }
      assert(up.readAsarPackage(appAsar('2.2.2')).version === '2.2.2', 'the test asar reader');
    });
    await test('code updates: the start guard: two unfinished starts in a row disable the version; it is never offered as a code update again', () => {
      const s = storedCode();
      assert(up.codeForStart(startOpts(s)).use, 'first start');
      assert(up.codeForStart(startOpts(s)).use, 'second start (one unfinished before)');
      const d = up.codeForStart(startOpts(s));
      assert(!d.use && d.disabled && /did not finish starting 2 times/.test(d.reason), JSON.stringify(d));
      assert(up.isDisabled(s.dir, '2.2.2'), 'not disabled');
      assert(!up.codeForStart(startOpts(s)).use, 'used again after being disabled');
      assert(/disabled by the start guard/.test(up.chooseCode(startOpts(s)).reason));
      // A later version is fine.
      const later = storedCode({ version: '2.2.3' });
      fs.copyFileSync(path.join(s.dir, up.CODE_GUARD), path.join(later.dir, up.CODE_GUARD));
      assert(up.codeForStart(startOpts(later)).use, 'a later version was refused');
    });
    await test('code updates: the start guard: an early clean quit is never read as a crash; a finished start resets the count', () => {
      const s = storedCode();
      for (let i = 0; i < 6; i++) {
        assert(up.codeForStart(startOpts(s)).use, `start ${i}`);
        up.codeStartAbandoned(s.dir, '2.2.2');           // the player closed it before the window loaded
      }
      assert(!up.isDisabled(s.dir, '2.2.2') && up.readGuard(s.dir).starting === null, JSON.stringify(up.readGuard(s.dir)));
      assert(up.codeForStart(startOpts(s)).use);         // killed: 1
      up.codeStartFinished(s.dir, '2.2.2');              // then a good start: 0
      assert(up.codeForStart(startOpts(s)).use);         // killed: 1
      assert(up.codeForStart(startOpts(s)).use, 'one unfinished start after a good one disabled it');
      assert(up.readGuard(s.dir).starting.count === 2);
    });

    // ------------------------------------------------------------ code updates: the entry point (boot.js)
    const bootLib = require('../src/boot.js');
    function fakeBoot(s, { shipped = '2.2.1', loadThrows = false, packaged = true, windows = 1, test: testSettings } = {}) {
      const events = new EventEmitter();
      const proc = new EventEmitter();
      const calls = { load: [], setVersion: [], relaunch: 0, exit: [], setAppPath: [] };
      const app = {
        isPackaged: packaged,
        getPath: name => (name === 'userData' ? s.userData : fresh('x')),
        setVersion: v => calls.setVersion.push(v), setAppPath: p => calls.setAppPath.push(p),
        relaunch: () => { calls.relaunch++; }, exit: code => calls.exit.push(code),
        once: (e, fn) => events.once(e, fn),
      };
      const timers = { list: [], setTimeout(fn, ms) { const t = { fn, ms }; this.list.push(t); return t; }, clearTimeout(t) { t.cleared = true; } };
      const deps = {
        app, BrowserWindow: { getAllWindows: () => new Array(windows) }, electronVersion: '45.5.0', argv: ['exe'], env: {}, ppid: 1, execPath: path.join(scratch, 'Asciilands Desktop.exe'),
        proc, pkg: { version: shipped, asciiwrapsChannel: 'stable', ...(testSettings ? { asciiwrapsUpdateTest: testSettings } : {}) }, shippedRoot: path.join(scratch, 'shipped'),
        load: f => { calls.load.push(f); if (loadThrows && f.includes('.asar')) throw new Error('broken code'); }, update: up, publicKeyPem: key.publicPem, timers,
        // The profile folder (identity.js is tested in scripts/side-by-side-tests.js).
        identity: { apply: ({ testUserData }) => ({ userData: testUserData || s.userData, reason: testUserData ? 'test' : 'argument' }) },
      };
      const boot = bootLib.start(deps);
      return { boot, calls, events, proc, timers, app };
    }
    const logOf = s => { try { return fs.readFileSync(path.join(s.userData, 'update', 'update.log'), 'utf8'); } catch { return ''; } };
    await test('code updates: boot.js loads a good code update from inside its asar and marks it loaded', () => {
      const s = storedCode();
      const b = fakeBoot(s);
      assert(b.calls.load.length === 1 && b.calls.load[0] === path.join(s.file, 'src', 'main.js'), JSON.stringify(b.calls.load));
      assert(b.boot.code && b.boot.code.version === '2.2.2' && b.boot.version === '2.2.2' && b.boot.shippedVersion === '2.2.1');
      assert(b.calls.setVersion[0] === '2.2.2' && b.calls.setAppPath[0] === s.file, 'app version / path not set');
      assert(global.asciiwrapsBoot === b.boot, 'global.asciiwrapsBoot');
      assert(b.proc.listenerCount('uncaughtException') === 1, 'no guard on exceptions');
      b.boot.loaded();
      assert(b.proc.listenerCount('uncaughtException') === 0 && b.proc.listenerCount('exit') === 0, 'the guard stayed armed');
      assert(up.readGuard(s.dir).starting === null, 'the start was not marked finished');
      assert(/running 2\.2\.2 from app-2\.2\.2-/.test(logOf(s)) && /2\.2\.2 started fine/.test(logOf(s)), logOf(s));
    });
    await test('code updates: boot.js runs the shipped code for a bad code update, from source, and on garbage', () => {
      const s = storedCode();
      const b = fs.readFileSync(s.file); b[100] ^= 1; fs.writeFileSync(s.file, b);
      const r = fakeBoot(s);
      assert(r.calls.load.length === 1 && r.calls.load[0] === path.join(scratch, 'shipped', 'src', 'main.js') && !r.boot.code && r.boot.stale, JSON.stringify(r.calls.load));
      assert(/the stored code update is not used: its file does not have the signed sha256/.test(logOf(s)), logOf(s));
      const src = fakeBoot(storedCode(), { packaged: false });
      assert(src.calls.load[0].endsWith(path.join('shipped', 'src', 'main.js')) && !src.boot.code, 'from source it was used');
      // Garbage: a profile path that is a file, a package.json without a version.
      const g = storedCode();
      fs.writeFileSync(path.join(g.dir, up.CODE_GUARD), Buffer.from([1, 2, 3]));
      fs.writeFileSync(g.record, '\u0000');
      const gr = fakeBoot(g);
      assert(gr.calls.load.length === 1 && !gr.boot.code, 'garbage');
      const odd = fakeBoot({ userData: path.join(s.file, 'inside-a-file') }, { shipped: undefined });
      assert(odd.calls.load.length === 1 && !odd.boot.code, 'odd profile');
      // A test build trusts only its own key, from its own package.json.
      const t = fakeBoot(storedCode(), { test: { baseUrl: 'http://127.0.0.1:47000/', publicKeyPem: other.publicPem, userData: s.userData } });
      assert(!t.boot.code, 'a test build used a code update signed with another key');
    });
    await test('code updates: boot.js: an exception before the window loaded, or code that cannot load, disables it and starts again', async () => {
      const s = storedCode();
      const b = fakeBoot(s);
      b.proc.emit('uncaughtException', new Error('boom at start'));
      await sleep(20);
      assert(up.isDisabled(s.dir, '2.2.2'), 'not disabled');
      assert(b.calls.relaunch === 1 && b.calls.exit[0] === 1, JSON.stringify(b.calls));
      assert(/failed to start and is disabled: an uncaught error before its window loaded: Error: boom at start/.test(logOf(s)), logOf(s));
      const again = fakeBoot(s);
      assert(!again.boot.code && /disabled by the start guard/.test(again.boot.reason), 'used again');
      const t = storedCode();
      const c = fakeBoot(t, { loadThrows: true });
      await sleep(20);
      assert(up.isDisabled(t.dir, '2.2.2') && c.calls.relaunch === 1 && c.calls.exit[0] === 1, 'a code update that cannot load');
    });
    await test('code updates: boot.js: a clean quit before the window loaded is taken back; no window a minute after ready disables it', async () => {
      const s = storedCode();
      for (let i = 0; i < 4; i++) { const b = fakeBoot(s); b.proc.emit('exit', 0); }
      assert(!up.isDisabled(s.dir, '2.2.2') && up.readGuard(s.dir).starting === null, JSON.stringify(up.readGuard(s.dir)));
      const w = fakeBoot(s, { windows: 0 });
      w.events.emit('ready');
      const timer = w.timers.list[0];
      assert(timer && timer.ms === bootLib.WATCHDOG_MS, 'no watchdog');
      timer.fn();
      await sleep(20);
      assert(up.isDisabled(s.dir, '2.2.2') && w.calls.exit[0] === 1, 'no window did not disable it');
      const ok = storedCode();
      const o = fakeBoot(ok, { windows: 1 });
      o.events.emit('ready');
      o.timers.list[0].fn();
      assert(!up.isDisabled(ok.dir, '2.2.2') && o.calls.exit.length === 0, 'a window that is slow to load was disabled');
    });

    // ------------------------------------------------------------ code updates: the app's side
    function codeApp({ kind = 'installer', running = '2.2.1', electron = '45.5.0', listElectron = '45.5.0', corrupt = false, boot = null, userData = null } = {}) {
      const s = appSide({ kind, version: running, listVersion: '2.2.2' });
      const asar = appAsar('2.2.2');
      const value = { ...s.value, sequence: 2, code: codeEntry('2.2.2', asar, listElectron) };
      const list = signed(value, key);
      const hop = 'https://release-assets.githubusercontent.com/r/code';
      const routes = {
        [INDEX_URL]: { body: list.bytes }, [INDEX_URL + '.sig']: { body: list.sig },
        [value.code.url]: { status: 302, headers: { location: hop } }, [hop]: { body: corrupt ? Buffer.from(asar).fill(1, 50, 60) : asar },
      };
      for (const k of up.ASSETS) routes[value.assets[k].url] = { body: s.files[k] };
      const fetch = mockFetch(routes);
      const updater = s.make(running, { fetch, electron, boot, ...(userData ? { userData } : {}) });
      return { ...s, updater, fetch, asar, value, list, codeDir: up.codeDirOf(userData || s.userData), userData: userData || s.userData };
    }
    await test('code updates (app): the same Electron: a code update for any copy; downloaded, checked, stored, recorded; boot then uses it', async () => {
      for (const kind of ['installer', 'portable', 'folder']) {
        const s = codeApp({ kind });
        const offer = await s.updater.check();
        assert(offer && offer.code, 'no code in the offer');
        const p = s.updater.plan();
        assert(p.how === 'code' && p.size === s.asar.length, `${kind}: ${JSON.stringify(p)}`);
        const r = await s.updater.update();
        assert(r.ok && r.how === 'code' && fs.readFileSync(r.file).equals(s.asar), `${kind}: ${JSON.stringify(r)}`);
        assert(!s.fetch.calls.some(u => /Setup|portable\.exe|\.zip/.test(u)), `${kind}: a full update was downloaded`);
        await r.run();
        const pending = JSON.parse(fs.readFileSync(path.join(s.userData, 'update', 'pending.json'), 'utf8'));
        assert(pending.how === 'code' && pending.to === '2.2.2');
        assert(s.spawner.spawned.length === 0, 'something ran');
        const d = up.codeForStart({ dir: s.codeDir, shippedVersion: '2.2.1', electron: '45.5.0', keys: [key.publicPem] });
        assert(d.use && d.file === r.file, `${kind}: boot would not use it: ${d.reason}`);
        // The next start, running the code update.
        const next = s.make('2.2.2', { boot: { shippedVersion: '2.2.1', code: { version: '2.2.2', file: d.file } }, electron: '45.5.0' });
        const res = next.started();
        assert(res && res.ok && res.how === 'code', JSON.stringify(res));
        assert(fs.existsSync(d.file) && fs.existsSync(path.join(s.codeDir, up.CODE_RECORD)), 'the running code update was removed');
      }
    });
    await test('code updates (app): a code update with the wrong bytes is refused and nothing is recorded', async () => {
      const s = codeApp({ corrupt: true });
      await s.updater.check();
      const r = await s.updater.update();
      assert(!r.ok && /sha256 does not match/.test(r.error), JSON.stringify(r));
      assert(!fs.existsSync(path.join(s.codeDir, up.CODE_RECORD)) && !fs.readdirSync(s.codeDir).length, 'leftovers: ' + fs.readdirSync(s.codeDir));
    });
    await test('code updates (app): another Electron, or a disabled version: the full update', async () => {
      const s = codeApp({ listElectron: '46.0.0' });
      await s.updater.check();
      assert(s.updater.plan().how === 'installer', JSON.stringify(s.updater.plan()));
      const noElectron = codeApp({ electron: null });
      await noElectron.updater.check();
      assert(noElectron.updater.plan().how === 'installer', 'without a known Electron a code update was chosen');
      const d = codeApp({ kind: 'portable' });
      up.disableCode(d.codeDir, '2.2.2', 'test');
      await d.updater.check();
      assert(d.updater.plan().how === 'portable', 'a disabled version was offered as a code update');
    });
    await test('code updates (app): clean-up: after a full update stored code updates go; the running one stays; others are untouched', async () => {
      const s = storedCode();
      const older = path.join(s.dir, 'app-2.2.0-0123456789abcdef.asar');
      fs.writeFileSync(older, 'old');
      fs.writeFileSync(path.join(s.dir, 'app-2.2.5-0123456789abcdef.asar.download'), 'part');
      up.disableCode(s.dir, '2.2.3', 'test');
      fs.writeFileSync(path.join(s.userData, 'settings.json'), '{"frameCap":"default"}');
      const execPath = path.join(fresh('inst'), up.EXE_NAME);
      // Running the code update: only it is kept.
      up.create({ userData: s.userData, execPath, env: {}, version: '2.2.2', channel: 'stable', isPackaged: true, keys: [key.publicPem], boot: { shippedVersion: '2.2.1', code: { version: '2.2.2', file: s.file } } }).started();
      let left = fs.readdirSync(s.dir).sort();
      assert(JSON.stringify(left) === JSON.stringify([path.basename(s.file), up.CODE_RECORD, up.CODE_GUARD].sort()), 'left: ' + left);
      // After a full update to 2.2.4 (shipped 2.2.4 now): everything goes, the disabled 2.2.3 is forgotten.
      const d = up.codeForStart({ dir: s.dir, shippedVersion: '2.2.4', electron: '45.5.0', keys: [key.publicPem] });
      assert(!d.use && d.stale);
      up.create({ userData: s.userData, execPath, env: {}, version: '2.2.4', channel: 'stable', isPackaged: true, keys: [key.publicPem], boot: { shippedVersion: '2.2.4', code: null, stale: true } }).started();
      left = fs.readdirSync(s.dir);
      assert(left.length === 0, 'left: ' + left);
      assert(fs.readFileSync(path.join(s.userData, 'settings.json'), 'utf8') === '{"frameCap":"default"}', 'settings touched');
      // No boot information (main.js started directly): nothing is touched.
      const t = storedCode();
      up.create({ userData: t.userData, execPath, env: {}, version: '2.2.4', channel: 'stable', isPackaged: true, keys: [key.publicPem] }).started();
      assert(fs.existsSync(t.file) && fs.existsSync(t.record), 'cleaned without knowing what boot did');
    });
    await test('code updates (app): starting again: app.relaunch for installed and unzipped copies, a waiter for the portable exe', async () => {
      let relaunched = 0;
      const app = { relaunch: () => { relaunched++; } };
      assert((await up.relaunchApp({ app, install: { kind: 'installer', dir: 'C:\\x' } })).how === 'relaunch' && relaunched === 1);
      assert((await up.relaunchApp({ app, install: { kind: 'folder', dir: 'C:\\x' } })).how === 'relaunch' && relaunched === 2);
      // The portable exe: the launcher (mocked) reports the waiter's pid.
      const spawned = [];
      const launcherSpawn = (cmd, args, options) => {
        spawned.push({ cmd, args, options });
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.kill = () => {};
        setImmediate(() => { child.emit('spawn'); child.stdout.emit('data', 'asciilands-waiter 5150'); child.emit('exit', 0); });
        return child;
      };
      const portable = 'C:\\Games\\My Games\\Asciilands-Desktop-2.2.1-portable.exe';
      const r = await up.relaunchApp({ app, install: { kind: 'portable', file: portable }, env: { SystemRoot: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', PORTABLE_EXECUTABLE_FILE: portable, KEEP: 'y' }, ppid: 4321, args: ['--user-data-dir=C:\\Some Folder\\', '--redirect-reports'], spawn: launcherSpawn });
      assert(r.how === 'portable' && r.pid === 5150 && relaunched === 2, JSON.stringify(r));
      const sp = spawned[0];
      assert(/WindowsPowerShell\\v1\.0\\powershell\.exe$/i.test(sp.cmd) && !sp.options.detached && sp.options.windowsHide && sp.args.includes(up.RESTART_LAUNCHER), JSON.stringify(sp.cmd));
      const e = sp.options.env;
      assert(e.ASCIIWRAPS_RESTART_PID === '4321' && e.ASCIIWRAPS_RESTART_EXE === portable && e.KEEP === 'y' && !e.ELECTRON_RUN_AS_NODE && !e.PORTABLE_EXECUTABLE_FILE, JSON.stringify(e));
      assert(e.ASCIIWRAPS_RESTART_ARGS === '"--user-data-dir=C:\\Some Folder\\\\" "--redirect-reports"', e.ASCIIWRAPS_RESTART_ARGS);
      assert(!up.RESTART_LAUNCHER.includes(portable) && !up.RESTART_WAITER.includes('4321'), 'values in the script text');
      // A launcher that fails or says nothing: refused (the app then asks the player to start it again).
      const failing = (cmd, args) => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.kill = () => {}; setImmediate(() => { c.emit('spawn'); c.emit('exit', 1); }); return c; };
      await refused(() => up.relaunchApp({ app, install: { kind: 'portable', file: portable }, env: {}, ppid: 1, spawn: failing }), /did not start/);
      await refused(() => up.relaunchApp({ app, install: { kind: 'portable', file: 'relative.exe' }, ppid: 1, spawn: failing }), /cannot be started again/);
      assert(up.quoteArg('a b') === '"a b"' && up.quoteArg('plain') === '"plain"' && up.quoteArg('say "hi"') === '"say \\"hi\\""');
    });
    if (process.platform === 'win32') {
      await test('code updates (app): the portable waiter outlives the app, waits for the old stub to exit, then starts the exe', async () => {
        const dir = fresh('waiter');
        fs.mkdirSync(dir);
        const out = path.join(dir, 'started.txt');
        const stubDone = path.join(dir, 'stub-exited.txt');
        // A stand-in for the old stub: lives ~2 s, notes when it ends.
        const stub = spawn(process.execPath, ['-e', 'setTimeout(() => require("fs").writeFileSync(process.argv[1], String(Date.now())), 2000)', stubDone], { stdio: 'ignore', detached: true });
        stub.unref();
        // A stand-in for the app: asks for the restart and exits at once, as the app does.
        const appScript = `require(${JSON.stringify(path.join(ROOT, 'src', 'update.js'))}).relaunchApp({ app: {}, install: { kind: 'portable', file: process.execPath }, ppid: ${stub.pid}, args: ['-e', 'require("fs").writeFileSync(process.argv[1], String(Date.now()))', ${JSON.stringify(out)}] }).then(r => { console.log(JSON.stringify(r)); process.exit(0); }, e => { console.log('ERR ' + e.message); process.exit(1); });`;
        const appRun = spawnSync(process.execPath, ['-e', appScript], { encoding: 'utf8', timeout: 30000 });
        assert(appRun.status === 0 && /"how":"portable"/.test(appRun.stdout), 'the restart was not set up: ' + appRun.stdout + appRun.stderr);
        const ok = await (async () => { const until = Date.now() + 20000; while (Date.now() < until) { if (fs.existsSync(out)) return true; await sleep(100); } return false; })();
        assert(ok, 'the exe was not started after the app exited');
        assert(fs.existsSync(stubDone) && Number(fs.readFileSync(out, 'utf8')) >= Number(fs.readFileSync(stubDone, 'utf8')), 'it was started before the old stub exited');
      });
    } else results.skipped.push('the portable waiter test (Windows only)');
    await test('code updates (app): Apps & features: only this install\'s entry, only DisplayVersion', async () => {
      const installDir = 'C:\\Users\\P\\AppData\\Local\\Programs\\Asciilands Desktop';
      const ours = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1f2e3d4c-aaaa-bbbb-cccc-000000000001';
      const theirs = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\other-app';
      const elsewhere = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1f2e3d4c-aaaa-bbbb-cccc-000000000002';
      const regs = { [ours]: { DisplayName: 'Asciilands Desktop', DisplayVersion: '2.2.1' }, [theirs]: { DisplayName: 'Other', DisplayVersion: '1.0' }, [elsewhere]: { DisplayName: 'Asciilands Desktop', DisplayVersion: '2.0.0' } };
      const calls = [];
      const run = async (cmd, args) => {
        calls.push([cmd, ...args]);
        assert(cmd === 'reg', cmd);
        if (args[0] === 'query' && args[2] === '/s') {
          return `\r\n${ours}\r\n    UninstallString    REG_SZ    "${installDir}\\Uninstall Asciilands Desktop.exe" /currentuser\r\n\r\n${theirs}\r\n    UninstallString    REG_SZ    "C:\\Other\\uninst.exe"\r\n\r\n${elsewhere}\r\n    UninstallString    REG_SZ    "D:\\Games\\Asciilands Desktop\\Uninstall Asciilands Desktop.exe" /currentuser\r\n\r\nEnd of search: 3 match(es) found.\r\n`;
        }
        if (args[0] === 'query') return `\r\n${args[1]}\r\n${Object.entries(regs[args[1]]).map(([k, v]) => `    ${k}    REG_SZ    ${v}`).join('\r\n')}\r\n`;
        if (args[0] === 'add') { regs[args[1]][args[3]] = args[7]; return 'The operation completed successfully.'; }
        throw new Error('unexpected ' + args.join(' '));
      };
      assert(await up.syncDisplayVersion({ installDir, version: '2.2.2', run }) === 'changed');
      assert(regs[ours].DisplayVersion === '2.2.2' && regs[theirs].DisplayVersion === '1.0' && regs[elsewhere].DisplayVersion === '2.0.0', JSON.stringify(regs));
      const add = calls.find(c => c[1] === 'add');
      assert(JSON.stringify(add) === JSON.stringify(['reg', 'add', ours, '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', '2.2.2', '/f']), JSON.stringify(add));
      calls.length = 0;
      assert(await up.syncDisplayVersion({ installDir, version: '2.2.2', run }) === 'same' && !calls.some(c => c[1] === 'add'), 'wrote the same value');
      regs[ours].DisplayName = 'Something else';
      assert(await up.syncDisplayVersion({ installDir, version: '2.2.3', run }) === 'none' && regs[ours].DisplayVersion === '2.2.2', 'changed another app');
      assert(await up.syncDisplayVersion({ installDir: 'C:\\Nowhere', version: '2.2.3', run }) === 'none');
    });

    // ------------------------------------------------------------ test settings never in a release
    await test('release builds cannot use the updater test settings', () => {
      const pkg = require('../package.json');
      assert(pkg.asciiwrapsUpdateTest === undefined, 'package.json has asciiwrapsUpdateTest');
      const main = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
      const block = /const UPDATE_TEST = \(\(\) => \{([\s\S]*?)\}\)\(\);/.exec(main);
      assert(block, 'the UPDATE_TEST block was not found');
      assert(/app\.isPackaged \? pkgJson\.asciiwrapsUpdateTest : null/.test(block[1]), 'UPDATE_TEST does not come from the packaged package.json alone');
      assert(!/process\.(env|argv)/.test(block[1]), 'UPDATE_TEST reads the environment or the command line');
      assert(/indexUrl: UPDATE_TEST\.baseUrl/.test(main) && !/indexUrl:(?! UPDATE_TEST)/.test(main.replace(/indexUrl: UPDATE_TEST\.baseUrl/, '')), 'the list address is set from somewhere else');
      const build = fs.readFileSync(path.join(ROOT, 'scripts', 'build.js'), 'utf8');
      assert(/asciiwrapsUpdateTest !== undefined\) fail/.test(build) && /appPkg\.asciiwrapsUpdateTest !== undefined\) fail/.test(build), 'build.js does not refuse test settings in a release');
      const src = fs.readFileSync(path.join(ROOT, 'src', 'update.js'), 'utf8');
      assert(/testOrigin = null/.test(src) && /indexUrl = INDEX_BASE_URL \+ INDEX_FILE/.test(src), 'update.js defaults changed');
      // The entry point: the test settings only from the shipped package.json, only when packaged.
      const bootSrc = fs.readFileSync(path.join(ROOT, 'src', 'boot.js'), 'utf8');
      const testBlock = /if \(app\.isPackaged\) \{([\s\S]*?)decision = up\.codeForStart/.exec(bootSrc);
      assert(testBlock && /const t = pkg\.asciiwrapsUpdateTest;/.test(testBlock[1]) && !/process\.env|deps\.env/.test(testBlock[1]), 'boot.js takes the test settings from somewhere else');
      assert(pkg.main === 'src/boot.js', 'package.json "main" is not src/boot.js');
      assert(/appPkg\.main !== 'src\/boot\.js'\) fail/.test(build), 'build.js does not check the entry point');
    });

    // ------------------------------------------------------------ build-update-index.js
    await test('build-update-index: signs a test list, checks it, refuses older versions, changed bytes and untrusted keys', () => {
      const dist = fresh('dist');
      const out = fresh('index');
      fs.mkdirSync(dist);
      const keyFile = path.join(fresh('key') + '.pem');
      fs.writeFileSync(keyFile, key.signingKey.export({ type: 'pkcs8', format: 'pem' }));
      const writeDist = (version, salt = '', { testAsar = true, electron = '45.5.0' } = {}) => {
        const sums = [];
        for (const name of [`Asciilands-Desktop-Setup-${version}.exe`, `Asciilands-Desktop-${version}-portable.exe`, `Asciilands-Desktop-${version}-win-x64.zip`, `Asciilands-Desktop-${version}-app.asar`]) {
          const data = name.endsWith('.asar') ? appAsar(version, { description: salt, ...(testAsar ? { asciiwrapsUpdateTest: { baseUrl: 'http://127.0.0.1:47123/' } } : {}) }) : Buffer.from(`${name} ${salt}`);
          fs.writeFileSync(path.join(dist, name), data);
          sums.push(`${sha(data)}  ${name}`);
        }
        fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
        fs.writeFileSync(path.join(dist, 'build-info.json'), JSON.stringify({ version, electron }));
      };
      const base = 'http://127.0.0.1:47123/';
      const runIndex = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-update-index.js'), ...args], { env: { ...process.env, ASCIIWRAPS_MOD_KEY: keyFile }, encoding: 'utf8' });
      writeDist('2.3.0');
      let r = runIndex('--dist', dist, '--out', out, '--test-base-url', base, '--version', '2.3.0', '--notes', 'Test notes.');
      assert(r.status === 0, r.stderr + r.stdout);
      assert(!/BEGIN|PRIVATE/i.test(r.stdout + r.stderr), 'the key was printed');
      const bytes = fs.readFileSync(path.join(out, 'stable.json'));
      const list = up.parseIndex(bytes, fs.readFileSync(path.join(out, 'stable.json.sig'), 'utf8'), [key.publicPem], { testOrigin: 'http://127.0.0.1:47123' });
      assert(list.sequence === 1 && list.version === '2.3.0' && list.notes === 'Test notes.' && Object.keys(list.assets).length === 3, JSON.stringify(list));
      assert(list.assets.installer.url === base + 'sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-Setup-2.3.0.exe');
      const asarBytes = fs.readFileSync(path.join(dist, 'Asciilands-Desktop-2.3.0-app.asar'));
      assert(list.code && list.code.url === base + 'sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-2.3.0-app.asar'
        && list.code.sha256 === sha(asarBytes) && list.code.size === asarBytes.length && list.code.electron === '45.5.0', JSON.stringify(list.code));
      r = runIndex('--check', '--dist', dist, '--out', out, '--test-base-url', base);
      assert(r.status === 0, r.stderr + r.stdout);
      r = runIndex('--dist', dist, '--out', out, '--test-base-url', base, '--version', '2.3.0', '--notes', 'Test notes.');
      assert(r.status === 0 && /up to date/.test(r.stdout), r.stderr + r.stdout);
      writeDist('2.3.0', 'rebuilt');
      r = runIndex('--dist', dist, '--out', out, '--test-base-url', base, '--version', '2.3.0');
      assert(r.status !== 0 && /other bytes/.test(r.stderr), 'the same version with other bytes was accepted: ' + r.stderr);
      // build-info.json of another Electron than the list says: --check fails.
      {
        const out2 = fresh('index');
        writeDist('2.3.0', 'e');
        r = runIndex('--dist', dist, '--out', out2, '--test-base-url', base, '--version', '2.3.0');
        assert(r.status === 0, r.stderr);
        fs.writeFileSync(path.join(dist, 'build-info.json'), JSON.stringify({ version: '2.3.0', electron: '45.5.1' }));
        r = runIndex('--check', '--dist', dist, '--out', out2, '--test-base-url', base);
        assert(r.status !== 0 && /says Electron 45\.5\.0, the build has 45\.5\.1/.test(r.stderr), 'check passed with another Electron: ' + r.stderr);
        // --test-electron (test lists only) writes another Electron, to test the full update path.
        const out3 = fresh('index');
        writeDist('2.3.0', 'e');
        r = runIndex('--dist', dist, '--out', out3, '--test-base-url', base, '--version', '2.3.0', '--test-electron', '99.0.0');
        assert(r.status === 0 && JSON.parse(fs.readFileSync(path.join(out3, 'stable.json'), 'utf8')).code.electron === '99.0.0', r.stderr);
        r = runIndex('--dist', dist, '--version', '2.3.0', '--test-electron', '99.0.0');
        assert(r.status !== 0 && /test lists only/.test(r.stderr), '--test-electron without a test list: ' + r.stderr);
        // An asar of another version is refused.
        fs.copyFileSync(path.join(dist, 'Asciilands-Desktop-2.3.0-app.asar'), path.join(dist, 'keep.asar'));
        const wrong = appAsar('2.2.0', { asciiwrapsUpdateTest: {} });
        fs.writeFileSync(path.join(dist, 'Asciilands-Desktop-2.3.0-app.asar'), wrong);
        fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), fs.readFileSync(path.join(dist, 'SHA256SUMS.txt'), 'utf8').replace(/^[0-9a-f]{64}(?=  Asciilands-Desktop-2\.3\.0-app\.asar)/m, sha(wrong)));
        r = runIndex('--dist', dist, '--out', fresh('index'), '--test-base-url', base, '--version', '2.3.0');
        assert(r.status !== 0 && /holds version 2\.2\.0/.test(r.stderr), 'an asar of another version was accepted: ' + r.stderr);
        writeDist('2.3.0', 'rebuilt');
      }
      r = runIndex('--check', '--dist', dist, '--out', out, '--test-base-url', base);
      assert(r.status !== 0 && /not the installer the list names/.test(r.stderr), 'check passed with other files: ' + r.stderr);
      writeDist('2.2.9');
      r = runIndex('--dist', dist, '--out', out, '--test-base-url', base, '--version', '2.2.9');
      assert(r.status !== 0 && /older/.test(r.stderr), 'an older version was accepted: ' + r.stderr);
      writeDist('2.3.1');
      r = runIndex('--dist', dist, '--out', out, '--test-base-url', base, '--version', '2.3.1');
      assert(r.status === 0, r.stderr);
      assert(JSON.parse(fs.readFileSync(path.join(out, 'stable.json'), 'utf8')).sequence === 2, 'the sequence did not go up');
      // Without --test-base-url, a key the app does not trust is refused (and index\ is not written).
      r = runIndex('--dist', dist, '--version', '2.3.1');
      assert(r.status !== 0 && /not the official one/.test(r.stderr), 'an untrusted key signed the real list: ' + r.stderr);
      r = runIndex('--dist', dist, '--out', path.join(ROOT, 'index'), '--test-base-url', base, '--version', '2.3.1');
      assert(r.status !== 0, 'a test list was written to index\\');
    });
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
  return results;
}

module.exports = { run };

if (require.main === module) {
  run().then(r => { for (const s of r.skipped) console.log('update tests: skipped ' + s); console.log(`update tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
}
