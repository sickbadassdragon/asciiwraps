'use strict';
/* Installing a theme or a sound pack from a file (.theme, .asciisound, or a
   plain .zip holding either) or from a folder. Kept free of Electron so it
   can be checked with plain node; main.js asks the player and shows the
   result.

     inspect(source)          reads the zip's index (or walks the folder),
                              checks every name, type and size, finds the
                              manifest and reads it: what would be installed
     install(plan, parent)    extracts into a temporary folder beside the
                              target, checks the result again, then renames
                              it into place (the folder it replaces is kept
                              as a backup until that has worked)

   The zip reader is this file's own: the zips the editors write (stored or
   deflated, UTF-8 names, no data descriptors, no zip64), and most others.
   Refused outright: names that are absolute, climb out with "..", have a
   drive letter, a backslash, a colon or a character Windows does not allow,
   duplicates (Windows ignores case), encrypted entries, compression other
   than stored (0) and deflate (8), zip64, more than LIMITS.entries entries
   or LIMITS.bytes unpacked (the sizes the zip declares are checked first,
   and each entry must unpack to exactly its declared size).
   Files of any type not in ALLOWED (scripts, web pages, SVG, WebAssembly,
   programs, anything without an extension) are never written; they are
   listed as skipped. Reading and unpacking are asynchronous (zlib's inflate
   runs on Node's thread pool), so the app's main thread is not held up. */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { promisify } = require('util');
const audioConfig = require('./theme-audio-config.js');

const inflateRaw = promisify(zlib.inflateRaw);

