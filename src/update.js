'use strict';
/* The app's own updates (the stable line): a signed list of the latest
   release, a check at every launch of a released build, and, when the
   player agrees, the update itself. Kept free of Electron (main.js passes in
   what it needs and shows the boxes), so scripts/update-tests.js checks it
   with plain node, a mocked fetch and temporary folders. How it works, the
   list's format and how to publish an update: docs/updates.md.

   The list: index/stable.json on the modloader branch of
   sickbadassdragon/asciiwraps (INDEX_BASE_URL, the same address the
   modloader line reads its lists from), with stable.json.sig:
     { format: 1, kind: "stable", sequence, generated?, version, notes?,
       assets: { installer: { url, sha256, size },
                 portable:  { url, sha256, size },
                 zip:       { url, sha256, size } },
       code?:   { url, sha256, size, electron } }
   signed (base64 Ed25519, the official mod key, src/update-key.js) over
     "asciiwraps-stable-v1\n" + the file's exact bytes
   The label is the list's own: the modloader line's lists sign other
   labels, so no other signed file can pass for this one.

   Why these rules:
   - The list is used only when its signature verifies with the official key
     and its sequence is not lower than the highest accepted before
     (userData\update\state.json); the same sequence only with the same
     bytes. An old list served again can never bring back an old release.
   - Only a strictly higher version (semver) than the running one is
     offered, and only to a stable build (package.json "asciiwrapsChannel").
   - Every asset address must be https, on github.com, a release asset of
     sickbadassdragon/asciiwraps under the tag v<version> (no port, user
     name, query); redirects are followed by hand and every hop must stay on
     GitHub's own hosts (ALLOWED_HOSTS). No cookies, no referrer, nothing
     about the player.
   - Nothing is downloaded until the player presses Update. The download
     must have exactly the signed size and sha256 before anything runs or is
     moved; otherwise it is deleted.
   - A code update (the list's "code": the release's app.asar, a few
     hundred KB) is chosen when its "electron" is exactly the running
     Electron version and that version was not disabled by the start guard.
     It is stored in userData\update\code\ with a record that keeps the
     signed list it came from, and the app restarts. The entry point
     (boot.js) checks it again at every start before running it
     (codeForStart) and runs the shipped code otherwise. Any copy
     (installer, portable, unzipped) can take one.
   - Otherwise (a full update) how the update is put in depends on how this
     copy was installed (installKind): the installer's copy runs the new Setup exe silently;
     the portable exe is swapped for the new one by a small helper once the
     app has quit (renamed, rolled back on failure); a copy unzipped by hand
     gets the release page.
   - Run from source, nothing is checked. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APP_NAME = 'Asciilands Desktop';
const EXE_NAME = APP_NAME + '.exe';
const UNINSTALLER_NAME = `Uninstall ${APP_NAME}.exe`;     // electron-builder's NSIS installer puts it beside the exe
const REPO = 'sickbadassdragon/asciiwraps';
const INDEX_BASE_URL = 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/';
const INDEX_FILE = 'stable.json';
const MAGIC = 'asciiwraps-stable-v1\n';
const CHANNEL = 'stable';
const ASSETS = ['installer', 'portable', 'zip'];
const ASSET_EXT = { installer: '.exe', portable: '.exe', zip: '.zip', code: '.asar' };
// GitHub's own hosts. Release assets are served from github.com, which
// redirects to objects.githubusercontent.com or release-assets.githubusercontent.com.
const ALLOWED_HOSTS = new Set([
  'github.com', 'objects.githubusercontent.com', 'raw.githubusercontent.com', 'release-assets.githubusercontent.com',
]);
const LIMITS = {
  index: 64 * 1024, signature: 1024, notes: 500,
  asset: 1024 * 1024 * 1024,           // one download (a release is ~100-180 MB)
  log: 256 * 1024,                     // update.log before it is rotated
  code: 32 * 1024 * 1024,              // a code update (the app.asar is ~0.3 MB)
  record: 256 * 1024,                  // userData\update\code\current.json, guard.json
};
const FETCH_TIMEOUT_MS = 8000;
const DOWNLOAD_TIMEOUT_MS = 60 * 60 * 1000;
const IDLE_TIMEOUT_MS = 60 * 1000;
const MAX_REDIRECTS = 5;
const SHA256 = /^[0-9a-f]{64}$/;
const TOKEN = /^[0-9a-f]{16}$/;

class UpdateError extends Error {}
const refuse = message => { throw new UpdateError(message); };
const short = s => { s = String(s); return s.length > 80 ? s.slice(0, 77) + '...' : s; };
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
// Electron's fs treats a path ending in .asar as a folder (an archive). The
// stored code updates are .asar files (so that require() can load from
// them), so they are written, read, hashed, renamed and deleted with
// Electron's original-fs, which sees them as plain files. Plain node (the
// tests) has no original-fs; there fs is the same thing.
const rawFs = (() => { try { return require('original-fs'); } catch { return fs; } })();

// ---------------------------------------------------------------- versions and channel
const SEMVER = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const parseVersion = v => {
  const m = typeof v === 'string' && v.length <= 64 ? SEMVER.exec(v) : null;
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] } : null;
};
// Semver order: -1, 0 or 1. Throws for a version that is not x.y.z[-pre].
function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa || !pb) refuse(`"${short(!pa ? a : b)}" is not a version (x.y.z).`);
  for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] > pb.nums[i] ? 1 : -1;
  // A pre-release is lower than its release.
  if (!pa.pre.length || !pb.pre.length) return pa.pre.length === pb.pre.length ? 0 : pa.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i], y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) { if (Number(x) !== Number(y)) return Number(x) > Number(y) ? 1 : -1; continue; }
    if (nx !== ny) return nx ? -1 : 1;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
// A package.json's channel: its "asciiwrapsChannel", or by its major version
// (the modloader line is 1.x and has its own updater).
function channelOf(pkg) {
  if (pkg && (pkg.asciiwrapsChannel === 'stable' || pkg.asciiwrapsChannel === 'experimental')) return pkg.asciiwrapsChannel;
  const v = parseVersion(pkg && pkg.version);
  return v && v.nums[0] === 1 ? 'experimental' : 'stable';
}

// ---------------------------------------------------------------- addresses
// testOrigin: only in a test build (package.json "asciiwrapsUpdateTest",
// which no release build carries): "http://127.0.0.1:<port>", allowed as
// well as GitHub's hosts.
function originOf(url) { try { return new URL(String(url)).origin; } catch { return null; } }
function isTestOrigin(testOrigin) {
  if (!testOrigin) return false;
  let u;
  try { u = new URL(testOrigin); } catch { return false; }
  return u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.origin === testOrigin;
}
// Why an address may not be fetched, or null.
function urlProblem(url, { testOrigin = null } = {}) {
  let u;
  try { u = new URL(String(url)); } catch { return 'it is not an address'; }
  if (isTestOrigin(testOrigin) && u.origin === testOrigin && !u.username && !u.password) return null;
  if (u.protocol !== 'https:') return 'it is not https';
  if (u.username || u.password) return 'it holds a user name or password';
  if (u.port && u.port !== '443') return 'it names a port';
  if (!ALLOWED_HOSTS.has(u.hostname.toLowerCase())) return `its host ${u.hostname} is not one of GitHub's (${[...ALLOWED_HOSTS].join(', ')})`;
  return null;
}
// Why an asset address in the list may not be used, or null: https on
// github.com, a release asset of this repository under the tag v<version>,
// with the asset's file type.
function releaseUrlProblem(url, { version, asset, testOrigin = null } = {}) {
  const why = urlProblem(url, { testOrigin });
  if (why) return why;
  const u = new URL(String(url));
  const test = isTestOrigin(testOrigin) && u.origin === testOrigin;
  if (!test && u.hostname.toLowerCase() !== 'github.com') return 'it is not on github.com';
  if (u.search || u.hash) return 'it has a query or a fragment';
  const parts = u.pathname.split('/');
  const ext = ASSET_EXT[asset] || '.zip';
  if (parts.length !== 7 || parts[0] !== '' || `${parts[1]}/${parts[2]}` !== REPO || parts[3] !== 'releases' || parts[4] !== 'download'
    || !parts[5] || !parts[6] || !parts[6].toLowerCase().endsWith(ext)) return `it is not a ${ext} release asset of ${REPO}`;
  if (version && decodeURIComponent(parts[5]) !== 'v' + version) return `it is not under the release v${version}`;
  return null;
}
const releaseUrl = (version, name) => `https://github.com/${REPO}/releases/download/v${encodeURIComponent(version)}/${encodeURIComponent(name)}`;
const releasePage = version => (parseVersion(version)
  ? `https://github.com/${REPO}/releases/tag/v${version}`
  : `https://github.com/${REPO}/releases`);

// ---------------------------------------------------------------- the list
const message = bytes => Buffer.concat([Buffer.from(MAGIC, 'utf8'), Buffer.from(bytes)]);
function publicKeys(pems) {
  const out = [];
  for (const pem of pems || []) {
    try {
      const key = typeof pem === 'string' ? crypto.createPublicKey(pem) : pem;
      if (key.asymmetricKeyType === 'ed25519') out.push(key);
    } catch {}
  }
  return out;
}
function verifyIndex(bytes, signatureText, keys) {
  const text = String(signatureText || '').trim();
  if (!/^[A-Za-z0-9+/]{86}==$/.test(text)) return false;    // 64 bytes of base64
  const sig = Buffer.from(text, 'base64');
  if (sig.length !== 64) return false;
  return publicKeys(keys).some(key => { try { return crypto.verify(null, message(bytes), key, sig); } catch { return false; } });
}
// The signing script's half (scripts/build-update-index.js); never used by the app.
const signIndex = (bytes, signingKey) => crypto.sign(null, message(bytes), signingKey).toString('base64');
const isSequence = n => Number.isSafeInteger(n) && n >= 1;

function validateAsset(a, name, version, testOrigin) {
  const at = `stable.json, asset "${name}"`;
  if (!a || typeof a !== 'object' || Array.isArray(a)) refuse(`${at} must be an object.`);
  const why = releaseUrlProblem(a.url, { version, asset: name, testOrigin });
  if (why) refuse(`${at}: "url" ${why}.`);
  if (typeof a.sha256 !== 'string' || !SHA256.test(a.sha256)) refuse(`${at}: "sha256" must be 64 lower-case hex digits.`);
  if (!Number.isSafeInteger(a.size) || a.size < 1 || a.size > LIMITS.asset) refuse(`${at}: "size" must be 1 to ${LIMITS.asset} bytes.`);
  return { url: a.url, sha256: a.sha256, size: a.size };
}
// The Electron version a code update needs (process.versions.electron).
const ELECTRON_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,32})?$/;
// "code": the release's app.asar, as its own release asset, and the exact
// Electron version it was built and tested with.
function validateCode(c, version, testOrigin) {
  const at = 'stable.json, "code"';
  if (!c || typeof c !== 'object' || Array.isArray(c)) refuse(`${at} must be an object.`);
  const why = releaseUrlProblem(c.url, { version, asset: 'code', testOrigin });
  if (why) refuse(`${at}: "url" ${why}.`);
  if (typeof c.sha256 !== 'string' || !SHA256.test(c.sha256)) refuse(`${at}: "sha256" must be 64 lower-case hex digits.`);
  if (!Number.isSafeInteger(c.size) || c.size < 1 || c.size > LIMITS.code) refuse(`${at}: "size" must be 1 to ${LIMITS.code} bytes.`);
  if (typeof c.electron !== 'string' || !ELECTRON_VERSION.test(c.electron)) refuse(`${at}: "electron" must be an Electron version (x.y.z).`);
  return { url: c.url, sha256: c.sha256, size: c.size, electron: c.electron };
}

function validateIndex(value, { testOrigin = null } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse('stable.json must be an object.');
  if (value.format !== 1) refuse('stable.json: "format" must be 1.');
  if (value.kind !== 'stable') refuse('stable.json: "kind" must be "stable".');
  if (!isSequence(value.sequence)) refuse('stable.json: "sequence" must be a whole number from 1.');
  if (!parseVersion(value.version)) refuse('stable.json: "version" must be x.y.z.');
  let notes = '';
  if (value.notes !== undefined) {
    if (typeof value.notes !== 'string' || value.notes.length > LIMITS.notes || /[\x00-\x09\x0b-\x1f\x7f]/.test(value.notes)) refuse(`stable.json: "notes" must be text of at most ${LIMITS.notes} characters.`);
    notes = value.notes;
  }
  const a = value.assets;
  if (!a || typeof a !== 'object' || Array.isArray(a)) refuse('stable.json: "assets" must be an object.');
  const assets = {};
  for (const name of Object.keys(a)) {
    if (!ASSETS.includes(name)) refuse(`stable.json: "${short(name)}" is not an asset (${ASSETS.join(', ')}).`);
    assets[name] = validateAsset(a[name], name, value.version, testOrigin);
  }
  const code = value.code === undefined ? null : validateCode(value.code, value.version, testOrigin);
  return { kind: 'stable', sequence: value.sequence, generated: typeof value.generated === 'string' ? value.generated.slice(0, 40) : '', version: value.version, notes, assets, code };
}

const decoder = new TextDecoder('utf-8', { fatal: true });
// The checked list, or throws. Size, signature first, then the contents.
function parseIndex(bytes, signatureText, keys, opts = {}) {
  if (!bytes || !bytes.length || bytes.length > LIMITS.index) refuse(`stable.json is empty or larger than ${LIMITS.index} bytes.`);
  if (!signatureText || String(signatureText).length > LIMITS.signature) refuse('stable.json has no signature.');
  if (!verifyIndex(bytes, signatureText, keys)) refuse('stable.json\'s signature does not verify.');
  let value;
  try { value = JSON.parse(decoder.decode(bytes).replace(/^\uFEFF/, '')); }
  catch (err) { return refuse(`stable.json is not UTF-8 JSON: ${short(err.message)}`); }
  return validateIndex(value, opts);
}

// The highest sequence accepted before, and the bytes it came with
// (dir\state.json: { sequence, sha256 }).
function createState(dir) {
  const file = path.join(dir, 'state.json');
  let state = { sequence: 0, sha256: '' };
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s && isSequence(s.sequence) && typeof s.sha256 === 'string') state = { sequence: s.sequence, sha256: s.sha256 };
  } catch {}
  // A fetched list: the checked list, or throws (a rollback, or the same
  // sequence with other contents).
  function accept(bytes, signatureText, keys, opts) {
    const index = parseIndex(bytes, signatureText, keys, opts);
    const hash = sha256(bytes);
    if (index.sequence < state.sequence) refuse(`stable.json has sequence ${index.sequence}, lower than ${state.sequence} accepted before (an old copy); not used.`);
    if (index.sequence === state.sequence && state.sha256 && state.sha256 !== hash) refuse(`stable.json has the same sequence (${index.sequence}) as the copy accepted before but different contents; not used.`);
    if (index.sequence !== state.sequence || state.sha256 !== hash) {
      state = { sequence: index.sequence, sha256: hash };
      fs.mkdirSync(dir, { recursive: true });
      const temp = file + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
      fs.writeFileSync(temp, JSON.stringify(state, null, 2));
      fs.renameSync(temp, file);
    }
    return index;
  }
  return { accept, sequence: () => state.sequence };
}

// The release to offer, or null: a stable build, a strictly higher version.
function pickUpdate(index, { version, channel }) {
  if (!index || channel !== CHANNEL || !parseVersion(version)) return null;
  return compareVersions(index.version, version) > 0 ? index : null;
}

// ---------------------------------------------------------------- fetching
const FETCH_INIT = (signal, agent) => ({
  method: 'GET', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
  headers: { accept: '*/*', 'user-agent': agent }, signal,
});
// GET with the address rules on every hop; redirects by hand. Returns the
// final response (not a redirect).
async function getFollowing(url, { fetch: doFetch, signal, testOrigin, agent, onHop = () => {} }) {
  let current = String(url);
  for (let hop = 0; ; hop++) {
    const why = urlProblem(current, { testOrigin });
    if (why) refuse(`${short(current)} was not fetched: ${why}.`);
    onHop();
    const res = await doFetch(current, FETCH_INIT(signal, agent));
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (hop >= MAX_REDIRECTS) refuse('Too many redirects.');
      const location = res.headers.get('location');
      if (!location) refuse('A redirect without an address.');
      current = new URL(location, current).href;
      try { await res.body?.cancel(); } catch {}
      continue;
    }
    return { res, url: current };
  }
}

