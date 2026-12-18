'use strict';
/* Builds and signs the update list of the stable line (index\stable.json
   and stable.json.sig; how it works and how to publish an update:
   docs/updates.md).

     npm run build-update-index -- [--dist <folder>] [--notes "<text>"]
         reads the four release files of the version in package.json from
         dist\ (or --dist): the Setup exe, the portable exe, the zip and the
         code update (Asciilands-Desktop-<version>-app.asar), and checks them
         against SHA256SUMS.txt beside them (all from one build). It writes
         the list: that version, each file's release address
           https://github.com/sickbadassdragon/asciiwraps/releases/download/v<version>/<file name>
         sha256 and size, the notes (at most 500 characters), and "code":
         the app.asar's address, sha256, size and the exact Electron version
         of the build (build-info.json, which build.js read from the built
         exe). The app.asar's own package.json must be that version on the
         stable channel, with no updater test settings (except in a test list). The
         sequence goes one up and the file is signed. Nothing is written when
         nothing changed. The files must be the exact ones uploaded to the
         release (their bytes are what the app checks).
         --version <x.y.z> reads another version's files.
     node scripts/build-update-index.js --check [--dist <folder>]
         changes nothing; fails when index\stable.json does not verify with
         the app's key (src/update-key.js) or is not valid, and, with --dist,
         when the files there are not the ones it names.

   It refuses a version older than the one listed, and the same version
   with other bytes (a release's files must not change; give a new build a
   new version).

   The signing key: the file named by ASCIIWRAPS_MOD_KEY, else
   %USERPROFILE%\.asciiwraps\mod-signing-key.pem (the same key the modloader
   line signs its lists with). It is never printed or copied. Without it
   nothing is written. scripts\ is not part of the released app.

   Updater tests only (docs/updates.md, "Testing"):
     --out <folder> --test-base-url http://127.0.0.1:<port>/
   writes the list to <folder> (never index\), with addresses on that local
   server (<base>sickbadassdragon/asciiwraps/releases/download/v<version>/<name>),
   and refuses to sign with the official key: point ASCIIWRAPS_MOD_KEY at a
   test key. Only there, --test-electron <x.y.z> writes another Electron
   version into "code" (to test the full update path). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const update = require('../src/update.js');
const { PUBLIC_KEY_PEM } = require('../src/update-key.js');

const ROOT = path.join(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));

const fail = message => { console.error('build-update-index: ' + message); process.exit(1); };
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const has = name => process.argv.includes(name);

const TEST_BASE = arg('--test-base-url');
const OUT = path.resolve(arg('--out') || path.join(ROOT, 'index'));
const FILE = path.join(OUT, update.INDEX_FILE);
const DIST = path.resolve(arg('--dist') || path.join(ROOT, 'dist'));
const VERSION = arg('--version') || pkg.version;
const testOrigin = TEST_BASE ? update.originOf(TEST_BASE) : null;
const TEST_ELECTRON = arg('--test-electron');
if (TEST_ELECTRON !== undefined && (!TEST_BASE || !update.ELECTRON_VERSION.test(TEST_ELECTRON))) fail('--test-electron <x.y.z> is for test lists only (--test-base-url)');
if (TEST_BASE) {
  if (!update.isTestOrigin(testOrigin) || !TEST_BASE.endsWith('/')) fail('--test-base-url must be http://127.0.0.1:<port>/');
  if (!arg('--out') || OUT.toLowerCase() === path.join(ROOT, 'index').toLowerCase()) fail('--test-base-url needs --out <a folder other than index\\>');
}
if (!update.parseVersion(VERSION)) fail(`"${VERSION}" is not a version (x.y.z)`);

const NAMES = {
  installer: `Asciilands-Desktop-Setup-${VERSION}.exe`,
  portable: `Asciilands-Desktop-${VERSION}-portable.exe`,
  zip: `Asciilands-Desktop-${VERSION}-win-x64.zip`,
  code: `Asciilands-Desktop-${VERSION}-app.asar`,
};
const assetUrl = name => (TEST_BASE
  ? `${TEST_BASE}${update.REPO}/releases/download/v${encodeURIComponent(VERSION)}/${encodeURIComponent(name)}`
  : update.releaseUrl(VERSION, name));

function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(1 << 20);
  try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

// The signing key: { signingKey, publicPem }, never printed.
function loadKey() {
  const file = process.env.ASCIIWRAPS_MOD_KEY ? path.resolve(process.env.ASCIIWRAPS_MOD_KEY) : path.join(os.homedir(), '.asciiwraps', 'mod-signing-key.pem');
  let signingKey;
  try { signingKey = crypto.createPrivateKey(fs.readFileSync(file)); }
  catch (err) { return fail(`could not read the signing key from ${file}: ${err.code || 'not a key'}`); }
  if (signingKey.asymmetricKeyType !== 'ed25519') fail(`${file} is not an Ed25519 key`);
  const publicPem = crypto.createPublicKey(signingKey).export({ type: 'spki', format: 'pem' }).toString();
  return { signingKey, publicPem, file };
}

function readCurrent(keys) {
  if (!fs.existsSync(FILE)) return null;
  const bytes = fs.readFileSync(FILE);
  let sig = null;
  try { sig = fs.readFileSync(FILE + '.sig', 'utf8'); } catch {}
  const value = update.validateIndex(JSON.parse(bytes.toString('utf8')), { testOrigin });
  const verified = !!sig && update.verifyIndex(bytes, sig, keys);
  return { value, bytes, sig, verified };
}

// The four files in DIST, checked against SHA256SUMS.txt: { kind: { name, sha256, size } },
// and code.electron, code.pkg.
function readDist() {
  const sums = new Map();
  try {
    for (const line of fs.readFileSync(path.join(DIST, 'SHA256SUMS.txt'), 'utf8').split(/\r?\n/)) {
      const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim());
      if (m) sums.set(m[2], m[1]);
    }
  } catch { fail(`${path.join(DIST, 'SHA256SUMS.txt')} is missing: build the release first (build.bat)`); }
  const out = {};
  for (const [kind, name] of Object.entries(NAMES)) {
    const file = path.join(DIST, name);
    if (!fs.existsSync(file)) fail(`${file} is missing: build the release first (build.bat)`);
    const size = fs.statSync(file).size;
    if (size > (kind === 'code' ? update.LIMITS.code : update.LIMITS.asset)) fail(`${name} is larger than the app accepts`);
    const sha = sha256File(file);
    if (sums.get(name) !== sha) fail(`${name} does not match SHA256SUMS.txt (not from the same build?)`);
    out[kind] = { name, sha256: sha, size };
  }
  // The code update: its package.json, and the build's Electron.
  const pkgIn = update.readAsarPackage(fs.readFileSync(path.join(DIST, NAMES.code)));
  if (pkgIn.version !== VERSION) fail(`${NAMES.code} holds version ${pkgIn.version}, not ${VERSION}`);
  if (update.channelOf(pkgIn) !== update.CHANNEL) fail(`${NAMES.code} is not on the stable channel`);
  if (!TEST_BASE && pkgIn.asciiwrapsUpdateTest !== undefined) fail(`${NAMES.code} is an updater test build: never in a real list`);
  if (TEST_BASE && pkgIn.asciiwrapsUpdateTest === undefined) fail(`${NAMES.code} is not an updater test build`);
  let info = null;
  try { info = JSON.parse(fs.readFileSync(path.join(DIST, 'build-info.json'), 'utf8')); } catch { fail(`${path.join(DIST, 'build-info.json')} is missing: build the release first (build.bat)`); }
  if (!info || info.version !== VERSION || !update.ELECTRON_VERSION.test(String(info.electron))) fail('build-info.json is not this build\'s');
  out.code.electron = TEST_ELECTRON || info.electron;
  return out;
}

function build() {
  const key = loadKey();
  const official = key.publicPem.trim() === PUBLIC_KEY_PEM.trim();
  if (TEST_BASE && official) fail('a test list must not be signed with the official key: point ASCIIWRAPS_MOD_KEY at a test key');
  if (!TEST_BASE && !official) fail(`the key in ${key.file} is not the official one (src/update-key.js): the app would ignore the list`);
  const files = readDist();
  const notes = arg('--notes');
  const assets = {};
  for (const kind of update.ASSETS) assets[kind] = { url: assetUrl(files[kind].name), sha256: files[kind].sha256, size: files[kind].size };
  const code = { url: assetUrl(files.code.name), sha256: files.code.sha256, size: files.code.size, electron: files.code.electron };
  const before = readCurrent([key.publicPem]);
  if (before) {
    const old = before.value;
    if (update.compareVersions(VERSION, old.version) < 0) fail(`the list is at ${old.version} already; ${VERSION} is older (the app never goes back a version)`);
    if (old.version === VERSION) {
      for (const kind of update.ASSETS) {
        if (old.assets[kind] && old.assets[kind].sha256 !== assets[kind].sha256) fail(`${VERSION} is listed with another ${kind} (other bytes): a release's files must not change; give the new build a new version`);
      }
      if (old.code && old.code.sha256 !== code.sha256) fail(`${VERSION} is listed with another code update (other bytes): a release's files must not change; give the new build a new version`);
    }
  }
  const body = { version: VERSION, ...(notes ? { notes } : {}), assets, code };
  const same = before && JSON.stringify({ version: before.value.version, ...(before.value.notes ? { notes: before.value.notes } : {}), assets: before.value.assets, code: before.value.code }) === JSON.stringify(body);
  if (same && before.verified) {
    console.log(`build-update-index: ${FILE} is up to date (sequence ${before.value.sequence}, ${VERSION})`);
    return;
  }
  const sequence = before ? before.value.sequence + (same ? 0 : 1) : 1;
  const value = { format: 1, kind: 'stable', sequence, generated: new Date().toISOString(), ...body };
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
  update.validateIndex(JSON.parse(bytes.toString('utf8')), { testOrigin });
  const sig = update.signIndex(bytes, key.signingKey);
  if (!update.verifyIndex(bytes, sig, [key.publicPem])) fail('the signature did not verify (this should not happen)');
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(FILE, bytes);
  fs.writeFileSync(FILE + '.sig', sig + '\n');
  console.log(`build-update-index: ${FILE} (sequence ${sequence}) signed with ${official ? 'the official key' : 'a TEST key'}`);
  for (const kind of update.ASSETS) console.log(`  ${kind.padEnd(9)} ${String(assets[kind].size).padStart(10)} bytes  sha256 ${assets[kind].sha256}\n            ${assets[kind].url}`);
  console.log(`  ${'code'.padEnd(9)} ${String(code.size).padStart(10)} bytes  sha256 ${code.sha256}  Electron ${code.electron}\n            ${code.url}`);
  if (!TEST_BASE) console.log('\nUpload exactly these four files (and SHA256SUMS.txt) to the GitHub release v' + VERSION + ' first, then push index/ to the modloader branch (docs/updates.md).');
}

function check() {
  const keys = TEST_BASE ? [loadKey().publicPem] : [PUBLIC_KEY_PEM];
  const problems = [];
  let current = null;
  try { current = readCurrent(keys); } catch (err) { problems.push(`${FILE}: ${err.message}`); }
  if (!current && !problems.length) problems.push(`${FILE} is missing`);
  if (current) {
    if (!current.sig) problems.push(`${FILE} is not signed`);
    else {
      try { update.parseIndex(current.bytes, current.sig, keys, { testOrigin }); }
      catch (err) { problems.push(err.message); }
    }
    if (has('--dist')) {
      for (const [kind, name] of Object.entries({
        installer: `Asciilands-Desktop-Setup-${current.value.version}.exe`,
        portable: `Asciilands-Desktop-${current.value.version}-portable.exe`,
        zip: `Asciilands-Desktop-${current.value.version}-win-x64.zip`,
        code: `Asciilands-Desktop-${current.value.version}-app.asar`,
      })) {
        const a = kind === 'code' ? current.value.code : current.value.assets[kind];
        const file = path.join(DIST, name);
        if (!a) { problems.push(`the list names no ${kind}`); continue; }
        if (!fs.existsSync(file)) { problems.push(`${file} is missing`); continue; }
        if (fs.statSync(file).size !== a.size || sha256File(file) !== a.sha256) problems.push(`${name} is not the ${kind} the list names`);
        if (!a.url.endsWith('/' + encodeURIComponent(name))) problems.push(`the ${kind}'s address does not end in ${name}`);
      }
      // The code update's Electron is the build's (build-info.json, read from the built exe).
      const c = current.value.code;
      if (c) {
        let info = null;
        try { info = JSON.parse(fs.readFileSync(path.join(DIST, 'build-info.json'), 'utf8')); } catch {}
        if (!info || info.version !== current.value.version) problems.push(`${path.join(DIST, 'build-info.json')} is missing or of another version`);
        else if (info.electron !== c.electron && !(TEST_BASE && TEST_ELECTRON === c.electron)) problems.push(`the code update says Electron ${c.electron}, the build has ${info.electron}`);
        try {
          const p = update.readAsarPackage(fs.readFileSync(path.join(DIST, `Asciilands-Desktop-${current.value.version}-app.asar`)));
          if (p.version !== current.value.version || update.channelOf(p) !== update.CHANNEL) problems.push('the code update\'s package.json is not that version on the stable channel');
          if (!TEST_BASE && p.asciiwrapsUpdateTest !== undefined) problems.push('the code update is an updater test build');
        } catch (err) { problems.push(`the code update: ${err.message}`); }
      }
    }
  }
  for (const p of problems) console.error('FAIL ' + p);
  if (problems.length) process.exit(1);
  if (!current.value.code) console.log('build-update-index: note: the list has no code update (only full updates are offered)');
  console.log(`build-update-index: ${FILE} signed (sequence ${current.value.sequence}): ${current.value.version}, ${Object.keys(current.value.assets).join(', ')}${current.value.code ? `, code (Electron ${current.value.code.electron})` : ''}${has('--dist') ? '; the files in ' + DIST + ' match' : ''}`);
}

if (has('--check')) check();
else build();
