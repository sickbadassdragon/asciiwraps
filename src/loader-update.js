'use strict';
/* The loader's own updates: a signed list of the latest release on each
   channel, a check at launch, and the Update button on the launcher's home
   screen. Kept free of Electron (main.js passes in what it needs), so
   scripts/loader-update-tests.js checks it with plain node, a mocked fetch
   and temporary folders. How it works and how to publish an update:
   docs/app/updates.md.

   The list: index\loader.json in the GitHub repository (beside the mod
   index, fetched from the same INDEX_BASE_URL), with loader.json.sig:
     { format: 1, kind: "loader", sequence, generated?,
       channels: { experimental: { version, url, sha256, size, notes?,
                                   code?: { url, sha256, size, electron, themes },
                                   installer?: { url, sha256, size },
                                   portable?: { url, sha256, size } },
                   stable:       { ... } } }
   signed (base64 Ed25519, the official mod key) over
     "asciiwraps-loader-v1\n" + the file's exact bytes
   A different label from the mod index's ("asciiwraps-index-v1\n" + kind),
   so a signature on one can never pass for the other. "url" is the zip;
   released 1.3.4 reads only that and ignores "code", "installer" and
   "portable".

   Why these rules:
   - The list is used only when its signature verifies with the official key
     and its sequence is not lower than the highest accepted before
     (userData\loader-update\state.json); the same sequence only with the
     same bytes. An old list served again can never bring back an old
     release.
   - A release is offered only on the app's own channel (package.json
     "asciiwrapsChannel"; without it, 1.x is experimental and anything else
     stable) and only when its version is higher than the running one
     (semver), so the experimental (1.x) and stable (2.x) lines never update
     into each other.
   - Every url must be a release asset of this repository on github.com
     (https, no port, no user name); redirects are followed by hand and each
     hop must stay on GitHub's own hosts (mod-index.js ALLOWED_HOSTS).
   - Nothing is downloaded until the player presses Update. A download goes
     into userData\loader-update\ and must have exactly the signed size and
     sha256, or it is deleted.
   - A code update (the release's app.asar, a few MB) is chosen when its
     "electron" is exactly the running Electron, its "themes" matches this
     copy's resources\themes (those are outside app.asar), and the start
     guard has not disabled that version. It is stored in
     userData\loader-update\code\ with a record that keeps the signed list it
     came from, and the app restarts. The entry point (boot.js) checks it
     again at every start before running it (codeForStart). Any copy can
     take one.
   - Otherwise (a full update) an installed copy runs the new Setup exe
     silently. A portable copy downloads the new exe beside its own, and a
     helper (its exe run as Node) swaps the two once the app has quit. A zip
     copy swaps its own files: the zip is unpacked with the
     app's own zip reader (pack-install.js: names that are absolute, climb
     out with "..", have a drive letter or a backslash are refused), each
     entry checked against its size and CRC; it must hold exactly one
     "Asciilands Desktop\" folder with the exe and
     resources\shipped-files.json listing exactly the files in it, and its
     package.json (in app.asar) must have the version the list names and the
     same channel. loader-update-helper.js does the swap after the app has
     quit: the staged new exe runs it as Node (ELECTRON_RUN_AS_NODE). It
     moves only the files the old shipped-files.json lists to a backup
     folder, copies the new ones in, starts the new exe and waits for it to
     say it started; on any failure it puts everything back and starts the
     old exe. Files that are not in shipped-files.json are never touched.
   - Run from source, nothing is checked. */
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
// In Electron, the plain fs treats app.asar as a folder: the real file is
// read, written and moved through original-fs.
const fs = (() => { try { return process.versions.electron ? require('original-fs') : require('fs'); } catch { return require('fs'); } })();
// The app's own files (this helper's source) are inside app.asar in a packaged
// app: only Electron's asar-aware fs can read them (original-fs cannot).
const appFs = require('fs');
const fsp = fs.promises;
const modIndex = require('./mod-index.js');
const format = require('./scriptmod-format.js');
const zip = require('./pack-install.js');
const { shippedEntryProblem } = require('./uninstall-plan.js');

const APP_NAME = 'Asciilands Desktop';      // the internal name (app-name.js has the one players read)
const EXE_NAME = APP_NAME + '.exe';
const UNINSTALLER_NAME = `Uninstall ${APP_NAME}.exe`;   // the Setup exe's copy has it beside the exe
const SHIPPED = 'resources/shipped-files.json';
const ASAR = 'resources/app.asar';
const REPO = 'sickbadassdragon/asciiwraps';
const INDEX_FILE = 'loader.json';
const MAGIC = 'asciiwraps-loader-v1\n';
const CHANNELS = ['experimental', 'stable'];
const LIMITS = {
  index: 64 * 1024, signature: 1024, notes: 500,
  zip: 1024 * 1024 * 1024,              // the download (a release is ~180 MB)
  unpacked: 2 * 1024 * 1024 * 1024,     // everything in it, unpacked
  asarHeader: 32 * 1024 * 1024, packageJson: 64 * 1024,
  code: 32 * 1024 * 1024,              // a code update (the app.asar is a few MB)
  record: 256 * 1024,                  // code\current.json, guard.json
};
const DOWNLOAD_TIMEOUT_MS = 60 * 60 * 1000;   // the whole download
const IDLE_TIMEOUT_MS = 60 * 1000;            // no data for this long
const SHA256 = /^[0-9a-f]{64}$/;
const TOKEN = /^[0-9a-f]{16}$/;
const BACKUP_PREFIX = '_update-backup-';
const INSTALLER_DOWNLOAD = /^Asciiwraps-Modloader-Setup-.+-[0-9a-f]{16}\.exe$/;
const PORTABLE_WORK = /^portable-(helper-[0-9a-f]{16}\.js|job-[0-9a-f]{16}\.json)$/;

class UpdateError extends Error {}
const refuse = message => { throw new UpdateError(message); };
const short = s => { s = String(s); return s.length > 80 ? s.slice(0, 77) + '...' : s; };

// ---------------------------------------------------------------- versions and channels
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
// (the experimental line is 1.x; releases before the field existed).
function channelOf(pkg) {
  if (pkg && CHANNELS.includes(pkg.asciiwrapsChannel)) return pkg.asciiwrapsChannel;
  const v = parseVersion(pkg && pkg.version);
  return v && v.nums[0] === 1 ? 'experimental' : 'stable';
}

// ---------------------------------------------------------------- addresses
// Why a release address may not be used, or null: https on github.com, a
// release asset of this repository, of the given file type (and, with a
// version, under its release v<version>).
function releaseUrlProblem(url, { ext = '.zip', version = null } = {}) {
  const why = modIndex.urlProblem(url);
  if (why) return why;
  const u = new URL(String(url));
  if (u.hostname.toLowerCase() !== 'github.com') return 'it is not on github.com';
  if (u.search || u.hash) return 'it has a query or a fragment';
  const parts = u.pathname.split('/');
  if (parts.length !== 7 || parts[0] !== '' || `${parts[1]}/${parts[2]}` !== REPO || parts[3] !== 'releases' || parts[4] !== 'download'
    || !parts[5] || !parts[6] || !parts[6].toLowerCase().endsWith(ext)) return `it is not a ${ext} release asset of ${REPO}`;
  if (version && parts[5] !== 'v' + encodeURIComponent(version)) return `it is not under the release v${version}`;
  return null;
}
const releaseUrl = (version, name) => `https://github.com/${REPO}/releases/download/v${encodeURIComponent(version)}/${encodeURIComponent(name)}`;
const releasePage = version => (parseVersion(version)
  ? `https://github.com/${REPO}/releases/tag/v${version}`
  : `https://github.com/${REPO}/releases`);