// A small file (the list, its signature): never more than maxBytes. Returns a Buffer.
async function fetchLimited(url, { fetch: doFetch, maxBytes, timeoutMs = FETCH_TIMEOUT_MS, testOrigin = null }) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const { res, url: at } = await getFollowing(url, { fetch: doFetch, signal: ac.signal, testOrigin, agent: 'asciilands-desktop-update' });
    if (!res.ok) refuse(`${short(at)} answered ${res.status}.`);
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) refuse(`${short(at)} is larger than ${maxBytes} bytes.`);
    if (!res.body) return Buffer.from(await res.arrayBuffer());
    const chunks = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { try { await reader.cancel(); } catch {} refuse(`${short(at)} is larger than ${maxBytes} bytes.`); }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } catch (err) {
    if (err instanceof UpdateError) throw err;
    if (ac.signal.aborted) throw new UpdateError(`${short(url)} did not answer within ${Math.round(timeoutMs / 1000)} s.`);
    throw new UpdateError(`${short(url)} could not be fetched: ${err && err.message || err}`);
  } finally { clearTimeout(timer); }
}

// GET url into file (a new file), never more than size bytes, then checks
// the size and sha256. onProgress(received, total). On any failure the file
// is deleted and this throws.
async function downloadToFile(url, file, { fetch: doFetch, size, sha256: want, onProgress = () => {}, timeoutMs = DOWNLOAD_TIMEOUT_MS, idleMs = IDLE_TIMEOUT_MS, testOrigin = null }) {
  if (!Number.isSafeInteger(size) || size < 1 || size > LIMITS.asset) refuse('The download has no usable size.');
  if (typeof want !== 'string' || !SHA256.test(want)) refuse('The download has no usable sha256.');
  const ac = new AbortController();
  let timedOut = '';
  const total = setTimeout(() => { timedOut = 'did not finish in time'; ac.abort(); }, timeoutMs);
  let idle = null;
  const poke = () => { clearTimeout(idle); idle = setTimeout(() => { timedOut = `sent nothing for ${Math.round(idleMs / 1000)} s`; ac.abort(); }, idleMs); };
  let fh = null;
  let created = false;
  try {
    const { res } = await getFollowing(url, { fetch: doFetch, signal: ac.signal, testOrigin, agent: 'asciilands-desktop-update', onHop: poke });
    if (!res.ok) refuse(`The download answered ${res.status}.`);
    const declared = Number(res.headers.get('content-length'));
    if (res.headers.get('content-length') !== null && Number.isFinite(declared) && declared !== size) refuse(`The download is ${declared} bytes, not the ${size} the signed list says.`);
    fh = await fs.promises.open(file, 'wx');
    created = true;
    const hash = crypto.createHash('sha256');
    let received = 0;
    onProgress(0, size);
    const write = async chunk => {
      received += chunk.length;
      if (received > size) refuse(`The download is larger than the ${size} bytes the signed list says.`);
      hash.update(chunk);
      await fh.write(chunk);
      onProgress(received, size);
    };
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      for (;;) {
        poke();
        const { done, value } = await reader.read();
        if (done) break;
        try { await write(Buffer.from(value)); } catch (err) { try { await reader.cancel(); } catch {} throw err; }
      }
    } else await write(Buffer.from(await res.arrayBuffer()));
    await fh.close();
    fh = null;
    if (received !== size) refuse(`The download is ${received} bytes, not the ${size} the signed list says.`);
    if (hash.digest('hex') !== want) refuse('The download\'s sha256 does not match the signed list.');
    return { file, size: received };
  } catch (err) {
    if (fh) { try { await fh.close(); } catch {} }
    if (created) { try { fs.rmSync(file, { force: true }); } catch {} }
    if (err instanceof UpdateError) throw err;
    if (ac.signal.aborted) throw new UpdateError(`The download ${timedOut || 'was stopped'}.`);
    throw new UpdateError(`The download did not work: ${err && err.message || err}`);
  } finally { clearTimeout(total); clearTimeout(idle); }
}