const LIMITS = { entries: 2000, bytes: 300 * 1024 * 1024, manifest: 256 * 1024 };
const ALLOWED = new Set([
  '.css', '.json', '.txt', '.md',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif',
  '.woff', '.woff2', '.ttf', '.otf',
  '.ogg', '.mp3', '.wav', '.m4a', '.aac', '.opus', '.flac', '.webm',
]);
// Left behind by the system that made the zip; skipped without a word.
const JUNK = /^(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
// Names Windows keeps for devices, with any extension.
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const KINDS = {
  theme: { manifest: 'theme.json', label: 'Theme' },
  pack: { manifest: 'pack.json', label: 'Sound pack' },
};
// What a file's extension says it is (null: look inside).
const EXTENSIONS = { '.theme': 'theme', '.asciisound': 'pack', '.zip': null };

class InstallError extends Error {}
const refuse = message => { throw new InstallError(message); };
const short = text => { const s = String(text); return s.length > 80 ? s.slice(0, 77) + '...' : s; };

// Folder names a theme or pack can have: as themes.js, and never "original"
// or "none" (the menus' "no theme" and "no pack"), nor a device name.
function isInstallId(id) {
  return typeof id === 'string' && id.length <= 64 && ID.test(id) && !/[. ]$/.test(id)
    && !['original', 'none'].includes(id.toLowerCase()) && !DEVICE.test(id);
}

// ---------------------------------------------------------------- names
// A name from a zip (or a folder), checked: { name, dir } with the name
// without a trailing "/". Throws for anything that is not a plain relative
// path inside the folder.
function cleanName(raw) {
  const name = String(raw).normalize('NFC');
  const dir = name.endsWith('/');
  const body = dir ? name.slice(0, -1) : name;
  const why = !body ? 'no name'
    : name.includes('\\') ? 'a backslash in its name'
    : name.startsWith('/') ? 'an absolute path'
    : /^[A-Za-z]:/.test(name) ? 'a drive letter'
    : name.includes(':') ? 'a colon in its name'
    : /[\x00-\x1f\x7f<>"|?*]/.test(name) ? 'a character Windows does not allow in its name'
    : name.length > 240 ? 'a name over 240 characters long'
    : null;
  if (why) refuse(`"${short(raw)}" has ${why}.`);
  for (const part of body.split('/')) {
    if (!part || part === '.' || part === '..') refuse(`"${short(raw)}" climbs out of its folder ("..", "." or an empty part).`);
    if (/[. ]$/.test(part)) refuse(`"${short(raw)}" has a part ending in a dot or a space, which Windows does not keep.`);
    if (DEVICE.test(part)) refuse(`"${short(raw)}" uses a name Windows keeps for devices.`);
  }
  return { name: body, dir };
}

// Duplicates, as Windows sees them (case ignored), and a file where another
// entry needs a folder.
function checkDuplicates(items) {
  const files = new Set();
  const dirs = new Set();
  for (const item of items) {
    const key = item.name.toLowerCase();
    if (item.dir) { dirs.add(key); continue; }
    if (files.has(key)) refuse(`"${short(item.name)}" is in it twice.`);
    files.add(key);
    const parts = key.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  for (const key of files) if (dirs.has(key)) refuse(`"${short(key)}" is both a file and a folder.`);
}

// ---------------------------------------------------------------- zip index
const decoder = new TextDecoder('utf-8', { fatal: true });
function entryName(bytes, utf8) {
  if (!utf8 && bytes.every(b => b < 0x80)) return bytes.toString('latin1');
  try { return decoder.decode(bytes); }
  catch { return refuse('A file name in it is in an encoding the app cannot read (not UTF-8).'); }
}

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

// The central directory: [{ name, dir, method, flags, crc, compSize, size,
// localOffset, nameBytes }].
async function readZipIndex(fh) {
  const { size: fileSize } = await fh.stat();
  if (fileSize < 22) refuse('This is not a zip file (it is too small).');
  const tailLength = Math.min(fileSize, 22 + 0xffff);
  const tailStart = fileSize - tailLength;
  const tail = await readAt(fh, tailLength, tailStart);
  let eocd = -1;
  for (let i = tailLength - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) refuse('This is not a zip file.');
  const disk = tail.readUInt16LE(eocd + 4);
  const cdDisk = tail.readUInt16LE(eocd + 6);
  const countHere = tail.readUInt16LE(eocd + 8);
  const count = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff
    || (eocd >= 20 && tail.readUInt32LE(eocd - 20) === 0x07064b50)) refuse('Zip64 files are not supported (the zip is too big or has too many files).');
  if (disk !== 0 || cdDisk !== 0 || countHere !== count) refuse('Zips split into several parts are not supported.');
  if (count > LIMITS.entries) refuse(`It holds ${count} entries; at most ${LIMITS.entries.toLocaleString('en')} can be installed.`);
  if (cdOffset + cdSize > tailStart + eocd) refuse('The zip file is damaged (its index is out of place).');
  const cd = await readAt(fh, cdSize, cdOffset);
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) refuse('The zip file is damaged (its index is broken).');
    const flags = cd.readUInt16LE(p + 8);
    const method = cd.readUInt16LE(p + 10);
    const crc = cd.readUInt32LE(p + 16);
    const compSize = cd.readUInt32LE(p + 20);
    const size = cd.readUInt32LE(p + 24);
    const nameLength = cd.readUInt16LE(p + 28);
    const extraLength = cd.readUInt16LE(p + 30);
    const commentLength = cd.readUInt16LE(p + 32);
    const localOffset = cd.readUInt32LE(p + 42);
    if (p + 46 + nameLength > cd.length) refuse('The zip file is damaged (its index is broken).');
    const nameBytes = cd.subarray(p + 46, p + 46 + nameLength);
    p += 46 + nameLength + extraLength + commentLength;
    const raw = entryName(nameBytes, !!(flags & 0x0800));
    const { name, dir } = cleanName(raw);
    // Bit 0: encrypted; bit 6: strong encryption; bit 13: encrypted index.
    if (flags & 0x2041) refuse(`"${short(name)}" is encrypted.`);
    if (method !== 0 && method !== 8) refuse(`"${short(name)}" is compressed with a method the app does not read (only stored and deflate).`);
    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) refuse('Zip64 files are not supported.');
    // Every entry's data comes before the index.
    if (localOffset + 30 + nameLength + compSize > cdOffset) refuse('The zip file is damaged (an entry is out of place).');
    entries.push({ name, dir, method, flags, crc, compSize, size, localOffset, nameBytes: Buffer.from(nameBytes) });
  }
  return { entries, fileSize };
}