// ---------------------------------------------------------------- the list
const message = bytes => Buffer.concat([Buffer.from(MAGIC, 'utf8'), Buffer.from(bytes)]);
const signIndex = (bytes, privateKey) => format.sign(message(bytes), privateKey);
const verifyIndex = (bytes, signatureText, keys) => format.verifySignature(message(bytes), signatureText, keys);
const isSequence = n => Number.isSafeInteger(n) && n >= 1;

// The Electron version a code update needs (process.versions.electron).
const ELECTRON_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,32})?$/;
// A release asset beside the zip ("code", "installer" or "portable"): { url, sha256, size }.
function validateAsset(a, at, { ext, version, max }) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) refuse(`${at} must be an object.`);
  const why = releaseUrlProblem(a.url, { ext, version });
  if (why) refuse(`${at}: "url" ${why}.`);
  if (typeof a.sha256 !== 'string' || !SHA256.test(a.sha256)) refuse(`${at}: "sha256" must be 64 lower-case hex digits.`);
  if (!Number.isSafeInteger(a.size) || a.size < 1 || a.size > max) refuse(`${at}: "size" must be 1 to ${max} bytes.`);
  return { url: a.url, sha256: a.sha256, size: a.size };
}

function validateEntry(e, channel) {
  const at = `loader.json, channel "${channel}"`;
  if (!e || typeof e !== 'object' || Array.isArray(e)) refuse(`${at} must be an object.`);
  if (!parseVersion(e.version)) refuse(`${at}: "version" must be x.y.z.`);
  const why = releaseUrlProblem(e.url);
  if (why) refuse(`${at}: "url" ${why}.`);
  if (typeof e.sha256 !== 'string' || !SHA256.test(e.sha256)) refuse(`${at}: "sha256" must be 64 lower-case hex digits.`);
  if (!Number.isSafeInteger(e.size) || e.size < 1 || e.size > LIMITS.zip) refuse(`${at}: "size" must be 1 to ${LIMITS.zip} bytes.`);
  let notes = '';
  if (e.notes !== undefined) {
    if (typeof e.notes !== 'string' || e.notes.length > LIMITS.notes || /[\x00-\x09\x0b-\x1f\x7f]/.test(e.notes)) refuse(`${at}: "notes" must be text of at most ${LIMITS.notes} characters.`);
    notes = e.notes;
  }
  let code = null;
  if (e.code !== undefined) {
    code = validateAsset(e.code, `${at}, "code"`, { ext: '.asar', version: e.version, max: LIMITS.code });
    if (typeof e.code.electron !== 'string' || !ELECTRON_VERSION.test(e.code.electron)) refuse(`${at}, "code": "electron" must be an Electron version (x.y.z).`);
    if (typeof e.code.themes !== 'string' || !SHA256.test(e.code.themes)) refuse(`${at}, "code": "themes" must be 64 lower-case hex digits.`);
    Object.assign(code, { electron: e.code.electron, themes: e.code.themes });
  }
  const exe = k => (e[k] === undefined ? null : validateAsset(e[k], `${at}, "${k}"`, { ext: '.exe', version: e.version, max: LIMITS.zip }));
  return { version: e.version, url: e.url, sha256: e.sha256, size: e.size, notes, code, installer: exe('installer'), portable: exe('portable') };
}

function validateIndex(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse('loader.json must be an object.');
  if (value.format !== 1) refuse('loader.json: "format" must be 1.');
  if (value.kind !== 'loader') refuse('loader.json: "kind" must be "loader".');
  if (!isSequence(value.sequence)) refuse('loader.json: "sequence" must be a whole number from 1.');
  const ch = value.channels;
  if (!ch || typeof ch !== 'object' || Array.isArray(ch)) refuse('loader.json: "channels" must be an object.');
  const channels = {};
  for (const name of Object.keys(ch)) {
    if (!CHANNELS.includes(name)) refuse(`loader.json: "${short(name)}" is not a channel (${CHANNELS.join(', ')}).`);
    channels[name] = validateEntry(ch[name], name);
  }
  return { kind: 'loader', sequence: value.sequence, generated: typeof value.generated === 'string' ? value.generated.slice(0, 40) : '', channels };
}