// ---------------------------------------------------------------- how this copy was installed
// { kind, ... }:
//   'source'     run from the project folder (npm start)
//   'portable'   the single-file build: file = the .exe the player saved
//                (electron-builder's portable stub sets PORTABLE_EXECUTABLE_FILE)
//   'installer'  installed by the Setup exe: dir = the install folder (the
//                uninstaller sits beside the app's exe)
//   'folder'     unzipped by hand: dir = the folder
function installKind({ isPackaged, execPath, env = process.env, exists = f => fs.existsSync(f) }) {
  if (!isPackaged) return { kind: 'source' };
  const portable = env.PORTABLE_EXECUTABLE_FILE;
  if (portable) {
    if (path.isAbsolute(portable) && /\.exe$/i.test(portable) && exists(portable)) return { kind: 'portable', file: path.resolve(portable) };
    return { kind: 'folder', dir: path.dirname(execPath), note: 'PORTABLE_EXECUTABLE_FILE names no exe' };
  }
  const dir = path.dirname(execPath);
  if (path.basename(execPath).toLowerCase() === EXE_NAME.toLowerCase() && exists(path.join(dir, UNINSTALLER_NAME))) return { kind: 'installer', dir };
  return { kind: 'folder', dir };
}

// ---------------------------------------------------------------- the portable swap
// Can the app write into dir? (A test file, deleted again.)
function writable(dir) {
  const probe = path.join(dir, '.asciilands-write-test-' + crypto.randomBytes(4).toString('hex'));
  try { fs.writeFileSync(probe, 'x', { flag: 'wx' }); fs.rmSync(probe, { force: true }); return true; }
  catch { try { fs.rmSync(probe, { force: true }); } catch {} return false; }
}
const oldName = (target, token) => `${target}.old-${token}`;
const downloadName = (target, token) => `${target}.download-${token}`;

