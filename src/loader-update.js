'use strict';
/* The loader's own updates: a signed list of the latest release on each
   channel, a check at launch, and the Update button on the launcher's home
   screen. Kept free of Electron (main.js passes in what it needs), so
   scripts/loader-update-tests.js checks it with plain node, a mocked fetch
   and temporary folders. How it works and how to publish an update:
   docs/loader-updates.md.

   The list: index\loader.json in the GitHub repository (beside the mod
   index, fetched from the same INDEX_BASE_URL), with loader.json.sig:
     { format: 1, kind: "loader", sequence, generated?,
       channels: { experimental: { version, url, sha256, size, notes? },
                   stable:       { ... } } }
   signed (base64 Ed25519, the official mod key) over
     "asciiwraps-loader-v1\n" + the file's exact bytes
   A different label from the mod index's ("asciiwraps-index-v1\n" + kind),
   so a signature on one can never pass for the other.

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
   - The url must be a release asset of this repository on github.com
     (https, no port, no user name); redirects are followed by hand and each
     hop must stay on GitHub's own hosts (mod-index.js ALLOWED_HOSTS).
   - The zip is downloaded only when the player presses Update, into
     userData\loader-update\, never more than LIMITS.zip bytes, and must have
     exactly the signed size and sha256. It is unpacked with the app's own
     zip reader (pack-install.js: names that are absolute, climb out with
     "..", have a drive letter or a backslash are refused), streamed to disk,
     each entry checked against its size and CRC. It must hold exactly one
     "Asciilands Desktop\" folder with the exe and resources\shipped-files.json
     listing exactly the files in it, and its package.json (in app.asar) must
     have the version the list names and the same channel.
   - The swap is done by loader-update-helper.js after the app has quit: the
     staged new exe runs it as Node (ELECTRON_RUN_AS_NODE). It moves only the
     files the old shipped-files.json lists to a backup folder, copies the new
     ones in, starts the new exe and waits for it to say it started; on any
     failure it puts everything back and starts the old exe. Files that are
     not in shipped-files.json are never touched.
   - Nothing is swapped without the player pressing Update. Run from source,
     nothing is checked. */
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