const decoder = new TextDecoder('utf-8', { fatal: true });
// The checked list, or throws. Size, signature first, then the contents.
function parseIndex(bytes, signatureText, keys) {
  if (!bytes || bytes.length > LIMITS.index) refuse(`loader.json is larger than ${LIMITS.index} bytes.`);
  if (!signatureText || String(signatureText).length > LIMITS.signature) refuse('loader.json has no signature.');
  if (!verifyIndex(bytes, signatureText, keys)) refuse('loader.json\'s signature does not verify.');
  let value;
  try { value = JSON.parse(decoder.decode(bytes).replace(/^﻿/, '')); }
  catch (err) { return refuse(`loader.json is not UTF-8 JSON: ${short(err.message)}`); }
  return validateIndex(value);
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
  function accept(bytes, signatureText, keys) {
    const index = parseIndex(bytes, signatureText, keys);
    const hash = format.sha256(bytes);
    if (index.sequence < state.sequence) refuse(`loader.json has sequence ${index.sequence}, lower than ${state.sequence} accepted before (an old copy); not used.`);
    if (index.sequence === state.sequence && state.sha256 && state.sha256 !== hash) refuse(`loader.json has the same sequence (${index.sequence}) as the copy accepted before but different contents; not used.`);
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

// The release to offer, or null: the app's own channel, a higher version.
function pickUpdate(index, { version, channel }) {
  if (!index || !CHANNELS.includes(channel) || !parseVersion(version)) return null;
  const e = index.channels[channel];
  if (!e) return null;
  return compareVersions(e.version, version) > 0 ? e : null;
}

// ---------------------------------------------------------------- download
// GET url into file (a new file) with the mod index's rules (https, GitHub's
// hosts on every hop, no cookies), never more than expect.size bytes, then
// checks the size and sha256. onProgress(received, total). On any failure
// the file is deleted and this throws.
async function downloadToFile(url, file, { fetch: doFetch, size, sha256, onProgress = () => {}, timeoutMs = DOWNLOAD_TIMEOUT_MS, idleMs = IDLE_TIMEOUT_MS, maxRedirects = 5 }) {
  if (!Number.isSafeInteger(size) || size < 1 || size > LIMITS.zip) refuse('The download has no usable size.');
  const ac = new AbortController();
  let timedOut = '';
  const total = setTimeout(() => { timedOut = 'did not finish in time'; ac.abort(); }, timeoutMs);
  let idle = null;
  const poke = () => { clearTimeout(idle); idle = setTimeout(() => { timedOut = `sent nothing for ${Math.round(idleMs / 1000)} s`; ac.abort(); }, idleMs); };
  let fh = null;
  try {
    let current = String(url);
    let res;
    for (let hop = 0; ; hop++) {
      const why = modIndex.urlProblem(current);
      if (why) refuse(`${short(current)} was not fetched: ${why}.`);
      poke();
      res = await doFetch(current, {
        method: 'GET', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { accept: '*/*', 'user-agent': 'asciiwraps-loader-update' }, signal: ac.signal,
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        if (hop >= maxRedirects) refuse('Too many redirects.');
        const location = res.headers.get('location');
        if (!location) refuse('A redirect without an address.');
        current = new URL(location, current).href;
        try { await res.body?.cancel(); } catch {}
        continue;
      }
      break;
    }
    if (!res.ok) refuse(`The download answered ${res.status}.`);
    const declared = Number(res.headers.get('content-length'));
    if (res.headers.get('content-length') !== null && Number.isFinite(declared) && declared !== size) refuse(`The download is ${declared} bytes, not the ${size} the signed list says.`);
    fh = await fsp.open(file, 'wx');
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
    if (hash.digest('hex') !== sha256) refuse('The download\'s sha256 does not match the signed list.');
    return { file, size: received };
  } catch (err) {
    if (fh) { try { await fh.close(); } catch {} }
    try { fs.rmSync(file, { force: true }); } catch {}
    if (err instanceof UpdateError || err instanceof modIndex.IndexError) throw new UpdateError(err.message);
    if (ac.signal.aborted) throw new UpdateError(`The download ${timedOut || 'was stopped'}.`);
    throw new UpdateError(`The download did not work: ${err && err.message || err}`);
  } finally { clearTimeout(total); clearTimeout(idle); }
}

// ---------------------------------------------------------------- the zip
const crc32 = (() => {
  if (typeof zlib.crc32 === 'function') return (buf, prev = 0) => zlib.crc32(buf, prev) >>> 0;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return (buf, prev = 0) => { let c = (prev ^ 0xffffffff) >>> 0; for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
})();

async function readAt(fh, length, position) {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done);
    if (!bytesRead) refuse('The zip file is damaged (it ends too soon).');
    done += bytesRead;
  }
  return buf;
}

// One entry, streamed into outFile (a new file): never more than its declared
// size, and its CRC checked.
async function extractEntry(fh, zipFile, entry, fileSize, outFile) {
  const head = await readAt(fh, 30, entry.localOffset);
  if (head.readUInt32LE(0) !== 0x04034b50) refuse(`The zip file is damaged ("${short(entry.name)}" is not where its index says).`);
  const nameLength = head.readUInt16LE(26);
  const extraLength = head.readUInt16LE(28);
  if (!(await readAt(fh, nameLength, entry.localOffset + 30)).equals(entry.nameBytes)) refuse(`The zip file is damaged ("${short(entry.name)}" has two names).`);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  if (start + entry.compSize > fileSize) refuse(`The zip file is damaged ("${short(entry.name)}" ends past the end of the file).`);
  if (entry.method === 0 && entry.compSize !== entry.size) refuse(`The zip file is damaged ("${short(entry.name)}" has the wrong size).`);
  let crc = 0, out = 0;
  const check = new Transform({
    transform(chunk, _enc, done) {
      out += chunk.length;
      if (out > entry.size) return done(new UpdateError(`"${short(entry.name)}" unpacks to more than the zip declares.`));
      crc = crc32(chunk, crc);
      done(null, chunk);
    },
  });
  const stages = [];
  if (entry.compSize) stages.push(fs.createReadStream(zipFile, { start, end: start + entry.compSize - 1 }));
  else stages.push(require('stream').Readable.from([]));
  if (entry.method === 8) stages.push(zlib.createInflateRaw());
  stages.push(check, fs.createWriteStream(outFile, { flags: 'wx' }));
  try { await pipeline(...stages); }
  catch (err) {
    if (err instanceof UpdateError) throw err;
    refuse(`The zip file is damaged ("${short(entry.name)}" could not be unpacked: ${short(err.message)}).`);
  }
  if (out !== entry.size) refuse(`"${short(entry.name)}" does not unpack to the size the zip declares.`);
  if (crc !== entry.crc) refuse(`The zip file is damaged ("${short(entry.name)}" fails its checksum).`);
}

// Reads and checks a shipped-files.json's text: { files, dirs } (relative,
// "/"), or throws.
function parseShipped(text, what) {
  let list;
  try { list = JSON.parse(String(text).replace(/^﻿/, '')); } catch { return refuse(`${what} is not valid JSON.`); }
  if (!list || list.version !== 1 || list.app !== APP_NAME || !Array.isArray(list.files) || !Array.isArray(list.dirs)) refuse(`${what} is not ${APP_NAME}'s file list.`);
  for (const rel of [...list.files, ...list.dirs]) {
    const problem = shippedEntryProblem(rel);
    if (problem) refuse(`${what} lists "${short(rel)}", which is ${problem}.`);
    if (rel.split('/')[0].toLowerCase().startsWith(BACKUP_PREFIX)) refuse(`${what} lists "${short(rel)}", a name the updater keeps for itself.`);
  }
  return { files: list.files.slice(), dirs: list.dirs.slice() };
}

// Unpacks the release zip into dest (a new folder): only entries under the
// one top folder "Asciilands Desktop/". Returns { appDir, shipped }.
async function extractAppZip(zipFile, dest) {
  const fh = await fsp.open(zipFile, 'r');
  try {
    let index;
    try { index = await zip.readZipIndex(fh); }
    catch (err) { return refuse(`The download is not a zip the app reads: ${err.message}`); }
    const { entries, fileSize } = index;
    const top = APP_NAME + '/';
    const files = [];
    const dirs = [];
    const seen = new Set();
    let total = 0;
    for (const e of entries) {
      if (e.name === APP_NAME && e.dir) continue;
      if (!e.name.startsWith(top)) refuse(`The zip holds "${short(e.name)}", outside the "${APP_NAME}" folder.`);
      const rel = e.name.slice(top.length);
      const key = rel.toLowerCase();
      if (seen.has(key)) refuse(`The zip holds "${short(e.name)}" twice.`);
      seen.add(key);
      if (e.dir) { dirs.push(rel); continue; }
      total += e.size;
      if (total > LIMITS.unpacked) refuse(`The zip unpacks to more than ${LIMITS.unpacked} bytes.`);
      files.push({ rel, entry: e });
    }
    const shippedEntry = files.find(f => f.rel === SHIPPED);
    if (!shippedEntry) refuse(`The zip has no "${APP_NAME}/${SHIPPED}".`);
    if (!files.some(f => f.rel === EXE_NAME)) refuse(`The zip has no "${APP_NAME}/${EXE_NAME}".`);
    if (!files.some(f => f.rel === ASAR)) refuse(`The zip has no "${APP_NAME}/${ASAR}".`);
    if (shippedEntry.entry.size > 4 * 1024 * 1024) refuse('Its shipped-files.json is too large.');
    const shipped = parseShipped((await zip.entryData(fh, shippedEntry.entry, fileSize)).toString('utf8'), 'Its shipped-files.json');
    // The list and the zip must agree, file for file.
    const listed = new Set(shipped.files.map(f => f.toLowerCase()));
    for (const f of files) if (!listed.has(f.rel.toLowerCase())) refuse(`The zip holds "${short(f.rel)}", which its shipped-files.json does not list.`);
    const inZip = new Set(files.map(f => f.rel.toLowerCase()));
    for (const f of shipped.files) if (!inZip.has(f.toLowerCase())) refuse(`Its shipped-files.json lists "${short(f)}", which is not in the zip.`);
    await fsp.mkdir(dest, { recursive: false });
    const appDir = path.join(dest, APP_NAME);
    await fsp.mkdir(appDir);
    for (const d of [...dirs, ...shipped.dirs]) await fsp.mkdir(path.join(appDir, ...d.split('/')), { recursive: true });
    for (const f of files) {
      const out = path.join(appDir, ...f.rel.split('/'));
      await fsp.mkdir(path.dirname(out), { recursive: true });
      await extractEntry(fh, zipFile, f.entry, fileSize, out);
    }
    return { appDir, shipped };
  } finally { await fh.close(); }
}

// package.json from an app.asar (the archive's header, then that one file).
function readAsarPackage(asarFile) {
  const fd = fs.openSync(asarFile, 'r');
  try {
    const { size: fileSize } = fs.fstatSync(fd);
    const read = (length, position) => {
      if (position + length > fileSize) refuse('app.asar is damaged (it ends too soon).');
      const buf = Buffer.alloc(length);
      let done = 0;
      while (done < length) { const n = fs.readSync(fd, buf, done, length - done, position + done); if (!n) refuse('app.asar is damaged.'); done += n; }
      return buf;
    };
    const pre = read(8, 0);
    const headerSize = pre.readUInt32LE(4);
    if (pre.readUInt32LE(0) !== 4 || headerSize < 8 || headerSize > LIMITS.asarHeader) refuse('app.asar is not an archive the app reads.');
    const header = read(headerSize, 8);
    const length = header.readInt32LE(4);
    if (length < 2 || 8 + length > headerSize) refuse('app.asar is not an archive the app reads.');
    let tree;
    try { tree = JSON.parse(header.toString('utf8', 8, 8 + length)); } catch { return refuse('app.asar\'s header is not readable.'); }
    const entry = tree && tree.files && tree.files['package.json'];
    if (!entry || entry.unpacked || !Number.isSafeInteger(entry.size) || entry.size > LIMITS.packageJson) refuse('app.asar has no package.json.');
    const offset = Number(entry.offset);
    if (!Number.isSafeInteger(offset) || offset < 0) refuse('app.asar has no package.json.');
    try { return JSON.parse(read(entry.size, 8 + headerSize + offset).toString('utf8').replace(/^﻿/, '')); }
    catch (err) { if (err instanceof UpdateError) throw err; return refuse('app.asar\'s package.json is not valid JSON.'); }
  } finally { fs.closeSync(fd); }
}

// A download's package.json must be this app, the version the list names, on
// this channel.
function checkPackage(pkg, { version, channel }) {
  if (pkg.productName && pkg.productName !== APP_NAME) refuse(`The download is "${short(pkg.productName)}", not ${APP_NAME}.`);
  if (pkg.version !== version) refuse(`The download holds version ${short(pkg.version)}, not ${version}.`);
  if (channelOf(pkg) !== channel) refuse(`The download is on the ${channelOf(pkg)} channel, not ${channel}.`);
  return pkg;
}
const checkStagedApp = (appDir, expected) => checkPackage(readAsarPackage(path.join(appDir, ...ASAR.split('/'))), expected);

// ---------------------------------------------------------------- the install folder
// Why the app in appDir cannot update itself, or null: it must be the
// released folder (exe and shipped-files.json beside each other) and the
// app must be able to write there (not, say, Program Files).
function installProblem(appDir, { execPath, env = process.env }) {
  if (!appDir || !path.isAbsolute(appDir)) return 'The app\'s folder is not known.';
  if (path.basename(execPath || '').toLowerCase() !== EXE_NAME.toLowerCase()) return `The app is not running as ${EXE_NAME}.`;
  // A portable copy that reaches here: its exe is gone or renamed (portableFileOf). Its unpacked
  // folder is temporary and never swapped.
  if (env.PORTABLE_EXECUTABLE_FILE) return 'The portable exe this copy was started from is not there any more.';
  let shipped;
  try { shipped = parseShipped(fs.readFileSync(path.join(appDir, ...SHIPPED.split('/')), 'utf8'), 'The app\'s shipped-files.json'); }
  catch (err) { return err instanceof UpdateError ? err.message : 'The app\'s folder has no shipped-files.json, so it cannot tell its own files apart.'; }
  if (!shipped.files.includes(EXE_NAME)) return 'The app\'s shipped-files.json does not list the app itself.';
  for (const dir of [appDir, path.join(appDir, 'resources')]) {
    const probe = path.join(dir, '.asciiwraps-write-test-' + crypto.randomBytes(4).toString('hex'));
    try { fs.writeFileSync(probe, 'x', { flag: 'wx' }); fs.rmSync(probe, { force: true }); }
    catch { try { fs.rmSync(probe, { force: true }); } catch {} return `The app cannot write to its own folder (${dir}), so it cannot update itself there.`; }
  }
  return null;
}

// The portable exe the player saved, or null: electron-builder's portable
// stub unpacks the app into a folder in %TEMP% and sets
// PORTABLE_EXECUTABLE_FILE to the exe it was started from.
function portableFileOf(env = process.env, exists = f => fs.existsSync(f)) {
  const file = env.PORTABLE_EXECUTABLE_FILE;
  return file && path.isAbsolute(file) && /\.exe$/i.test(file) && exists(file) ? path.resolve(file) : null;
}

// How this copy was installed: 'source' (run from the project folder),
// 'portable' (the single exe, portableFileOf), 'installer' (the Setup exe:
// its uninstaller sits beside the exe) or 'folder' (unzipped by hand).
function installKind({ isPackaged, appDir, env = process.env }) {
  if (!isPackaged) return 'source';
  if (env.PORTABLE_EXECUTABLE_FILE) return portableFileOf(env) ? 'portable' : 'folder';
  return fs.existsSync(path.join(appDir, UNINSTALLER_NAME)) ? 'installer' : 'folder';
}

// ---------------------------------------------------------------- the portable swap
// Can the app write into dir? (A test file, deleted again.)
function writable(dir) {
  const probe = path.join(dir, '.asciiwraps-write-test-' + crypto.randomBytes(4).toString('hex'));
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

// ---------------------------------------------------------------- starting the app again
// How to start this copy again once it has quit (after a code update, or
// when the start guard falls back to the shipped code):
//   installer and unzipped copies (no portable file): Electron's
//     app.relaunch() (the same exe, these arguments): { how: 'relaunch' }.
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
  '[Console]::Out.Write("asciiwraps-waiter " + $w.Id)',
].join('; ');
// Windows command-line quoting of one argument (always quoted: the waiter
// hands the text to Start-Process as it is).
function quoteArg(a) {
  return '"' + String(a).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}
async function relaunchApp({ app, portable = null, env = process.env, ppid = process.ppid, args = process.argv.slice(1), spawn = require('child_process').spawn, log = () => {}, timeoutMs = 20000 }) {
  if (!portable) { app.relaunch({ args }); return { how: 'relaunch' }; }
  if (!path.isAbsolute(portable) || !/\.exe$/i.test(portable) || !Number.isSafeInteger(ppid) || ppid <= 0) refuse('The portable exe cannot be started again from here.');
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  const childEnv = { ...env, SystemRoot: root };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'PORTABLE_EXECUTABLE_FILE', 'PORTABLE_EXECUTABLE_DIR', 'PORTABLE_EXECUTABLE_APP_FILENAME']) delete childEnv[k];
  childEnv.ASCIIWRAPS_RESTART_PID = String(ppid);
  childEnv.ASCIIWRAPS_RESTART_EXE = portable;
  childEnv.ASCIIWRAPS_RESTART_ARGS = args.map(quoteArg).join(' ');
  const ps = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', RESTART_LAUNCHER],
    { env: childEnv, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, cwd: path.dirname(portable) });
  const waiter = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new UpdateError('The restart helper did not answer.')); }, timeoutMs);
    if (child.stdout) child.stdout.on('data', d => { out += d; });
    child.once('error', err => { clearTimeout(timer); reject(new UpdateError(`The restart helper could not be started: ${err.message}`)); });
    child.once('exit', code => {
      clearTimeout(timer);
      const m = /asciiwraps-waiter (\d+)/.exec(out);
      if (code === 0 && m) resolve(Number(m[1]));
      else reject(new UpdateError(`The restart helper did not start (exit code ${code}).`));
    });
  });
  log(`restart: a waiter (pid ${waiter}) starts ${portable} again once the portable exe's stub (pid ${ppid}) has exited`);
  return { how: 'portable', pid: waiter };
}