// The portable swap, run after the app has quit. The portable exe is an
// NSIS stub that unpacks the app to %TEMP%, runs it and waits for it; the
// stub keeps its own file open (without delete sharing) until it exits, so
// the file cannot be renamed while the app runs (found in the end-to-end
// test). So the app downloads and checks the new exe, starts this helper
// (its own exe run as Node: ELECTRON_RUN_AS_NODE) and quits; the helper
//   1. renames target -> target.old-<token>, retrying while the stub still
//      holds it (at most waitMs); if it never can, nothing is changed;
//   2. renames the new exe -> target; if that fails, the old one is put back;
//   3. starts whatever is at target now (the new version, or the old one
//      again, which then says the update did not finish), without
//      ELECTRON_RUN_AS_NODE and the stub's variables.
// Self-contained (only Node's own modules): it is written to a file as
// `(${portableHelper})()` and run from there; the tests run the same text.
// job (the file named last on the command line):
//   { target, newFile, old, startArgs, waitMs, logFile, launcher? (tests only) }
function portableHelper() {
  const fs = require('fs');
  const path = require('path');
  const { spawn } = require('child_process');
  const jobFile = process.argv[process.argv.length - 1];
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  const log = t => { try { fs.appendFileSync(job.logFile, `${new Date().toISOString()}  helper  ${t}\n`); } catch {} };
  const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const okName = f => typeof f === 'string' && path.isAbsolute(f);
  if (!okName(job.target) || !okName(job.newFile) || !okName(job.old)
    || path.dirname(job.newFile) !== path.dirname(job.target) || path.dirname(job.old) !== path.dirname(job.target)) {
    log('the job is not usable; nothing changed');
    return;
  }
  let swapped = false;
  let moved = false;
  let why = '';
  const until = Date.now() + (Number(job.waitMs) || 120000);
  for (;;) {
    try { fs.renameSync(job.target, job.old); moved = true; break; }
    catch (err) {
      why = err.code || err.message;
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(err.code) || Date.now() > until) break;
      sleep(250);
    }
  }
  if (!moved) log(`${job.target} could not be moved aside (${why}); nothing changed`);
  else {
    try { fs.renameSync(job.newFile, job.target); swapped = true; log(`${job.target} is the new version now; the old one is ${path.basename(job.old)}`); }
    catch (err) {
      log(`the new exe could not be put in place (${err.code || err.message})`);
      try { fs.renameSync(job.old, job.target); log('the old exe was put back'); }
      catch (back) { log(`the old exe could not be put back (${back.code || back.message}): it is ${job.old}`); }
    }
  }
  if (!swapped) { try { fs.rmSync(job.newFile, { force: true }); } catch {} }
  const env = { ...process.env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'PORTABLE_EXECUTABLE_FILE', 'PORTABLE_EXECUTABLE_DIR', 'PORTABLE_EXECUTABLE_APP_FILENAME']) delete env[k];
  if (fs.existsSync(job.target)) {
    const args = Array.isArray(job.startArgs) ? job.startArgs.map(String) : [];
    const child = job.launcher
      ? spawn(job.launcher, [job.target, ...args], { detached: true, stdio: 'ignore', env, cwd: path.dirname(job.target) })
      : spawn(job.target, args, { detached: true, stdio: 'ignore', env, cwd: path.dirname(job.target), windowsHide: false });
    child.unref();
    log(`started ${job.target}`);
  } else log(`nothing to start: ${job.target} is missing`);
  try { fs.rmSync(jobFile, { force: true }); } catch {}
}
const PORTABLE_HELPER_SOURCE = `'use strict';\n(${portableHelper.toString()})();\n`;

// The portable stub's unpack folder of an earlier version (pending.json
// oldTemp), removed at the next start only when it is exactly that: a
// folder directly in the temp folder, named like the stub's (letters and
// digits), holding the app's exe, and not this app's own folder.
function oldTempProblem(dir, { tmpdir, execPath }) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) return 'not a folder';
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  if (!same(path.dirname(dir), tmpdir)) return 'not directly in the temp folder';
  if (!/^[0-9A-Za-z]{10,64}$/.test(path.basename(dir))) return 'not named like the portable exe\'s folder';
  if (same(dir, path.dirname(execPath))) return 'this app\'s own folder';
  if (!fs.existsSync(path.join(dir, EXE_NAME))) return `it holds no ${EXE_NAME}`;
  return null;
}

// At start: earlier swaps' old exes and half-finished downloads beside the
// portable exe (only those exact names; an old exe still running, as the
// previous portable stub may be for a moment, is kept for the next start).
function cleanupPortable(target, log = () => {}) {
  const dir = path.dirname(target);
  const base = path.basename(target).toLowerCase();
  const re = /^\.(old|download)-[0-9a-f]{16}$/;
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  let busy = 0;
  for (const name of names) {
    const lower = name.toLowerCase();
    if (!lower.startsWith(base) || !re.test(lower.slice(base.length))) continue;
    try { fs.rmSync(path.join(dir, name), { force: true }); log(`removed ${name}`); }
    catch (err) { busy++; log(`could not remove ${name} yet: ${err.code || err.message}`); }
  }
  return busy;     // how many are still there
}

// ---------------------------------------------------------------- code updates
// A code update is the release's app.asar (package.json, src\,
// optimizations\: everything that is the app's own code), stored in
//   userData\update\code\app-<version>-<token>.asar
// with
//   current.json  { format: 1, version, file, sha256, size, electron,
//                   list: <the signed list's exact bytes, base64>, sig }
//   guard.json    { starting: { version, count } | null,
//                   disabled: [{ version, why, at }] }
// The entry point (boot.js) runs it only when codeForStart says so: the
// list in the record still verifies with the key the shipped app trusts
// and names exactly this file (sha256, size) and this Electron, the version
// is higher than the shipped one and not disabled, and the file on disk has
// that sha256. A file swapped or changed by another program never runs.
//
// The start guard: before the stored code runs, guard.json counts one more
// unfinished start of that version; once its game window has loaded (boot's
// loaded()) the count goes back to 0, and a clean quit before that takes
// its own start back (boot.js). An exception before the window loaded, or
// no window at all after a minute, disables the version at once (boot.js).
// A version found with GUARD_LIMIT unfinished starts in a row (killed or
// crashed natively before its window loaded, twice) is disabled too. A
// disabled version never runs and is never offered as a code update again
// (a full update of it, or a later code update, still can be).
const CODE_DIR = 'code';
const CODE_RECORD = 'current.json';
const CODE_GUARD = 'guard.json';
const CODE_FILE = /^app-([0-9A-Za-z.+-]{1,64})-([0-9a-f]{16})\.asar$/;
const CODE_PART = /^app-[0-9A-Za-z.+-]{1,64}-[0-9a-f]{16}\.asar\.download$/;
const GUARD_LIMIT = 2;
const MAX_DISABLED = 20;
const codeDirOf = userData => path.join(userData, 'update', CODE_DIR);
const codeFileName = (version, token) => `app-${version}-${token}.asar`;

function writeJsonAtomic(file, value) {
  rawFs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    rawFs.writeFileSync(temp, JSON.stringify(value, null, 2));
    rawFs.renameSync(temp, file);
  } catch (err) { try { rawFs.rmSync(temp, { force: true }); } catch {} throw err; }
}
function readJsonLimited(file) {
  const st = rawFs.statSync(file);
  if (!st.isFile() || st.size > LIMITS.record) refuse(`${path.basename(file)} is not a small file.`);
  return JSON.parse(rawFs.readFileSync(file, 'utf8'));
}

// package.json inside an app.asar held in memory (its header, then that
// one file). Throws when the bytes are not an asar with a package.json.
function readAsarPackage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16 || buf.readUInt32LE(0) !== 4) refuse('It is not an app.asar.');
  const headerSize = buf.readUInt32LE(4);
  const jsonLength = buf.readInt32LE(12);
  if (headerSize < 8 || 8 + headerSize > buf.length || jsonLength < 2 || 16 + jsonLength > 8 + headerSize) refuse('Its app.asar header is damaged.');
  let tree;
  try { tree = JSON.parse(buf.toString('utf8', 16, 16 + jsonLength)); } catch { refuse('Its app.asar header is damaged.'); }
  const entry = tree && tree.files && tree.files['package.json'];
  if (!entry || entry.unpacked || !Number.isSafeInteger(entry.size) || !/^\d{1,12}$/.test(String(entry.offset))) refuse('Its app.asar has no package.json.');
  const start = 8 + headerSize + Number(entry.offset);
  if (start + entry.size > buf.length) refuse('Its app.asar is cut short.');
  try { return JSON.parse(buf.toString('utf8', start, start + entry.size)); } catch { return refuse('Its package.json is not JSON.'); }
}