const APP_NAME = 'Asciilands Desktop';
const EXE_NAME = APP_NAME + '.exe';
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
};
const DOWNLOAD_TIMEOUT_MS = 60 * 60 * 1000;   // the whole download
const IDLE_TIMEOUT_MS = 60 * 1000;            // no data for this long
const SHA256 = /^[0-9a-f]{64}$/;
const TOKEN = /^[0-9a-f]{16}$/;
const BACKUP_PREFIX = '_update-backup-';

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
// release asset of this repository, a .zip.
function releaseUrlProblem(url) {
  const why = modIndex.urlProblem(url);
  if (why) return why;
  const u = new URL(String(url));
  if (u.hostname.toLowerCase() !== 'github.com') return 'it is not on github.com';
  if (u.search || u.hash) return 'it has a query or a fragment';
  const parts = u.pathname.split('/');
  if (parts.length !== 7 || parts[0] !== '' || `${parts[1]}/${parts[2]}` !== REPO || parts[3] !== 'releases' || parts[4] !== 'download'
    || !parts[5] || !parts[6] || !/\.zip$/i.test(parts[6])) return `it is not a .zip release asset of ${REPO}`;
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
  return { version: e.version, url: e.url, sha256: e.sha256, size: e.size, notes };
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

// The unpacked release must be the version the list names, on this channel.
function checkStagedApp(appDir, { version, channel }) {
  const pkg = readAsarPackage(path.join(appDir, ...ASAR.split('/')));
  if (pkg.productName && pkg.productName !== APP_NAME) refuse(`The download is "${short(pkg.productName)}", not ${APP_NAME}.`);
  if (pkg.version !== version) refuse(`The download holds version ${short(pkg.version)}, not ${version}.`);
  if (channelOf(pkg) !== channel) refuse(`The download is on the ${channelOf(pkg)} channel, not ${channel}.`);
  return pkg;
}

// ---------------------------------------------------------------- the install folder
// Why the app in appDir cannot update itself, or null: it must be the
// released folder (exe and shipped-files.json beside each other) and the
// app must be able to write there (not, say, Program Files).
function installProblem(appDir, { execPath }) {
  if (!appDir || !path.isAbsolute(appDir)) return 'The app\'s folder is not known.';
  if (path.basename(execPath || '').toLowerCase() !== EXE_NAME.toLowerCase()) return `The app is not running as ${EXE_NAME}.`;
  if (process.env.PORTABLE_EXECUTABLE_FILE) return 'This copy of the app runs from a single file, which cannot update itself.';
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
//   spawn        child_process.spawn (the helper)
//   log          (text) -> void
//   onChange     () -> void, whenever status() changes
function create(opts) {
  const {
    userData, appDir, execPath, pid, version, channel, isPackaged, keys,
    fetch: doFetch = (...a) => fetch(...a), indexUrl = modIndex.INDEX_BASE_URL + INDEX_FILE,
    extraArgs = [], spawn = require('child_process').spawn, log = () => {}, onChange = () => {},
    timeoutMs = modIndex.FETCH_TIMEOUT_MS,
  } = opts;
  const dir = path.join(userData, 'loader-update');
  const state = createState(dir);
  // state: 'none' | 'source' | 'available' | 'downloading' | 'verifying' |
  // 'installing' | 'quitting' | 'error' | 'blocked'
  const status = { state: isPackaged ? 'none' : 'source', current: version, channel, latest: null, notes: '', size: 0, received: 0, total: 0, error: '', checked: null, checkError: '' };
  let entry = null;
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
      status.checked = new Date().toISOString();
      status.checkError = '';
      if (entry) {
        Object.assign(status, { latest: entry.version, notes: entry.notes, size: entry.size });
        // An error shown from the last run (an update put back) stays; Update tries again.
        if (status.state === 'none') status.state = 'available';
        log(`loader update: ${entry.version} is available (running ${version}, ${channel})`);
      } else log(`loader update: ${version} is the latest on ${channel}`);
    } catch (err) {
      status.checkError = err.message;
      log(`loader update: not checked: ${err.message}`);
    }
    changed();
    return status;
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

  // The Update button: download, check, unpack, then the helper. quit() is
  // called once the helper runs. Never throws: errors end in status.
  function update({ quit }) {
    if (running) return running;
    if (!entry || !['available', 'error'].includes(status.state)) return Promise.resolve({ ok: false, error: 'There is no update to install.' });
    running = (async () => {
      const problem = installProblem(appDir, { execPath });
      if (problem) {
        Object.assign(status, { state: 'blocked', error: problem });
        log('loader update: ' + problem);
        changed();
        return { ok: false, blocked: true, error: problem };
      }
      const token = crypto.randomBytes(8).toString('hex');
      const zipFile = path.join(dir, `download-${token}.zip`);
      const stage = path.join(dir, `stage-${token}`);
      try {
        fs.mkdirSync(dir, { recursive: true });
        Object.assign(status, { state: 'downloading', error: '', received: 0, total: entry.size });
        changed();
        log(`loader update: downloading ${entry.url}`);
        await downloadToFile(entry.url, zipFile, { fetch: doFetch, size: entry.size, sha256: entry.sha256, onProgress: progress });
        Object.assign(status, { state: 'verifying' });
        changed();
        const { appDir: staged } = await extractAppZip(zipFile, stage);
        fs.rmSync(zipFile, { force: true });
        checkStagedApp(staged, { version: entry.version, channel });
        Object.assign(status, { state: 'installing' });
        changed();
        await launchHelper(staged, token);
        Object.assign(status, { state: 'quitting' });
        changed();
        quit();
        return { ok: true };
      } catch (err) {
        try { fs.rmSync(zipFile, { force: true }); } catch {}
        try { fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 }); } catch {}
        for (const f of [`helper-${token}.js`, `job-${token}.json`]) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch {} }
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
    if (isPackaged) cleanup([updated, failed].filter(Boolean));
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
    check, update, started,
    downloadPage: () => releasePage(entry ? entry.version : null),
    status: () => ({ ...status }),
  };
}

module.exports = {
  APP_NAME, EXE_NAME, SHIPPED, ASAR, REPO, INDEX_FILE, MAGIC, CHANNELS, LIMITS, BACKUP_PREFIX, UpdateError,
  parseVersion, compareVersions, channelOf, releaseUrlProblem, releaseUrl, releasePage,
  message, signIndex, verifyIndex, validateIndex, parseIndex, createState, pickUpdate,
  downloadToFile, extractAppZip, readAsarPackage, checkStagedApp, parseShipped, installProblem, create,
};