// A fingerprint of the themes this release shipped outside app.asar
// (resources\themes, by shipped-files.json; the player's own files there do
// not count). A code update cannot change them, so it is used only when its
// release shipped exactly these. null: they cannot all be read.
function themesFingerprint(appDir) {
  try {
    const list = parseShipped(fs.readFileSync(path.join(appDir, ...SHIPPED.split('/')), 'utf8'), 'shipped-files.json');
    const lines = list.files.filter(rel => rel.startsWith('resources/themes/')).sort()
      .map(rel => `${rel}\n${format.sha256(fs.readFileSync(path.join(appDir, ...rel.split('/'))))}`);
    return format.sha256(Buffer.from(lines.join('\n')));
  } catch { return null; }
}

// ---------------------------------------------------------------- code updates
// A code update is the release's app.asar (package.json, src\, builtin-mods\,
// node_modules\: everything that is the app's own code), stored in
//   userData\loader-update\code\app-<version>-<token>.asar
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
// unfinished start of that version; once it is up (boot's loaded()) the
// count goes back to 0, and a clean quit before that takes its own start
// back (boot.js). An exception before it was up, or no window at all after a
// minute, disables the version at once (boot.js). A version found with
// GUARD_LIMIT unfinished starts in a row (killed or crashed natively, twice)
// is disabled too. A disabled version never runs and is never offered as a
// code update again (a full update of it, or a later code update, still can
// be).
const CODE_DIR = 'code';
const CODE_RECORD = 'current.json';
const CODE_GUARD = 'guard.json';
const CODE_FILE = /^app-([0-9A-Za-z.+-]{1,64})-([0-9a-f]{16})\.asar$/;
const CODE_PART = /^app-[0-9A-Za-z.+-]{1,64}-[0-9a-f]{16}\.asar\.download$/;
const GUARD_LIMIT = 2;
const MAX_DISABLED = 20;
const codeDirOf = userData => path.join(userData, 'loader-update', CODE_DIR);
const codeFileName = (version, token) => `app-${version}-${token}.asar`;

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2));
    fs.renameSync(temp, file);
  } catch (err) { try { fs.rmSync(temp, { force: true }); } catch {} throw err; }
}
function readJsonLimited(file) {
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > LIMITS.record) refuse(`${path.basename(file)} is not a small file.`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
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
// The stored code is up: its unfinished starts are back to 0.
function codeStartFinished(dir, version) {
  const g = readGuard(dir);
  if (g.starting && g.starting.version === version) { g.starting = null; writeGuard(dir, g); }
}
// A clean quit before it was up (the player closed it early): this start is
// taken back, so it never counts as a failed one.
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
//   dir             userData\loader-update\code
//   shippedVersion  the version of the app.asar this copy was installed with
//   channel         the shipped app's channel
//   electron        process.versions.electron
//   keys            the keys the shipped app trusts (the official one, or a test build's)
//   shippedTest     the shipped app is a test build
function chooseCode({ dir, shippedVersion, channel, electron, keys, shippedTest = false }) {
  const no = (reason, stale = true) => ({ use: false, reason, stale });
  try {
    const recordFile = path.join(dir, CODE_RECORD);
    if (!fs.existsSync(recordFile)) return no('none', false);
    let r;
    try { r = readJsonLimited(recordFile); } catch (err) { return no(`its record cannot be read (${short(err.message)})`); }
    if (!r || typeof r !== 'object' || r.format !== 1) return no('its record is not one this version reads');
    if (typeof r.file !== 'string' || !CODE_FILE.test(r.file) || typeof r.list !== 'string' || typeof r.sig !== 'string') return no('its record is incomplete');
    // The list it came from, exactly as it was signed.
    let entry;
    try { entry = parseIndex(Buffer.from(r.list, 'base64'), r.sig, keys).channels[channel]; }
    catch (err) { return no(`its signed list does not verify (${short(err.message)})`); }
    const c = entry && entry.code;
    if (!c) return no('its signed list names no code update');
    if (entry.version !== r.version || c.sha256 !== r.sha256 || c.size !== r.size || c.electron !== r.electron) return no('its record does not match its signed list');
    if (c.electron !== electron) return no(`it needs Electron ${c.electron}, this copy has ${electron}`);
    if (compareVersions(entry.version, shippedVersion) <= 0) return no(`it is ${entry.version}, not newer than the shipped ${shippedVersion}`);
    if (isDisabled(dir, entry.version)) return no(`${entry.version} was disabled by the start guard`);
    const file = path.join(dir, r.file);
    let bytes;
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size !== c.size) return no(`its file is ${st.isFile() ? st.size + ' bytes' : 'not a file'}, not the signed ${c.size}`);
      bytes = fs.readFileSync(file);
    } catch (err) { return no(`its file cannot be read (${err.code || short(err.message)})`); }
    if (bytes.length !== c.size || format.sha256(bytes) !== c.sha256) return no('its file does not have the signed sha256');
    let pkg;
    try { pkg = readAsarPackage(file); } catch (err) { return no(err.message); }
    if (!pkg || pkg.version !== entry.version || channelOf(pkg) !== channel) return no(`its package.json is not the ${channel} line's ${entry.version}`);
    if ((pkg.asciiwrapsUpdateTest !== undefined) !== !!shippedTest) return no(shippedTest ? 'it is not a test build' : 'it is a test build');
    return { use: true, version: entry.version, file, record: r };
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
      const why = `it did not finish starting ${count} times in a row (closed by force or crashed before it was up)`;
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
  fs.renameSync(downloaded, file);
  writeJsonAtomic(path.join(dir, CODE_RECORD), {
    format: 1, version, file: name, sha256: code.sha256, size: code.size, electron: code.electron,
    list: Buffer.from(listBytes).toString('base64'), sig: String(sig).trim(), stored: new Date().toISOString(),
  });
  return file;
}