const crc32 = (() => {
  if (typeof zlib.crc32 === 'function') return buf => zlib.crc32(buf) >>> 0;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return buf => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

// One entry's bytes, unpacked and checked against its declared size and CRC.
async function entryData(fh, entry, fileSize) {
  const head = await readAt(fh, 30, entry.localOffset);
  if (head.readUInt32LE(0) !== 0x04034b50) refuse(`The zip file is damaged ("${short(entry.name)}" is not where its index says).`);
  const nameLength = head.readUInt16LE(26);
  const extraLength = head.readUInt16LE(28);
  const localName = await readAt(fh, nameLength, entry.localOffset + 30);
  if (!localName.equals(entry.nameBytes)) refuse(`The zip file is damaged ("${short(entry.name)}" has two different names in it).`);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  if (start + entry.compSize > fileSize) refuse(`The zip file is damaged ("${short(entry.name)}" ends past the end of the file).`);
  const body = entry.compSize ? await readAt(fh, entry.compSize, start) : Buffer.alloc(0);
  let data;
  if (entry.method === 0) {
    if (entry.compSize !== entry.size) refuse(`The zip file is damaged ("${short(entry.name)}" has the wrong size).`);
    data = body;
  } else {
    try {
      // Never more than it declares: a file that unpacks to more is refused
      // as soon as it passes that size.
      data = await inflateRaw(body, { maxOutputLength: Math.max(1, entry.size) });
    } catch (err) {
      if (err && (err.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError)) refuse(`"${short(entry.name)}" unpacks to more than the size the zip declares for it.`);
      refuse(`The zip file is damaged ("${short(entry.name)}" could not be unpacked).`);
    }
    if (data.length !== entry.size) refuse(`"${short(entry.name)}" does not unpack to the size the zip declares for it.`);
  }
  if (crc32(data) !== entry.crc) refuse(`The zip file is damaged ("${short(entry.name)}" fails its checksum).`);
  return data;
}

// ---------------------------------------------------------------- folders
async function listFolder(root) {
  const items = [];
  const skipped = [];
  const walk = async (dir, prefix) => {
    const list = await fsp.readdir(dir, { withFileTypes: true });
    for (const e of list) {
      const rel = prefix + e.name;
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) { skipped.push({ name: rel, why: 'a link to somewhere else' }); continue; }
      if (e.isDirectory()) {
        const { name } = cleanName(rel + '/');
        items.push({ name, dir: true });
        await walk(full, rel + '/');
      } else if (e.isFile()) {
        const { name } = cleanName(rel);
        const st = await fsp.lstat(full);
        items.push({ name, dir: false, size: st.size, file: full });
      } else skipped.push({ name: rel, why: 'not a plain file' });
      if (items.length > LIMITS.entries) refuse(`It holds more than ${LIMITS.entries.toLocaleString('en')} files and folders; that many cannot be installed.`);
    }
  };
  await walk(root, '');
  return { items, skipped };
}

// ---------------------------------------------------------------- inspect
const parseJson = (bytes, what) => {
  let value;
  try { value = JSON.parse(Buffer.from(bytes).toString('utf8').replace(/^﻿/, '')); }
  catch (err) { return refuse(`${what} is not valid JSON: ${short(err.message)}`); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(`${what} must be an object ({ ... }).`);
  return value;
};
const text = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

// Where the manifest is: at the top, or inside the one top-level folder.
function findRoot(items) {
  const has = name => items.some(i => !i.dir && i.name.toLowerCase() === name);
  const at = prefix => ({ theme: has(prefix + 'theme.json'), pack: has(prefix + 'pack.json') });
  let found = at('');
  if (found.theme || found.pack) return { root: '', found };
  const tops = new Set(items.map(i => i.name.split('/')[0].toLowerCase()));
  const first = items.find(i => !i.dir);
  if (first && tops.size === 1 && items.every(i => i.dir || i.name.includes('/'))) {
    const top = first.name.split('/')[0];
    found = at(top.toLowerCase() + '/');
    if (found.theme || found.pack) return { root: top + '/', found };
  }
  return refuse('There is no theme.json or pack.json at its top (or inside its one top-level folder), so it is neither a theme nor a sound pack.');
}

// What would be installed from source (a file or a folder):
//   { kind, label, id, name, author, version, description, license, source,
//     sourceType, files: [{ name, size, ... }], skipped: [{ name, why }],
//     warnings: [...], bytes }
// Throws an InstallError with a message for the player when it cannot be
// installed.
async function inspect(source) {
  const abs = path.resolve(String(source || ''));
  let st;
  try { st = await fsp.stat(abs); } catch { return refuse('The file or folder could not be found.'); }
  const ext = path.extname(abs).toLowerCase();
  const isFolder = st.isDirectory();
  if (!isFolder && !(st.isFile() && Object.hasOwn(EXTENSIONS, ext))) refuse('Only .theme, .asciisound and .zip files, or a folder, can be installed.');
  const hint = isFolder ? null : EXTENSIONS[ext];

  let items, skipped = [], fileSize = 0, readManifest;
  if (isFolder) {
    ({ items, skipped } = await listFolder(abs));
    readManifest = async item => {
      if (item.size > LIMITS.manifest) refuse(`${item.name} is too large to be a manifest.`);
      return fsp.readFile(item.file);
    };
  } else {
    const fh = await fsp.open(abs, 'r');
    try {
      const index = await readZipIndex(fh);
      fileSize = index.fileSize;
      items = index.entries;
      const declared = items.reduce((n, e) => n + (e.dir ? 0 : e.size), 0);
      if (declared > LIMITS.bytes) refuse(`It unpacks to ${mb(declared)}; at most ${mb(LIMITS.bytes)} can be installed.`);
      const manifests = new Map();
      for (const e of items) if (!e.dir && /(^|\/)(theme|pack)\.json$/i.test(e.name) && e.name.split('/').length <= 2) {
        if (e.size > LIMITS.manifest) refuse(`${e.name} is too large to be a manifest.`);
        manifests.set(e, await entryData(fh, e, fileSize));
      }
      readManifest = async item => manifests.get(item);
    } finally { await fh.close(); }
  }
  checkDuplicates(items);

  // System leftovers go first, so they cannot hide the one top-level folder.
  const junk = items.filter(i => i.name.split('/').some(part => JUNK.test(part)));
  for (const i of junk) if (!i.dir) skipped.push({ name: i.name, why: 'left by the system that made it', quiet: true });
  items = items.filter(i => !junk.includes(i));

  const { root, found } = findRoot(items);
  const kind = found.theme && found.pack ? hint : found.theme ? 'theme' : 'pack';
  if (!kind) refuse('It holds both theme.json and pack.json, so it is not clear whether it is a theme or a sound pack. Name it .theme or .asciisound.');
  const warnings = [];
  if (hint && hint !== kind) warnings.push(`It is named ${ext} but holds a ${KINDS[kind].label.toLowerCase()}; it is installed as one.`);

  const files = [];
  let bytes = 0;
  for (const item of items) {
    if (item.dir) continue;
    const rel = item.name.slice(root.length);
    if (!ALLOWED.has(path.extname(rel).toLowerCase())) { skipped.push({ name: rel, why: 'a type that is never installed' }); continue; }
    files.push({ ...item, rel });
    bytes += item.size;
  }
  if (bytes > LIMITS.bytes) refuse(`It holds ${mb(bytes)}; at most ${mb(LIMITS.bytes)} can be installed.`);

  const manifestItem = items.find(i => !i.dir && i.name.toLowerCase() === (root + KINDS[kind].manifest).toLowerCase());
  const manifest = parseJson(await readManifest(manifestItem), KINDS[kind].manifest);
  if (kind === 'pack') {
    if (manifest.format !== undefined && manifest.format !== 1) warnings.push(`pack.json says format ${short(JSON.stringify(manifest.format))}; this app reads format 1, so parts of it may be ignored.`);
    const audio = files.some(f => ['sounds.json', 'music.json'].includes(f.rel.toLowerCase()));
    if (!audio) refuse('This sound pack has no sounds.json or music.json at its top.');
  }

  // The id: the manifest's, else the top-level folder's name, else the file's.
  const declaredId = text(manifest.id);
  if (declaredId && !isInstallId(declaredId)) warnings.push(`${KINDS[kind].manifest} gives the id "${short(declaredId)}", which is not a usable folder name (letters, digits, . _ -); another is used.`);
  const stem = isFolder ? path.basename(abs) : path.basename(abs, path.extname(abs));
  const id = [declaredId, root.slice(0, -1), stem].find(isInstallId);
  if (!id) refuse(`It has no usable id: give ${KINDS[kind].manifest} an "id" of letters, digits, ".", "_" or "-" (not "original" or "none").`);

  return {
    kind, label: KINDS[kind].label, id,
    name: text(manifest.name) || id, author: text(manifest.author), version: text(manifest.version),
    description: text(manifest.description), license: text(manifest.license),
    source: abs, sourceType: isFolder ? 'folder' : 'zip', fileSize,
    files, skipped, warnings, bytes,
  };
}

const mb = n => (n >= 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------------------------------------------------------------- install
// What the app would say about the installed folder: the same checks it makes
// when the theme or pack is used, collected as warnings. A sound pack that
// gives nothing to play is refused.
function validate(kind, dir) {
  const warnings = [];
  const warn = message => warnings.push(message);
  const fileFor = name => { const f = path.join(dir, name); return fs.existsSync(f) ? f : null; };
  const config = audioConfig.load(fileFor, warn);
  if (kind === 'pack' && !config) refuse('The sound pack\'s sounds.json and music.json give nothing to play (see the warnings in the sound editor).');
  if (config) {
    const wanted = audioConfig.referencedFiles(config);
    for (const folder of ['sounds', 'music']) {
      for (const name of wanted[folder]) {
        if (!fs.existsSync(path.join(dir, 'assets', 'theme', folder, ...name.split('/')))) warn(`${folder}.json names ${name}, which is not in assets/theme/${folder}/; that entry plays nothing.`);
      }
    }
  }
  if (kind === 'theme') {
    const cssFile = path.join(dir, 'custom.css');
    if (fs.existsSync(cssFile)) {
      // Loaded only here, when a theme is installed: it brings the CSS parser.
      const { stripped } = require('./recolor.js').filterThemeCss(fs.readFileSync(cssFile, 'utf8'));
      for (const what of stripped) warn(`custom.css: left out when the theme is applied (it loads a file from outside the theme): ${short(what)}`);
    }
    const palette = path.join(dir, 'palette.json');
    if (fs.existsSync(palette)) {
      let parsed;
      try { parsed = JSON.parse(fs.readFileSync(palette, 'utf8').replace(/^﻿/, '')); }
      catch { warn('palette.json is not valid JSON, so it is ignored.'); }
      if (parsed !== undefined) require('./recolor.js').normalizePalette(parsed, message => warn('palette.json: ' + message));
    }
  }
  return warnings;
}

// fs.rename, tried again for a moment: on Windows a folder cannot be renamed
// while something (an antivirus scan, a file being read) holds a file in it.
async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return await fsp.rename(from, to); }
    catch (err) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      await new Promise(resolve => setTimeout(resolve, 150 * (i + 1)));
    }
  }
}