// guard.json, cleaned up: never throws.
function readGuard(dir) {
  const out = { starting: null, disabled: [] };
  let g = null;
  try { g = readJsonLimited(path.join(dir, CODE_GUARD)); } catch { return out; }
  if (!g || typeof g !== 'object') return out;
  const s = g.starting;
  if (s && typeof s === 'object' && parseVersion(s.version) && Number.isSafeInteger(s.count) && s.count >= 0) out.starting = { version: s.version, count: Math.min(s.count, 1000) };
  if (Array.isArray(g.disabled)) {
    for (const d of g.disabled.slice(-MAX_DISABLED)) {
      if (d && typeof d === 'object' && parseVersion(d.version)) out.disabled.push({ version: d.version, why: String(d.why || '').slice(0, 300), at: String(d.at || '').slice(0, 40) });
    }
  }
  return out;
}
const writeGuard = (dir, g) => writeJsonAtomic(path.join(dir, CODE_GUARD), { starting: g.starting, disabled: g.disabled.slice(-MAX_DISABLED) });
const isDisabled = (dir, version) => readGuard(dir).disabled.some(d => d.version === version);
function disableCode(dir, version, why) {
  const g = readGuard(dir);
  if (!g.disabled.some(d => d.version === version)) g.disabled.push({ version, why: String(why).slice(0, 300), at: new Date().toISOString() });
  if (g.starting && g.starting.version === version) g.starting = null;
  writeGuard(dir, g);
}
// The stored code's window loaded: its unfinished starts are back to 0.
function codeStartFinished(dir, version) {
  const g = readGuard(dir);
  if (g.starting && g.starting.version === version) { g.starting = null; writeGuard(dir, g); }
}
// A clean quit before the window loaded (the player closed it early):
// this start is taken back, so it never counts as a failed one.
function codeStartAbandoned(dir, version) {
  const g = readGuard(dir);
  if (g.starting && g.starting.version === version && g.starting.count > 0) {
    g.starting = g.starting.count > 1 ? { version, count: g.starting.count - 1 } : null;
    writeGuard(dir, g);
  }
}

// The stored code update, checked: { use: true, version, file, record } or
// { use: false, reason, stale } (stale: there is a record, and it is of no
// use to this copy any more). Never throws.
//   dir             userData\update\code
//   shippedVersion  the version of the app.asar this copy was installed with
//   electron        process.versions.electron
//   keys            the keys the shipped app trusts (the official one, or a test build's)
//   testOrigin      a test build's local server, else null
//   shippedTest     the shipped app is an updater test build
function chooseCode({ dir, shippedVersion, electron, keys, testOrigin = null, shippedTest = false }) {
  const no = (reason, stale = true) => ({ use: false, reason, stale });
  try {
    const recordFile = path.join(dir, CODE_RECORD);
    if (!rawFs.existsSync(recordFile)) return no('none', false);
    let r;
    try { r = readJsonLimited(recordFile); } catch (err) { return no(`its record cannot be read (${short(err.message)})`); }
    if (!r || typeof r !== 'object' || r.format !== 1) return no('its record is not one this version reads');
    if (typeof r.file !== 'string' || !CODE_FILE.test(r.file) || typeof r.list !== 'string' || typeof r.sig !== 'string') return no('its record is incomplete');
    // The list it came from, exactly as it was signed.
    let list;
    try { list = parseIndex(Buffer.from(r.list, 'base64'), r.sig, keys, { testOrigin }); }
    catch (err) { return no(`its signed list does not verify (${short(err.message)})`); }
    const c = list.code;
    if (!c) return no('its signed list names no code update');
    if (list.version !== r.version || c.sha256 !== r.sha256 || c.size !== r.size || c.electron !== r.electron) return no('its record does not match its signed list');
    if (c.electron !== electron) return no(`it needs Electron ${c.electron}, this copy has ${electron}`);
    if (compareVersions(list.version, shippedVersion) <= 0) return no(`it is ${list.version}, not newer than the shipped ${shippedVersion}`);
    const g = readGuard(dir);
    if (g.disabled.some(d => d.version === list.version)) return no(`${list.version} was disabled by the start guard`);
    const file = path.join(dir, r.file);
    let bytes;
    try {
      const st = rawFs.statSync(file);
      if (!st.isFile() || st.size !== c.size) return no(`its file is ${st.isFile() ? st.size + ' bytes' : 'not a file'}, not the signed ${c.size}`);
      bytes = rawFs.readFileSync(file);
    } catch (err) { return no(`its file cannot be read (${err.code || short(err.message)})`); }
    if (bytes.length !== c.size || sha256(bytes) !== c.sha256) return no('its file does not have the signed sha256');
    let pkg;
    try { pkg = readAsarPackage(bytes); } catch (err) { return no(err.message); }
    if (!pkg || pkg.version !== list.version || channelOf(pkg) !== CHANNEL) return no('its package.json is not the stable line\'s ' + list.version);
    if ((pkg.asciiwrapsUpdateTest !== undefined) !== !!shippedTest) return no(shippedTest ? 'it is not an updater test build' : 'it is an updater test build');
    return { use: true, version: list.version, file, record: r };
  } catch (err) {
    return no(`it could not be checked (${short(err && err.message || err)})`);
  }
}

// At start, before any code runs: chooseCode, then the start guard. The
// result as chooseCode's, plus disabled: true when the guard disabled it
// just now. Never throws.
function codeForStart(opts) {
  const d = chooseCode(opts);
  if (!d.use) return d;
  try {
    const g = readGuard(opts.dir);
    const count = g.starting && g.starting.version === d.version ? g.starting.count : 0;
    if (count >= GUARD_LIMIT) {
      const why = `it did not finish starting ${count} times in a row (closed by force or crashed before its window loaded)`;
      disableCode(opts.dir, d.version, why);
      return { use: false, reason: `${d.version} is disabled now: ${why}`, stale: true, disabled: true, version: d.version };
    }
    g.starting = { version: d.version, count: count + 1 };
    writeGuard(opts.dir, g);
  } catch (err) {
    // Without a working guard it is not risked.
    return { use: false, reason: `the start guard could not be written (${err.code || short(err.message)})`, stale: false };
  }
  return d;
}

// A code update downloaded and checked: stored under its final name, then
// the record (written last, in one rename, so a half-written update is never
// picked up). listBytes/sig: the exact signed list it was offered from.
function storeCode({ dir, downloaded, token, version, code, listBytes, sig }) {
  const name = codeFileName(version, token);
  const file = path.join(dir, name);
  rawFs.renameSync(downloaded, file);
  writeJsonAtomic(path.join(dir, CODE_RECORD), {
    format: 1, version, file: name, sha256: code.sha256, size: code.size, electron: code.electron,
    list: Buffer.from(listBytes).toString('base64'), sig: String(sig).trim(), stored: new Date().toISOString(),
  });
  return file;
}

// At a start of the app (after the window is on its way): code updates
// that are of no use any more. keep: the file the app runs now (boot.js),
// else null. Everything in userData\update\code\ named like a code update
// or a part of one, except keep; the record too when nothing is kept and it
// is stale; disabled versions the shipped one has caught up with. Nothing
// else is touched. Returns the names left that should have gone (busy).
function cleanupCode({ dir, keep = null, recordStale = false, shippedVersion, log = () => {} }) {
  const busy = [];
  let names = [];
  try { names = rawFs.readdirSync(dir); } catch { return busy; }
  const keepName = keep ? path.basename(keep) : null;
  if (!keepName && recordStale && names.includes(CODE_RECORD)) {
    try { rawFs.rmSync(path.join(dir, CODE_RECORD), { force: true }); log(`code: removed the record of a code update this copy does not use (${CODE_RECORD})`); } catch {}
  }
  for (const name of names) {
    if (name === keepName || !(CODE_FILE.test(name) || CODE_PART.test(name) || /^(current|guard)\.json\.[0-9a-f]{8}\.tmp$/.test(name))) continue;
    // The record still names it and it may be used at the next start: kept.
    if (!keepName && !recordStale && CODE_FILE.test(name)) {
      try { if (readJsonLimited(path.join(dir, CODE_RECORD)).file === name) continue; } catch {}
    }
    try { rawFs.rmSync(path.join(dir, name), { force: true }); log(`code: removed ${name}`); }
    catch (err) { busy.push(name); log(`code: could not remove ${name} yet: ${err.code || err.message}`); }
  }
  try {
    const g = readGuard(dir);
    const disabled = g.disabled.filter(d => { try { return compareVersions(d.version, shippedVersion) > 0; } catch { return false; } });
    const starting = keepName ? g.starting : null;
    if (disabled.length !== g.disabled.length || starting !== g.starting) {
      if (disabled.length || starting) writeGuard(dir, { starting, disabled });
      else rawFs.rmSync(path.join(dir, CODE_GUARD), { force: true });
    }
  } catch {}
  return busy;
}