// At a start of the app: code updates that are of no use any more. keep: the
// file the app runs now (boot.js), else null. Everything in code\ named like
// a code update or a part of one, except keep; the record too when nothing
// is kept and it is stale; disabled versions the shipped one has caught up
// with. Nothing else is touched.
function cleanupCode({ dir, keep = null, recordStale = false, shippedVersion, log = () => {} }) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  const keepName = keep ? path.basename(keep) : null;
  if (!keepName && recordStale && names.includes(CODE_RECORD)) {
    try { fs.rmSync(path.join(dir, CODE_RECORD), { force: true }); log(`code: removed the record of a code update this copy does not use (${CODE_RECORD})`); } catch {}
  }
  for (const name of names) {
    if (name === keepName || !(CODE_FILE.test(name) || CODE_PART.test(name) || /^(current|guard)\.json\.[0-9a-f]{8}\.tmp$/.test(name))) continue;
    // The record still names it and it may be used at the next start: kept.
    if (!keepName && !recordStale && CODE_FILE.test(name)) {
      try { if (readJsonLimited(path.join(dir, CODE_RECORD)).file === name) continue; } catch {}
    }
    try { fs.rmSync(path.join(dir, name), { force: true }); log(`code: removed ${name}`); }
    catch (err) { log(`code: could not remove ${name} yet: ${err.code || err.message}`); }
  }
  try {
    const g = readGuard(dir);
    const disabled = g.disabled.filter(d => { try { return compareVersions(d.version, shippedVersion) > 0; } catch { return false; } });
    const starting = keepName ? g.starting : null;
    if (disabled.length !== g.disabled.length || starting !== g.starting) {
      if (disabled.length || starting) writeGuard(dir, { starting, disabled });
      else fs.rmSync(path.join(dir, CODE_GUARD), { force: true });
    }
  } catch {}
}