function inside(root, rel) {
  const dest = path.resolve(root, ...rel.split('/'));
  if (!dest.startsWith(path.resolve(root) + path.sep)) refuse(`"${short(rel)}" would land outside the folder.`);
  return dest;
}

// Installs plan (from inspect) into parent\<id>\. Returns { target, warnings,
// skipped, replaced }.
async function install(plan, parent) {
  const target = path.join(parent, plan.id);
  const source = path.resolve(plan.source);
  const rel = path.relative(target, source);
  if (plan.sourceType === 'folder' && (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel)))) {
    refuse('That folder is the installed copy itself (or inside it).');
  }
  await fsp.mkdir(parent, { recursive: true });
  const stamp = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
  // Names starting with "." are never read as a theme or a pack.
  const temp = path.join(parent, `.installing-${plan.id}-${stamp}`);
  const backup = path.join(parent, `.${plan.id}.bak-${stamp}`);
  await fsp.mkdir(temp);
  let backedUp = false;
  let warnings;
  try {
    let written = 0;
    const add = n => { written += n; if (written > LIMITS.bytes) refuse(`It unpacks to more than ${mb(LIMITS.bytes)}.`); };
    if (plan.sourceType === 'folder') {
      for (const f of plan.files) {
        const dest = inside(temp, f.rel);
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        const st = await fsp.lstat(f.file);
        if (!st.isFile()) refuse(`"${short(f.rel)}" changed while it was being installed.`);
        add(st.size);
        await fsp.copyFile(f.file, dest, fs.constants.COPYFILE_EXCL);
      }
    } else {
      const fh = await fsp.open(source, 'r');
      try {
        const { size: fileSize } = await fh.stat();
        for (const f of plan.files) {
          const dest = inside(temp, f.rel);
          add(f.size);
          const data = await entryData(fh, f, fileSize);
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.writeFile(dest, data, { flag: 'wx' });
        }
      } finally { await fh.close(); }
    }
    warnings = [...plan.warnings, ...validate(plan.kind, temp)];
    if (fs.existsSync(target)) { await renameRetry(target, backup); backedUp = true; }
    await renameRetry(temp, target);
  } catch (err) {
    await fsp.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    if (backedUp) await renameRetry(backup, target).catch(() => {});
    throw err;
  }
  if (backedUp) await fsp.rm(backup, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  return { target, warnings, skipped: plan.skipped, replaced: backedUp };
}

// Whether a path someone dropped or picked can be installed at all (the
// app's IPC channel takes nothing else): an absolute path to a .theme,
// .asciisound or .zip file, or to a folder.
function installablePath(p) {
  if (typeof p !== 'string' || !p || p.length > 1024 || !path.isAbsolute(p) || /[\x00-\x1f]/.test(p)) return false;
  let st;
  try { st = fs.statSync(p); } catch { return false; }
  return st.isDirectory() || (st.isFile() && Object.hasOwn(EXTENSIONS, path.extname(p).toLowerCase()));
}

module.exports = {
  inspect, install, validate, installablePath, isInstallId, cleanName, readZipIndex, entryData,
  InstallError, LIMITS, ALLOWED, KINDS, EXTENSIONS, mb,
};