// ---------------------------------------------------------------- starting the app again
// How to start this copy again once it has quit (after a code update, or
// when the start guard falls back to the shipped code):
//   installer and unzipped copies: Electron's app.relaunch() (the same exe
//     and arguments): { how: 'relaunch' }.
//   the portable exe: its stub unpacks the app into a folder in %TEMP% that
//     is the same for the same build, runs it, and deletes that folder once
//     the app has exited. Starting the portable exe again at once would
//     unpack into the folder the old stub is deleting (and a second app
//     process cannot share the profile's locked cookie store). So a small
//     hidden PowerShell waiter (run from System32, not from that folder)
//     waits for the old stub (this app's parent process) to exit, then
//     starts the portable exe again: { how: 'portable', pid }.
//     Two steps, both found in testing: PowerShell started detached (with
//     no console) does not run at all, and a child that is not detached is
//     in Node's job, which ends it when the app exits. So a short-lived
//     launcher (not detached, a hidden console) starts the waiter with
//     CreateNoWindow: that one is outside the job and has a console of its
//     own that is never shown. Values reach it in environment variables,
//     never in the script text.
// Throws UpdateError when it cannot be started.
const RESTART_WAITER = [
  '$ErrorActionPreference = "Stop"',
  '$id = [int]$env:ASCIIWRAPS_RESTART_PID; $exe = $env:ASCIIWRAPS_RESTART_EXE; $argText = $env:ASCIIWRAPS_RESTART_ARGS',
  'Remove-Item Env:ASCIIWRAPS_RESTART_PID, Env:ASCIIWRAPS_RESTART_EXE, Env:ASCIIWRAPS_RESTART_ARGS -ErrorAction SilentlyContinue',
  'try { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p) { [void]$p.WaitForExit(120000) } } catch {}',
  'if ($argText) { Start-Process -FilePath $exe -ArgumentList $argText -WorkingDirectory (Split-Path -Parent $exe) } else { Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) }',
].join('; ');
const RESTART_LAUNCHER = [
  '$ErrorActionPreference = "Stop"',
  '$si = New-Object System.Diagnostics.ProcessStartInfo',
  '$si.FileName = Join-Path $env:SystemRoot "System32\\WindowsPowerShell\\v1.0\\powershell.exe"',
  '$si.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + Buffer.from(RESTART_WAITER, 'utf16le').toString('base64') + '"',
  '$si.UseShellExecute = $false',
  '$si.CreateNoWindow = $true',
  '$w = [System.Diagnostics.Process]::Start($si)',
  '[Console]::Out.Write("asciilands-waiter " + $w.Id)',
].join('; ');
// Windows command-line quoting of one argument (always quoted: the waiter
// hands the text to Start-Process as it is).
function quoteArg(a) {
  return '"' + String(a).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}
async function relaunchApp({ app, install, env = process.env, ppid = process.ppid, args = process.argv.slice(1), spawn = require('child_process').spawn, log = () => {}, timeoutMs = 20000 }) {
  if (!install || install.kind !== 'portable') { app.relaunch(); return { how: 'relaunch' }; }
  if (!path.isAbsolute(install.file) || !/\.exe$/i.test(install.file) || !Number.isSafeInteger(ppid) || ppid <= 0) refuse('The portable exe cannot be started again from here.');
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  const childEnv = { ...env, SystemRoot: root };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'PORTABLE_EXECUTABLE_FILE', 'PORTABLE_EXECUTABLE_DIR', 'PORTABLE_EXECUTABLE_APP_FILENAME']) delete childEnv[k];
  childEnv.ASCIIWRAPS_RESTART_PID = String(ppid);
  childEnv.ASCIIWRAPS_RESTART_EXE = install.file;
  childEnv.ASCIIWRAPS_RESTART_ARGS = args.map(quoteArg).join(' ');
  const ps = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', RESTART_LAUNCHER],
    { env: childEnv, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, cwd: path.dirname(install.file) });
  const waiter = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new UpdateError('The restart helper did not answer.')); }, timeoutMs);
    if (child.stdout) child.stdout.on('data', d => { out += d; });
    child.once('error', err => { clearTimeout(timer); reject(new UpdateError(`The restart helper could not be started: ${err.message}`)); });
    child.once('exit', code => {
      clearTimeout(timer);
      const m = /asciilands-waiter (\d+)/.exec(out);
      if (code === 0 && m) resolve(Number(m[1]));
      else reject(new UpdateError(`The restart helper did not start (exit code ${code}).`));
    });
  });
  log(`restart: a waiter (pid ${waiter}) starts ${install.file} again once the portable exe's stub (pid ${ppid}) has exited`);
  return { how: 'portable', pid: waiter };
}

// ---------------------------------------------------------------- Apps & features
// An installer copy's entry in Settings > Apps (electron-builder's NSIS
// writes HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<app GUID>
// with DisplayName, DisplayVersion and UninstallString = "<install
// folder>\Uninstall Asciilands Desktop.exe" /currentuser). After a code
// update its DisplayVersion is set to the version that runs (and back when
// the shipped code runs again): only that value, only in the entry whose
// UninstallString names this install folder's uninstaller and whose
// DisplayName is the app's. run(cmd, args) -> Promise<stdout>.
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
function parseRegQuery(text) {
  const keys = [];
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) { current = { key: line.trim(), values: {} }; keys.push(current); continue; }
    const m = /^\s+(\S(?:.*?\S)?)\s{4}(REG_\w+)\s{4}(.*)$/.exec(line) || /^\s+(\S(?:.*?\S)?)\s{4}(REG_\w+)\s*$/.exec(line);
    if (m && current) current.values[m[1]] = m[3] === undefined ? '' : m[3];
  }
  return keys;
}
async function syncDisplayVersion({ installDir, version, run, log = () => {} }) {
  if (!parseVersion(version)) refuse('No version.');
  const uninstaller = path.join(installDir, UNINSTALLER_NAME).toLowerCase();
  const all = parseRegQuery(await run('reg', ['query', UNINSTALL_KEY, '/s', '/v', 'UninstallString']));
  const ours = all.filter(k => {
    const s = String(k.values.UninstallString || '').trim().toLowerCase();
    return s === `"${uninstaller}"` || s.startsWith(`"${uninstaller}" `);
  });
  if (ours.length !== 1) { log(`apps entry: ${ours.length ? 'more than one' : 'no'} entry names ${uninstaller}; not changed`); return 'none'; }
  const key = ours[0].key;
  const values = (parseRegQuery(await run('reg', ['query', key]))[0] || { values: {} }).values;
  if (values.DisplayName !== APP_NAME) { log(`apps entry ${key} is not "${APP_NAME}"; not changed`); return 'none'; }
  if (values.DisplayVersion === version) return 'same';
  await run('reg', ['add', key, '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', version, '/f']);
  log(`apps entry: DisplayVersion ${values.DisplayVersion || '(none)'} -> ${version} (${key})`);
  return 'changed';
}