// ---------------------------------------------------------------- Settings > Apps
// An installed copy's entry (electron-builder's NSIS writes
// HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<app GUID> with
// DisplayName, DisplayVersion and UninstallString = "<install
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
async function syncDisplayVersion({ installDir, name, version, run, log = () => {} }) {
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
  if (values.DisplayName !== name) { log(`apps entry ${key} is not "${name}"; not changed`); return 'none'; }
  if (values.DisplayVersion === version) return 'same';
  await run('reg', ['add', key, '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', version, '/f']);
  log(`apps entry: DisplayVersion ${values.DisplayVersion || '(none)'} -> ${version} (${key})`);
  return 'changed';
}
// reg.exe: its output, or throws.
function defaultRun(cmd, args) {
  return new Promise((resolve, reject) => {
    require('child_process').execFile(cmd, args, { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

// ---------------------------------------------------------------- the app's side
// options:
//   userData     Electron's userData (the work folder is userData\loader-update)
//   appDir       the folder the exe is in
//   execPath     process.execPath
//   pid          process.pid
//   version      the running version (package.json)
//   channel      the running channel (channelOf(package.json))
//   isPackaged   app.isPackaged: run from source, nothing is checked
//   keys         trusted public keys (the official key only)
//   fetch        Node's fetch (mocked in the tests)
//   indexUrl     modIndex.INDEX_BASE_URL + 'loader.json' unless testing
//   extraArgs    arguments the new exe also gets (e.g. --user-data-dir=...)
//   spawn        child_process.spawn (the installer, the helper)
//   log          (text) -> void
//   onChange     () -> void, whenever status() changes
//   electron     process.versions.electron (a code update needs exactly it)
//   boot         what the entry point did (boot.js, global.asciiwrapsBoot):
//                { shippedVersion, code: { version, file } | null, reason,
//                stale }, or null (then no code update is offered)
//   displayName  the name in this copy's Settings > Apps entry
//   installerArgs  the Setup exe's arguments (a test build does not let it
//                start the app: it would not be hidden)
//   env          process.env (a portable copy: PORTABLE_EXECUTABLE_FILE)
//   tmpdir       os.tmpdir() (where the portable stub unpacks the app)
//   retryMs      when to try again to remove what is still in use
//   run          (cmd, args) -> Promise<stdout> (reg.exe; mocked in the tests)
function create(opts) {
  const {
    userData, appDir, execPath, pid, version, channel, isPackaged, keys,
    fetch: doFetch = (...a) => fetch(...a), indexUrl = modIndex.INDEX_BASE_URL + INDEX_FILE,
    extraArgs = [], spawn = require('child_process').spawn, log = () => {}, onChange = () => {},
    timeoutMs = modIndex.FETCH_TIMEOUT_MS, electron = null, boot = null, displayName = APP_NAME,
    // /S silent (per-user, no admin prompt), --updated: wait for this app to
    // close and keep its data, --force-run: start the new version when done.
    installerArgs = ['/S', '--updated', '--force-run'], run: runCommand = defaultRun,
    env: appEnv = process.env, tmpdir = os.tmpdir(), retryMs = [5000, 30000, 120000],
  } = opts;
  const dir = path.join(userData, 'loader-update');
  const codeDir = codeDirOf(userData);
  const pendingFile = path.join(dir, 'pending.json');
  const state = createState(dir);
  const kind = installKind({ isPackaged, appDir, env: appEnv });
  const installed = kind === 'installer';
  const portable = kind === 'portable' ? portableFileOf(appEnv) : null;
  // state: 'none' | 'source' | 'available' | 'downloading' | 'verifying' |
  // 'installing' | 'quitting' | 'error' | 'blocked'
  // how, download: what Update would do ('code', 'installer', 'portable' or
  // 'zip') and the bytes it downloads.
  const status = { state: isPackaged ? 'none' : 'source', current: version, channel, latest: null, notes: '', how: '', download: 0, received: 0, total: 0, error: '', checked: null, checkError: '' };
  let entry = null;
  let entryList = null;           // the offered list's exact bytes and signature (a code update keeps them)
  let running = null;
  let lastProgress = 0;
  const changed = () => { try { onChange(); } catch {} };

  async function check() {
    if (!isPackaged) { log('loader update: not checked (running from source)'); return status; }
    if (running) return status;
    try {
      const [bytes, sig] = await Promise.all([
        modIndex.fetchLimited(indexUrl, { fetch: doFetch, maxBytes: LIMITS.index, timeoutMs }),
        modIndex.fetchLimited(indexUrl + '.sig', { fetch: doFetch, maxBytes: LIMITS.signature, timeoutMs }),
      ]);
      const index = state.accept(bytes, sig.toString('utf8'), keys);
      entry = pickUpdate(index, { version, channel });
      entryList = entry ? { bytes, sig: sig.toString('utf8') } : null;
      status.checked = new Date().toISOString();
      status.checkError = '';
      if (entry) {
        const p = plan();
        Object.assign(status, { latest: entry.version, notes: entry.notes, how: p.how, download: p.size });
        // An error shown from the last run (an update put back) stays; Update tries again.
        if (status.state === 'none') status.state = 'available';
        log(`loader update: ${entry.version} is available (running ${version}, ${channel}, ${installed ? 'installed' : portable ? 'portable' : 'zip'} copy): ${p.how} update, ${p.size} bytes`);
      } else log(`loader update: ${version} is the latest on ${channel}`);
    } catch (err) {
      status.checkError = err.message;
      log(`loader update: not checked: ${err.message}`);
    }
    changed();
    return status;
  }

  // What Update does for this copy: { how: 'code' | 'installer' | 'portable' |
  // 'zip' | 'page' (the release page, with why), size }.
  function plan() {
    const c = entry.code;
    if (c && boot && c.electron === electron && !isDisabled(codeDir, entry.version) && c.themes === themesFingerprint(appDir)) return { how: 'code', size: c.size };
    if (portable) {
      if (!entry.portable) return { how: 'page', size: entry.size, why: 'The list names no portable exe.' };
      if (!writable(path.dirname(portable))) return { how: 'page', size: entry.portable.size, why: `The app cannot write to the folder the exe is in (${path.dirname(portable)}).` };
      return { how: 'portable', size: entry.portable.size };
    }
    if (!installed) return { how: 'zip', size: entry.size };
    return entry.installer ? { how: 'installer', size: entry.installer.size } : { how: 'page', size: entry.size, why: 'The list names no installer.' };
  }

  function progress(received, total) {
    status.received = received;
    status.total = total;
    const now = Date.now();
    if (now - lastProgress > 250 || received === total) { lastProgress = now; changed(); }
  }

  // The helper and its job, then the helper started with the staged exe as
  // Node. Returns when the helper is running; the caller then quits.
  async function launchHelper(stagedAppDir, token) {
    const helperFile = path.join(dir, `helper-${token}.js`);
    const jobFile = path.join(dir, `job-${token}.json`);
    const stagedExe = path.join(stagedAppDir, EXE_NAME);
    fs.writeFileSync(helperFile, appFs.readFileSync(path.join(__dirname, 'loader-update-helper.js')), { flag: 'wx' });
    const job = {
      format: 1, token, pid, appName: APP_NAME, exeName: EXE_NAME, appDir, stageDir: stagedAppDir,
      backupDir: path.join(appDir, BACKUP_PREFIX + token),
      markerFile: path.join(dir, `started-${token}`),
      resultFile: path.join(dir, `result-${token}.json`),
      logFile: path.join(dir, `update-${token}.log`),
      version: entry.version, from: version,
      startArgs: [...extraArgs, `--asciiwraps-updated=${token}`],
      restoreArgs: [...extraArgs, `--asciiwraps-update-failed=${token}`],
      waitMs: 120000, startMs: 90000,
    };
    fs.writeFileSync(jobFile, JSON.stringify(job, null, 2), { flag: 'wx' });
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1' };
    // The staged exe must run as Node here (a build with the RunAsNode fuse
    // off could not): checked before the app quits.
    await new Promise((resolve, reject) => {
      const probe = spawn(stagedExe, ['-e', 'process.stdout.write("asciiwraps-helper-ok")'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      const timer = setTimeout(() => { try { probe.kill(); } catch {} reject(new UpdateError('The new version did not answer when started as a helper.')); }, 30000);
      probe.stdout.on('data', d => { out += d; });
      probe.on('error', err => { clearTimeout(timer); reject(new UpdateError(`The new version could not be started as a helper: ${err.message}`)); });
      probe.on('exit', () => { clearTimeout(timer); out.includes('asciiwraps-helper-ok') ? resolve() : reject(new UpdateError('The new version cannot run the update helper.')); });
    });
    const child = spawn(stagedExe, [helperFile, jobFile], { env, detached: true, stdio: 'ignore', windowsHide: true, cwd: dir });
    await new Promise((resolve, reject) => {
      child.once('error', err => reject(new UpdateError(`The update helper could not be started: ${err.message}`)));
      child.once('spawn', resolve);
    });
    child.unref();
    log(`loader update: helper started (pid ${child.pid}); the app quits now, log: ${job.logFile}`);
  }

  // The portable exe's swap: the helper (this exe run as Node) and its job,
  // then the helper started. Returns when it is running; the caller then quits.
  async function launchPortableHelper(newFile, token) {
    const helperFile = path.join(dir, `portable-helper-${token}.js`);
    const jobFile = path.join(dir, `portable-job-${token}.json`);
    fs.writeFileSync(helperFile, PORTABLE_HELPER_SOURCE, { flag: 'wx' });
    fs.writeFileSync(jobFile, JSON.stringify({
      target: portable, newFile, old: oldName(portable, token), startArgs: extraArgs,
      waitMs: 120000, logFile: path.join(dir, 'update.log'),
    }, null, 2), { flag: 'wx' });
    const env = { ...appEnv, ELECTRON_RUN_AS_NODE: '1' };
    // This exe must run as Node (a build with the RunAsNode fuse off could
    // not): checked before the app quits.
    await new Promise((resolve, reject) => {
      const probe = spawn(execPath, ['-e', 'process.stdout.write("asciiwraps-helper-ok")'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], cwd: dir });
      let out = '';
      const timer = setTimeout(() => { try { probe.kill(); } catch {} reject(new UpdateError('The update helper did not answer.')); }, 30000);
      probe.stdout.on('data', d => { out += d; });
      probe.on('error', err => { clearTimeout(timer); reject(new UpdateError(`The update helper could not be started: ${err.message}`)); });
      probe.on('exit', () => { clearTimeout(timer); out.includes('asciiwraps-helper-ok') ? resolve() : reject(new UpdateError('The update helper cannot run.')); });
    });
    writePending('portable', { oldTemp: appDir });
    // cwd: the work folder, so the helper holds nothing in the stub's temp folder.
    const child = spawn(execPath, [helperFile, jobFile], { env, detached: true, stdio: 'ignore', windowsHide: true, cwd: dir });
    await new Promise((resolve, reject) => {
      child.once('error', err => reject(new UpdateError(`The update helper could not be started: ${err.message}`)));
      child.once('spawn', resolve);
    });
    child.unref();
    log(`loader update: the helper runs (pid ${child.pid}); it swaps ${path.basename(portable)} once the app has quit`);
  }

  // The installer: started, detached; the caller then quits.
  async function runInstaller(file) {
    log(`loader update: starting the installer: ${file} ${installerArgs.join(' ')}`);
    const child = spawn(file, installerArgs, { detached: true, stdio: 'ignore', windowsHide: true, cwd: dir });
    await new Promise((resolve, reject) => {
      child.once('error', err => reject(new UpdateError(`The installer could not be started: ${err.message}`)));
      child.once('spawn', resolve);
    });
    child.unref();
  }
  // Read at the next start (started()): did the update arrive?
  const writePending = (how, more = {}) => fs.writeFileSync(pendingFile, JSON.stringify({ from: version, to: entry.version, how, ...more, at: new Date().toISOString() }, null, 2));

  // The Update button: download, check, then by plan(). quit() is called
  // once the installer or the helper runs, restart() once a code update is
  // stored. Never throws: errors end in status.
  function update({ quit, restart }) {
    if (running) return running;
    if (!entry || !['available', 'error'].includes(status.state)) return Promise.resolve({ ok: false, error: 'There is no update to install.' });
    running = (async () => {
      const p = plan();
      const problem = p.how === 'page' ? p.why : p.how === 'zip' ? installProblem(appDir, { execPath, env: appEnv }) : null;
      if (problem) {
        Object.assign(status, { state: 'blocked', error: problem });
        log('loader update: ' + problem);
        changed();
        return { ok: false, blocked: true, error: problem };
      }
      const token = crypto.randomBytes(8).toString('hex');
      const asset = p.how === 'zip' ? entry : entry[p.how];
      // The portable exe's new one goes beside it (the same folder, so the swap is two renames).
      const file = p.how === 'code' ? path.join(codeDir, codeFileName(entry.version, token) + '.download')
        : p.how === 'portable' ? downloadName(portable, token)
          : path.join(dir, p.how === 'installer' ? `Asciiwraps-Modloader-Setup-${entry.version}-${token}.exe` : `download-${token}.zip`);
      const stage = path.join(dir, `stage-${token}`);
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        Object.assign(status, { state: 'downloading', how: p.how, download: asset.size, error: '', received: 0, total: asset.size });
        changed();
        log(`loader update: downloading ${asset.url} (${asset.size} bytes)`);
        await downloadToFile(asset.url, file, { fetch: doFetch, size: asset.size, sha256: asset.sha256, onProgress: progress });
        Object.assign(status, { state: 'verifying' });
        changed();
        if (p.how === 'code') {
          checkPackage(readAsarPackage(file), { version: entry.version, channel });
          const stored = storeCode({ dir: codeDir, downloaded: file, token, version: entry.version, code: entry.code, listBytes: entryList.bytes, sig: entryList.sig });
          log(`loader update: ${path.basename(stored)} has the signed size and sha256; stored, restarting`);
          writePending(p.how);
          Object.assign(status, { state: 'quitting' });
          changed();
          await restart();
        } else if (p.how === 'portable') {
          Object.assign(status, { state: 'installing' });
          changed();
          await launchPortableHelper(file, token);
          Object.assign(status, { state: 'quitting' });
          changed();
          quit();
        } else if (p.how === 'installer') {
          Object.assign(status, { state: 'installing' });
          changed();
          writePending(p.how);
          await runInstaller(file);
          Object.assign(status, { state: 'quitting' });
          changed();
          quit();
        } else {
          const { appDir: staged } = await extractAppZip(file, stage);
          fs.rmSync(file, { force: true });
          checkStagedApp(staged, { version: entry.version, channel });
          Object.assign(status, { state: 'installing' });
          changed();
          await launchHelper(staged, token);
          Object.assign(status, { state: 'quitting' });
          changed();
          quit();
        }
        return { ok: true, how: p.how };
      } catch (err) {
        try { fs.rmSync(file, { force: true }); } catch {}
        try { fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 }); } catch {}
        for (const f of [`helper-${token}.js`, `job-${token}.json`, `portable-helper-${token}.js`, `portable-job-${token}.json`, 'pending.json']) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch {} }
        const text = err instanceof UpdateError || err instanceof zip.InstallError ? err.message : `Something went wrong: ${err && err.message || err}`;
        Object.assign(status, { state: 'error', error: text });
        log('loader update: failed: ' + (err && err.stack || err));
        changed();
        return { ok: false, error: text };
      }
    })().finally(() => { running = null; });
    return running;
  }

  // At start: the new version says it started (the helper waits for this),
  // or the old one was put back (its result says why). Then leftovers of
  // earlier updates are cleared (never the current token's: its helper may
  // still be finishing).
  function started(argv) {
    const get = name => { const a = argv.find(x => x.startsWith(name + '=')); const v = a ? a.slice(name.length + 1) : ''; return TOKEN.test(v) ? v : null; };
    const updated = get('--asciiwraps-updated');
    const failed = get('--asciiwraps-update-failed');
    if (updated) {
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `started-${updated}`), String(process.pid)); }
      catch (err) { log('loader update: could not say it started: ' + err.message); }
      log(`loader update: started as ${version} after an update`);
    }
    if (failed) {
      let result = null;
      try { result = JSON.parse(fs.readFileSync(path.join(dir, `result-${failed}.json`), 'utf8')); } catch {}
      const to = result && typeof result.version === 'string' && parseVersion(result.version) ? result.version : 'the new version';
      const why = result && typeof result.error === 'string' ? result.error.slice(0, 300) : 'see the log';
      Object.assign(status, { state: 'error', error: `The update to ${to} could not be installed, so ${version} was put back (${why}). Log: ${path.join(dir, `update-${failed}.log`)}` });
      log('loader update: ' + status.error);
    }
    // A code update or the installer: did it arrive?
    let pending = null;
    try { pending = JSON.parse(fs.readFileSync(pendingFile, 'utf8')); } catch {}
    if (pending && parseVersion(pending.to)) {
      if (parseVersion(version) && compareVersions(version, pending.to) >= 0) log(`loader update: started as ${version} after the ${pending.how} update from ${pending.from}`);
      else {
        // A code update that did not run: why (the entry point's reason).
        const why = pending.how === 'code' && boot && !boot.code && boot.reason ? ` (${boot.reason})` : '';
        Object.assign(status, { state: 'error', error: `The update to ${pending.to} did not finish, so this is still ${version}${why}.` });
        log('loader update: ' + status.error);
      }
      try { fs.rmSync(pendingFile, { force: true }); } catch {}
      if (pending.how === 'portable' && pending.oldTemp && isPackaged) removeOldTemp(pending.oldTemp);
    }
    if (!isPackaged) return;
    cleanup([updated, failed].filter(Boolean));
    cleanupDownloads();
    if (boot && parseVersion(boot.shippedVersion)) {
      cleanupCode({ dir: codeDir, keep: boot.code ? boot.code.file : null, recordStale: !!boot.stale, shippedVersion: boot.shippedVersion, log });
    }
  }
  // Downloaded installers, and a portable copy's earlier swaps. Right after
  // an update the installer (or the old portable stub) that started this app
  // may still be closing (its file in use), so what cannot be removed yet is
  // tried again a little later, then at the next start.
  function cleanupDownloads(attempt = 0) {
    let busy = portable ? cleanupPortable(portable, t => log('loader update: ' + t)) : 0;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (PORTABLE_WORK.test(name)) { try { fs.rmSync(path.join(dir, name), { force: true }); } catch {} continue; }
        if (!INSTALLER_DOWNLOAD.test(name)) continue;
        try { fs.rmSync(path.join(dir, name), { force: true }); log(`loader update: removed ${name}`); }
        catch { busy++; }
      }
    } catch {}
    if (busy && attempt < retryMs.length) {
      const t = setTimeout(() => cleanupDownloads(attempt + 1), retryMs[attempt]);
      if (t.unref) t.unref();
    }
  }
  // The old portable stub's unpack folder: the stub could not delete all of
  // it while the helper ran from it. Tried again a little later if busy.
  function removeOldTemp(folder, attempt = 0) {
    const why = oldTempProblem(folder, { tmpdir, execPath });
    if (why) { if (attempt === 0) log(`loader update: the old version's temp folder is kept (${why}): ${folder}`); return; }
    try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 2 }); log(`loader update: removed the old version's temp folder ${folder}`); }
    catch (err) {
      if (attempt < retryMs.length) { const t = setTimeout(() => removeOldTemp(folder, attempt + 1), retryMs[attempt]); if (t.unref) t.unref(); }
      else log(`loader update: could not remove ${folder}: ${err.code || err.message}`);
    }
  }
  // An installed copy's Settings > Apps entry shows the version that runs (a
  // code update changes it; the shipped code running again changes it back).
  // Resolves to 'changed' | 'same' | 'none' | 'skipped'; never throws.
  async function syncAppsEntry() {
    if (!installed || process.platform !== 'win32') return 'skipped';
    try { return await syncDisplayVersion({ installDir: appDir, name: displayName, version, run: runCommand, log }); }
    catch (err) { log(`apps entry: not changed: ${err && err.message || err}`); return 'none'; }
  }
  function cleanup(keep) {
    const keepIt = name => keep.some(t => name.includes(t));
    try {
      const logs = [];
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (/^update-[0-9a-f]{16}\.log$/.test(e.name)) { logs.push(e.name); continue; }
        if (keepIt(e.name)) continue;
        if (/^(stage-[0-9a-f]{16}|download-[0-9a-f]{16}\.zip|helper-[0-9a-f]{16}\.js|job-[0-9a-f]{16}\.json|started-[0-9a-f]{16}|result-[0-9a-f]{16}\.json)$/.test(e.name)) {
          try { fs.rmSync(path.join(dir, e.name), { recursive: true, force: true, maxRetries: 2 }); } catch {}
        }
      }
      // The five newest logs are kept.
      const byTime = logs.map(n => ({ n, t: (() => { try { return fs.statSync(path.join(dir, n)).mtimeMs; } catch { return 0; } })() })).sort((a, b) => b.t - a.t);
      for (const { n } of byTime.slice(5)) { try { fs.rmSync(path.join(dir, n), { force: true }); } catch {} }
    } catch {}
    // A backup the helper could not delete (only that exact name, directly in the app's folder).
    try {
      for (const e of fs.readdirSync(appDir, { withFileTypes: true })) {
        if (!e.isDirectory() || !new RegExp('^' + BACKUP_PREFIX + '[0-9a-f]{16}$').test(e.name) || keepIt(e.name)) continue;
        try { fs.rmSync(path.join(appDir, e.name), { recursive: true, force: true, maxRetries: 2 }); log(`loader update: removed the old backup ${e.name}`); } catch {}
      }
    } catch {}
  }

  return {
    check, update, started, syncAppsEntry,
    downloadPage: () => releasePage(entry ? entry.version : null),
    status: () => ({ ...status }),
  };
}

module.exports = {
  APP_NAME, EXE_NAME, UNINSTALLER_NAME, SHIPPED, ASAR, REPO, INDEX_FILE, MAGIC, CHANNELS, LIMITS, BACKUP_PREFIX, ELECTRON_VERSION, UpdateError,
  installKind, portableFileOf, writable, portableHelper, PORTABLE_HELPER_SOURCE, oldTempProblem, cleanupPortable,
  relaunchApp, quoteArg, RESTART_WAITER, RESTART_LAUNCHER, themesFingerprint,
  CODE_DIR, CODE_RECORD, CODE_GUARD, GUARD_LIMIT, codeDirOf, codeFileName, readGuard, disableCode, isDisabled,
  codeStartFinished, codeStartAbandoned, chooseCode, codeForStart, storeCode, cleanupCode, UNINSTALL_KEY, parseRegQuery, syncDisplayVersion,
  parseVersion, compareVersions, channelOf, releaseUrlProblem, releaseUrl, releasePage,
  message, signIndex, verifyIndex, validateIndex, parseIndex, createState, pickUpdate,
  downloadToFile, extractAppZip, readAsarPackage, checkStagedApp, parseShipped, installProblem, create,
};