// ---------------------------------------------------------------- the app's side
// options:
//   userData     Electron's userData (the work folder is userData\update)
//   execPath     process.execPath
//   env          process.env
//   version      the running version (package.json)
//   channel      channelOf(package.json)
//   isPackaged   app.isPackaged: run from source, nothing is checked
//   keys         trusted public keys (the official key only)
//   fetch        Node's fetch (mocked in the tests)
//   indexUrl     INDEX_BASE_URL + INDEX_FILE unless a test build
//   testOrigin   only a test build: http://127.0.0.1:<port> allowed too
//   spawn        child_process.spawn (the installer, the portable helper)
//   extraArgs    arguments the new version also gets (e.g. --user-data-dir=...)
//   logFile      update.log (the portable helper writes there too)
//   log          (text) -> void (main.js writes it to update.log)
//   electron     process.versions.electron (a code update needs exactly it)
//   boot         what the entry point did (boot.js, global.asciiwrapsBoot):
//                { shippedVersion, code: { version, file } | null, stale }
//                or null (then stored code updates are left alone)
//   run          (cmd, args) -> Promise<stdout> (reg.exe; mocked in the tests)
// reg.exe and the like: their output, or throws.
function defaultRun(cmd, args) {
  return new Promise((resolve, reject) => {
    require('child_process').execFile(cmd, args, { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}
function create(opts) {
  const {
    userData, execPath, env = process.env, version, channel, isPackaged, keys,
    fetch: doFetch = (...a) => fetch(...a), indexUrl = INDEX_BASE_URL + INDEX_FILE, testOrigin = null,
    spawn = require('child_process').spawn, log = () => {}, timeoutMs = FETCH_TIMEOUT_MS,
    retryMs = [5000, 30000, 120000], extraArgs = [], logFile = null, tmpdir = require('os').tmpdir(),
    electron = null, boot = null, run: runCommand = defaultRun,
  } = opts;
  const dir = path.join(userData, 'update');
  const codeDir = codeDirOf(userData);
  const state = createState(dir);
  const install = installKind({ isPackaged, execPath, env });
  const pendingFile = path.join(dir, 'pending.json');
  let offer = null;
  let offerList = null;           // the offered list's exact bytes and signature (a code update keeps them)
  let running = null;

  // The signed list; resolves to the release to offer, or null. Never throws.
  async function check() {
    if (!isPackaged) { log('not checked (running from source)'); return null; }
    try {
      const [bytes, sig] = await Promise.all([
        fetchLimited(indexUrl, { fetch: doFetch, maxBytes: LIMITS.index, timeoutMs, testOrigin }),
        fetchLimited(indexUrl + '.sig', { fetch: doFetch, maxBytes: LIMITS.signature, timeoutMs, testOrigin }),
      ]);
      const index = state.accept(bytes, sig.toString('utf8'), keys, { testOrigin });
      offer = pickUpdate(index, { version, channel });
      offerList = offer ? { bytes, sig: sig.toString('utf8') } : null;
      if (offer) log(`${offer.version} is available (running ${version}, ${install.kind} copy, list sequence ${index.sequence}${offer.code ? `, code update for Electron ${offer.code.electron}` : ''})`);
      else log(`${version} is the latest (list: ${index.version}, sequence ${index.sequence})`);
      return offer;
    } catch (err) {
      log(`not checked: ${err.message}`);
      return null;
    }
  }

  // What Update does for this copy: 'installer' | 'portable' | 'page' (the
  // release page), with why for 'page'.
  function plan() {
    if (!offer) return { how: 'none' };
    // A code update when the list has one for exactly this Electron and
    // the start guard has not disabled that version; any kind of copy.
    if (offer.code && electron && offer.code.electron === electron && !isDisabled(codeDir, offer.version)) return { how: 'code', size: offer.code.size };
    if (install.kind === 'installer') return offer.assets.installer ? { how: 'installer' } : { how: 'page', why: 'The list names no installer.' };
    if (install.kind === 'portable') {
      if (!offer.assets.portable) return { how: 'page', why: 'The list names no portable exe.' };
      if (!writable(path.dirname(install.file))) return { how: 'page', why: `The app cannot write to the folder the exe is in (${path.dirname(install.file)}).` };
      return { how: 'portable' };
    }
    return { how: 'page', why: 'This copy was unzipped by hand, so it cannot replace itself.' };
  }

  // Update pressed. onProgress(received, total). Returns
  //   { ok: true, how: 'code', run }        stored and recorded; run() notes it (then the caller restarts the app)
  //   { ok: true, how: 'installer', run }   run() starts the installer (then the caller quits)
  //   { ok: true, how: 'portable', run }    run() starts the helper (then the caller quits)
  //   { ok: false, how: 'page', page, why }
  //   { ok: false, error }
  // Never throws.
  function update({ onProgress = () => {} } = {}) {
    if (running) return running;
    running = (async () => {
      const p = plan();
      if (p.how === 'none') return { ok: false, error: 'There is no update to install.' };
      if (p.how === 'page') { log(`update: the release page instead (${p.why})`); return { ok: false, how: 'page', page: releasePage(offer.version), why: p.why }; }
      const token = crypto.randomBytes(8).toString('hex');
      let file = null;
      try {
        fs.mkdirSync(dir, { recursive: true });
        if (p.how === 'code') {
          const c = offer.code;
          rawFs.mkdirSync(codeDir, { recursive: true });
          file = path.join(codeDir, codeFileName(offer.version, token) + '.download');
          log(`update: downloading the code update ${c.url} (${c.size} bytes, Electron ${c.electron})`);
          await downloadToFile(c.url, file, { fetch: doFetch, size: c.size, sha256: c.sha256, onProgress, testOrigin });
          const pkg = readAsarPackage(rawFs.readFileSync(file));
          if (pkg.version !== offer.version || channelOf(pkg) !== CHANNEL) refuse(`The code update is not the stable line's ${offer.version}.`);
          const stored = storeCode({ dir: codeDir, downloaded: file, token, version: offer.version, code: c, listBytes: offerList.bytes, sig: offerList.sig });
          file = null;
          log(`update: ${path.basename(stored)} has the signed size and sha256; stored and recorded`);
          const to = offer.version;
          const run = async () => {
            fs.writeFileSync(pendingFile, JSON.stringify({ from: version, to, how: 'code', token, at: new Date().toISOString() }, null, 2));
          };
          return { ok: true, how: 'code', run, file: stored };
        }
        if (p.how === 'installer') {
          const a = offer.assets.installer;
          file = path.join(dir, `Asciilands-Desktop-Setup-${offer.version}-${token}.exe`);
          log(`update: downloading ${a.url} (${a.size} bytes)`);
          await downloadToFile(a.url, file, { fetch: doFetch, size: a.size, sha256: a.sha256, onProgress, testOrigin });
          log(`update: ${path.basename(file)} has the signed size and sha256`);
          const installer = file;
          const run = () => new Promise((resolve, reject) => {
            fs.writeFileSync(pendingFile, JSON.stringify({ from: version, to: offer.version, how: 'installer', token, file: installer, at: new Date().toISOString() }, null, 2));
            // /S silent (per-user, no admin prompt), --updated: wait for this
            // app to close and keep its data, --force-run: start the new
            // version when done.
            const args = ['/S', '--updated', '--force-run'];
            log(`update: starting the installer: ${installer} ${args.join(' ')}`);
            const child = spawn(installer, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: dir });
            child.once('error', err => { try { fs.rmSync(pendingFile, { force: true }); } catch {} reject(new UpdateError(`The installer could not be started: ${err.message}`)); });
            child.once('spawn', () => { child.unref(); resolve(child.pid); });
          });
          return { ok: true, how: 'installer', run, file };
        }
        // Portable: downloaded beside the exe (same folder, so the swap is
        // two renames), swapped by the helper once the app has quit.
        const a = offer.assets.portable;
        file = downloadName(install.file, token);
        log(`update: downloading ${a.url} (${a.size} bytes) to ${file}`);
        await downloadToFile(a.url, file, { fetch: doFetch, size: a.size, sha256: a.sha256, onProgress, testOrigin });
        log(`update: ${path.basename(file)} has the signed size and sha256`);
        const newFile = file;
        const run = async () => {
          const helperFile = path.join(dir, `portable-helper-${token}.js`);
          const jobFile = path.join(dir, `portable-job-${token}.json`);
          try {
            fs.writeFileSync(helperFile, PORTABLE_HELPER_SOURCE, { flag: 'wx' });
            fs.writeFileSync(jobFile, JSON.stringify({
              target: install.file, newFile, old: oldName(install.file, token), startArgs: extraArgs,
              waitMs: 120000, logFile: logFile || path.join(dir, 'update.log'),
            }, null, 2), { flag: 'wx' });
            const env2 = { ...env, ELECTRON_RUN_AS_NODE: '1' };
            // This exe must run as Node (a build with the RunAsNode fuse off
            // could not): checked before the app quits.
            await new Promise((resolve, reject) => {
              const probe = spawn(execPath, ['-e', 'process.stdout.write("asciilands-helper-ok")'], { env: env2, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], cwd: dir });
              let out = '';
              const timer = setTimeout(() => { try { probe.kill(); } catch {} reject(new UpdateError('The update helper did not answer.')); }, 30000);
              probe.stdout.on('data', d => { out += d; });
              probe.on('error', err => { clearTimeout(timer); reject(new UpdateError(`The update helper could not be started: ${err.message}`)); });
              probe.on('exit', () => { clearTimeout(timer); out.includes('asciilands-helper-ok') ? resolve() : reject(new UpdateError('The update helper cannot run.')); });
            });
            fs.writeFileSync(pendingFile, JSON.stringify({ from: version, to: offer.version, how: 'portable', token, oldTemp: path.dirname(execPath), at: new Date().toISOString() }, null, 2));
            // cwd: the work folder, so the helper holds nothing in the stub's temp folder.
            const child = spawn(execPath, [helperFile, jobFile], { env: env2, detached: true, stdio: 'ignore', windowsHide: true, cwd: dir });
            await new Promise((resolve, reject) => {
              child.once('error', err => reject(new UpdateError(`The update helper could not be started: ${err.message}`)));
              child.once('spawn', resolve);
            });
            child.unref();
            log(`update: the helper runs (pid ${child.pid}); it swaps ${path.basename(install.file)} once the app has quit`);
          } catch (err) {
            for (const f of [helperFile, jobFile, newFile, pendingFile]) { try { fs.rmSync(f, { force: true }); } catch {} }
            log('update: failed: ' + (err && err.stack || err));
            throw err instanceof UpdateError ? err : new UpdateError(`The update helper could not be started: ${err && err.message || err}`);
          }
        };
        return { ok: true, how: 'portable', run, file };
      } catch (err) {
        if (file) { try { fs.rmSync(file, { force: true }); } catch {} }
        const text = err instanceof UpdateError ? err.message : `Something went wrong: ${err && err.message || err}`;
        log('update: failed: ' + (err && err.stack || err));
        return { ok: false, error: text };
      }
    })().finally(() => { running = null; });
    return running;
  }

  // At start: did the last update arrive? Returns null, or
  // { ok: true, from, to } / { ok: false, from, to } (the old version still
  // runs: the installer did not finish). Then leftovers are removed.
  function started() {
    let result = null;
    let pending = null;
    try { pending = JSON.parse(fs.readFileSync(pendingFile, 'utf8')); } catch {}
    if (pending && parseVersion(pending.to)) {
      let cmp = 0;
      try { cmp = compareVersions(version, pending.to); } catch {}
      result = { ok: cmp >= 0, from: String(pending.from), to: pending.to, how: pending.how };
      // A code update that did not run: why (the entry point's reason).
      if (!result.ok && pending.how === 'code' && boot && !boot.code && boot.reason) result.why = boot.reason;
      log(result.ok ? `update: started as ${version} after the update from ${pending.from}` : `update: still ${version}: the update to ${pending.to} did not arrive${result.why ? ` (the code update: ${result.why})` : ''}`);
      try { fs.rmSync(pendingFile, { force: true }); } catch {}
      if (pending.how === 'portable' && pending.oldTemp && isPackaged) removeOldTemp(pending.oldTemp);
    }
    if (isPackaged) cleanup();
    if (isPackaged && boot && parseVersion(boot.shippedVersion)) {
      cleanupCode({ dir: codeDir, keep: boot.code ? boot.code.file : null, recordStale: !!boot.stale, shippedVersion: boot.shippedVersion, log });
    }
    return result;
  }
  // An installer copy's Apps & features entry shows the version that runs
  // (a code update changes it; the shipped code running again changes it
  // back). Resolves to 'changed' | 'same' | 'none' | 'skipped'; never throws.
  async function syncAppsEntry() {
    if (!isPackaged || install.kind !== 'installer' || process.platform !== 'win32') return 'skipped';
    try { return await syncDisplayVersion({ installDir: install.dir, version, run: runCommand, log }); }
    catch (err) { log(`apps entry: not changed: ${err && err.message || err}`); return 'none'; }
  }
  // The old portable stub's unpack folder: the stub could not delete all of
  // it while the helper ran from it. Tried again a little later if busy.
  function removeOldTemp(folder, attempt = 0) {
    const why = oldTempProblem(folder, { tmpdir, execPath });
    if (why) { if (attempt === 0) log(`update: the old version's temp folder is kept (${why}): ${folder}`); return; }
    try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 2 }); log(`update: removed the old version's temp folder ${folder}`); }
    catch (err) {
      if (attempt < retryMs.length) { const t = setTimeout(() => removeOldTemp(folder, attempt + 1), retryMs[attempt]); if (t.unref) t.unref(); }
      else log(`update: could not remove ${folder}: ${err.code || err.message}`);
    }
  }
  // Earlier downloaded installers. Right after an update the installer that
  // started this app may still be closing (its file in use), so what cannot
  // be removed yet is tried again a little later (retryMs), then at the next start.
  function cleanup(attempt = 0) {
    let busy = install.kind === 'portable' ? cleanupPortable(install.file, t => log(t)) : 0;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (/^portable-(helper-[0-9a-f]{16}\.js|job-[0-9a-f]{16}\.json)$/.test(name)) { try { fs.rmSync(path.join(dir, name), { force: true }); } catch {} continue; }
        if (/^Asciilands-Desktop-Setup-.+-[0-9a-f]{16}\.exe$/.test(name)) {
          try { fs.rmSync(path.join(dir, name), { force: true }); log(`removed ${name}`); }
          catch (err) { busy++; if (attempt === retryMs.length) log(`could not remove ${name} yet: ${err.code || err.message}`); }
        }
      }
    } catch {}
    if (busy && attempt < retryMs.length) {
      const t = setTimeout(() => cleanup(attempt + 1), retryMs[attempt]);
      if (t.unref) t.unref();
    }
  }

  return {
    check, update, started, plan, syncAppsEntry,
    install: () => ({ ...install }),
    // Starts this copy again once it quits (relaunchApp): after a code update.
    relaunch: app => relaunchApp({ app, install, env, spawn, args: process.argv.slice(1), log }),
    offer: () => offer,
    releasePage: () => releasePage(offer ? offer.version : null),
  };
}

module.exports = {
  APP_NAME, EXE_NAME, UNINSTALLER_NAME, REPO, INDEX_BASE_URL, INDEX_FILE, MAGIC, CHANNEL, ASSETS, ALLOWED_HOSTS, LIMITS, UpdateError,
  parseVersion, compareVersions, channelOf, urlProblem, releaseUrlProblem, releaseUrl, releasePage, isTestOrigin, originOf,
  message, verifyIndex, signIndex, validateIndex, parseIndex, createState, pickUpdate,
  fetchLimited, downloadToFile, installKind, writable, portableHelper, PORTABLE_HELPER_SOURCE, oldTempProblem, cleanupPortable, create,
  CODE_DIR, CODE_RECORD, CODE_GUARD, GUARD_LIMIT, ELECTRON_VERSION, validateCode, codeDirOf, codeFileName, readAsarPackage, readGuard,
  disableCode, isDisabled, codeStartFinished, codeStartAbandoned, chooseCode, codeForStart, storeCode, cleanupCode,
  relaunchApp, quoteArg, RESTART_WAITER, RESTART_LAUNCHER, UNINSTALL_KEY, parseRegQuery, syncDisplayVersion,
};
