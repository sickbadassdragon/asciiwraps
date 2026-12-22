'use strict';
/* The .asciimod format: reading, checking and the signed message. Kept free
   of Electron, so the app (scriptmods.js), the signing scripts
   (scripts/sign-mod.js, scripts/build-builtin-mods.js) and plain-node tests
   (scripts/scriptmod-tests.js) share exactly the same code.

   An .asciimod file is a zip (read with pack-install.js's own zip reader and
   all its checks) holding, at its top and nothing else:
     manifest.json   format 1: { format: 1, id, name, version, author,
                       description, main: "mod.js", worker?: "worker.js",
                       network?: ["https://api.example.com", "wss://..."] }
                     format 2: the same, plus
                       type: "Game Optimization" | "Interface" | "Utility" | "Other"  (required)
                       details?: longer text, defaultEnabled?: bool,
                       experimental?: bool, offKey?: "lazyState" or ["a", "b"],
                       patches?: "patches.json", page?: "page.js",
                       pageOff?: "<short stop code>", css?: "style.css",
                       data?: "tiles" (a folder of data files; see below),
                       system?: bool (see "System mods" below)
                     and "main" becomes optional (a mod names at least one of
                     main, patches, page and css).
                     either format: share?: { noun, button, fields, map?,
                     handler? } (what the mod receives and makes share links
                     for; share-link.js checks it, and it needs "main" and an
                     id share links can carry; handler: a .js file of its own)
     the files       only the files the manifest names (main, worker,
                     patches, page, css, share.handler)
     signature.txt   optional: base64 Ed25519 signature (signed mods)

   The signed message is
     "asciimod-v1\n" (format 1) or "asciimod-v2\n" (format 2)
     + sha256 hex of the canonical manifest JSON (keys sorted at every level,
       no whitespace) + "\n"
     + for each file the manifest names, sorted by name: "<name>\t<sha256 hex>\n"
   so a signature covers every file and the whole manifest, its network list
   included. A format 2 mod's data folder ("data": "<folder>") adds one line
   per file in it, named "<folder>/<file>", sorted with the others.

   Data folders: files the mod's page script reads (pre-made tables, terrain
   tiles), never run as code. Only a mod installed as a folder can have one
   (an .asciimod zip has no folders: such a manifest is refused there), only
   a Verified mod that changes the game's code may name one, and the app
   serves its files to the game's page only while that mod's game code runs
   (scriptmods.dataFile). The hash of that message (messageHash) is what the player
   approves; a mod that changes in any way must be approved again.

   Trust rule: patches, page and css change the game's own code or page
   (changesGameCode). Only a mod whose signature verifies against a trusted
   key may do that; the app refuses to install any other such mod and never
   runs those parts (gameCodeProblem).

   System mods: "system": true (format 2 only) asks for a part of the app
   rather than a mod: always on, never asked about, hidden from the mod list,
   never switched off, deleted or removed by the mod index. The flag alone
   gives nothing: scriptmods.js honours it only for a bundled mod
   (builtin-mods\<id>\) whose installed copy is exactly the bundled one,
   signed with the official key; anything else claiming it is an ordinary
   mod. A system mod may only change the game's code (patches, page, css):
   no "main", "worker" or "network", since it runs without asking.

   Which key: describe() (and readPackage/readFolder) take the official keys
   and, apart from them, deviceKeys (this PC's own key, trusted only on this
   PC in developer mode). The result's signer says which one verified:
   'official', 'device' or null. verified is true for either; whatever only
   official mods get (bundled mods, the mod index) checks signer. */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const policy = require('./mod-policy.js');
const shareLink = require('./share-link.js');

const FORMAT = 2;                   // the newest; 1 is still read
const FORMATS = [1, 2];
const MAGIC = 'asciimod-v1\n';
const MAGIC_V2 = 'asciimod-v2\n';
const MANIFEST = 'manifest.json';
const SIGNATURE = 'signature.txt';
const ID = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}\.(js|json|css)$/;
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
// What the "__asciilandsPerfOff" part a mod checks may be called: a plain
// property name (camelCase, as the game patches use).
const OFF_KEY = /^[a-z][A-Za-z0-9]{0,40}$/;
// A data folder's name, and the names of the files in it (no folders below it).
const DATA_DIR = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const DATA_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}(\.[A-Za-z0-9]{1,8})?$/;
const isDataDir = name => typeof name === 'string' && DATA_DIR.test(name) && !DEVICE.test(name);
const isDataFile = name => typeof name === 'string' && DATA_FILE.test(name) && !DEVICE.test(name.split('.')[0]);
const TYPES = ['Game Optimization', 'Interface', 'Utility', 'Other'];
const LIMITS = {
  manifest: 64 * 1024, script: 2 * 1024 * 1024, total: 4 * 1024 * 1024, signature: 1024, network: 16, entries: 8,
  details: 4000, pageOff: 4000,
  // A data folder: how many files, each one's and all of them together's size.
  dataFiles: 1024, dataFile: 4 * 1024 * 1024, dataTotal: 64 * 1024 * 1024,
  patches: 64, edits: 64, find: 64 * 1024, replace: 512 * 1024,
};
const FIELDS_V1 = ['format', 'id', 'name', 'version', 'author', 'description', 'main', 'worker', 'network', 'license', 'homepage', 'share'];
const FIELDS = {
  1: new Set(FIELDS_V1),
  2: new Set([...FIELDS_V1, 'type', 'details', 'defaultEnabled', 'experimental', 'offKey', 'patches', 'page', 'pageOff', 'css', 'data', 'system']),
};
// The files a manifest can name, and the extension each must have.
const FILE_KINDS = { main: '.js', worker: '.js', patches: '.json', page: '.js', css: '.css' };

class ModError extends Error {}
const refuse = message => { throw new ModError(message); };
const short = text => { const s = String(text); return s.length > 80 ? s.slice(0, 77) + '...' : s; };
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

// ---------------------------------------------------------------- canonical JSON
// Keys sorted (by UTF-16 code unit) at every level, no whitespace; arrays in
// their own order.
function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) refuse('manifest.json holds a number that is not finite.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  return refuse('manifest.json holds a value JSON cannot hold.');
}

// files: { name: Buffer|string }, every file the manifest names. Returns
// the message as a Buffer. The prefix follows the manifest's format.
function signedMessage(manifest, scripts) {
  const names = Object.keys(scripts).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const magic = manifest && manifest.format === 2 ? MAGIC_V2 : MAGIC;
  let text = magic + sha256(canonicalJson(manifest)) + '\n';
  for (const name of names) text += `${name}\t${sha256(scripts[name])}\n`;
  return Buffer.from(text, 'utf8');
}
const messageHash = message => sha256(message);

// ---------------------------------------------------------------- signatures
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
// signatureText: the text of signature.txt. keys: PEM strings or KeyObjects.
function verifySignature(message, signatureText, keys) {
  const text = String(signatureText || '').trim();
  if (!/^[A-Za-z0-9+/]{86}==$/.test(text)) return false;    // 64 bytes of base64
  const sig = Buffer.from(text, 'base64');
  if (sig.length !== 64) return false;
  return publicKeys(keys).some(key => {
    try { return crypto.verify(null, message, key, sig); } catch { return false; }
  });
}
// The signing script's half: privateKey is a PEM string or KeyObject.
function sign(message, privateKey) {
  return crypto.sign(null, message, privateKey).toString('base64');
}

// ---------------------------------------------------------------- manifest
const text = (v, field, most, required) => {
  if (v === undefined || v === null || v === '') {
    if (required) refuse(`manifest.json needs a "${field}".`);
    return '';
  }
  if (typeof v !== 'string') refuse(`manifest.json: "${field}" must be text.`);
  const s = v.trim();
  if (s.length > most) refuse(`manifest.json: "${field}" is longer than ${most} characters.`);
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(s)) refuse(`manifest.json: "${field}" holds control characters.`);
  return s;
};
const isModId = id => typeof id === 'string' && ID.test(id) && !DEVICE.test(id);
const isFileName = (name, ext) => typeof name === 'string' && FILE_NAME.test(name) && !DEVICE.test(name.slice(0, name.lastIndexOf('.')))
  && (!ext || name.toLowerCase().endsWith(ext) && name.endsWith(ext));
const isScriptName = name => isFileName(name, '.js');
const flag = (v, field) => {
  if (v === undefined) return false;
  if (typeof v !== 'boolean') refuse(`manifest.json: "${field}" must be true or false.`);
  return v;
};

// The manifest, checked: returns a clean copy (the signed message is made
// from the manifest as written, not from this copy).
function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) refuse('manifest.json must be an object ({ ... }).');
  if (!FORMATS.includes(manifest.format)) refuse(`manifest.json must say "format": ${FORMATS.join(' or ')}.`);
  const v2 = manifest.format === 2;
  for (const key of Object.keys(manifest)) if (!FIELDS[manifest.format].has(key)) refuse(`manifest.json has a field this app does not know: "${short(key)}".`);
  if (!isModId(manifest.id)) refuse('manifest.json: "id" must be 2 to 48 lower-case letters, digits, "_" or "-", starting with a letter or digit.');
  const out = {
    format: manifest.format,
    id: manifest.id,
    name: text(manifest.name, 'name', 80, true),
    version: text(manifest.version, 'version', 32, true),
    author: text(manifest.author, 'author', 80, true),
    description: text(manifest.description, 'description', 1000, false),
    license: text(manifest.license, 'license', 80, false),
    homepage: text(manifest.homepage, 'homepage', 200, false),
    // Format 1 had no type: it reads as "Other".
    type: 'Other',
    details: '',
    defaultEnabled: false,
    experimental: false,
    offKey: null,                   // the first of offKeys (or null)
    offKeys: [],
    main: manifest.main === undefined && v2 ? null : manifest.main,
    worker: manifest.worker === undefined ? null : manifest.worker,
    patches: null,
    page: null,
    pageOff: '',
    css: null,
    data: null,
    system: false,
    network: [],
    share: null,
    changesGameCode: false,
  };
  if (v2) {
    if (manifest.type === undefined) refuse(`manifest.json needs a "type": one of ${TYPES.map(t => `"${t}"`).join(', ')}.`);
    if (!TYPES.includes(manifest.type)) refuse(`manifest.json: "type" must be one of ${TYPES.map(t => `"${t}"`).join(', ')}.`);
    out.type = manifest.type;
    out.details = text(manifest.details, 'details', LIMITS.details, false);
    out.defaultEnabled = flag(manifest.defaultEnabled, 'defaultEnabled');
    out.experimental = flag(manifest.experimental, 'experimental');
    if (manifest.offKey !== undefined) {
      // One name, or a list of up to 8 (a mod whose patches check several).
      const list = Array.isArray(manifest.offKey) ? manifest.offKey : [manifest.offKey];
      const bad = !list.length || list.length > 8 || new Set(list).size !== list.length
        || list.some(k => typeof k !== 'string' || !OFF_KEY.test(k) || k === 'all');
      if (bad) refuse('manifest.json: "offKey" must be a name (or a list of up to 8 different names) of 1 to 41 letters and digits, starting with a lower-case letter (not "all").');
      out.offKeys = list.slice();
      out.offKey = list[0];
    }
    for (const kind of ['patches', 'page', 'css']) {
      if (manifest[kind] === undefined) continue;
      if (!isFileName(manifest[kind], FILE_KINDS[kind])) refuse(`manifest.json: "${kind}" must name a ${FILE_KINDS[kind]} file at the top of the mod (letters, digits, "_" or "-").`);
      out[kind] = manifest[kind];
    }
    if (manifest.pageOff !== undefined) {
      if (out.page === null) refuse('manifest.json: "pageOff" needs a "page".');
      if (typeof manifest.pageOff !== 'string') refuse('manifest.json: "pageOff" must be text (a short script).');
      if (manifest.pageOff.length > LIMITS.pageOff) refuse(`manifest.json: "pageOff" is longer than ${LIMITS.pageOff} characters.`);
      if (/[\x00-\x08\x0b-\x1f\x7f]/.test(manifest.pageOff)) refuse('manifest.json: "pageOff" holds control characters.');
      out.pageOff = manifest.pageOff;
    }
    out.changesGameCode = !!(out.patches || out.page || out.css);
    if (manifest.data !== undefined) {
      if (!isDataDir(manifest.data)) refuse('manifest.json: "data" must name a folder of the mod: 1 to 32 lower-case letters, digits, "_" or "-".');
      if (!out.changesGameCode) refuse('manifest.json: "data" needs a "page" or "patches" (only the game\'s page reads it).');
      out.data = manifest.data;
    }
    out.system = flag(manifest.system, 'system');
    if (out.system && (out.main !== null || manifest.worker !== undefined || manifest.network !== undefined)) {
      refuse('manifest.json: a "system" mod only changes the game\'s code; it cannot have "main", "worker" or "network".');
    }
    if (out.system && !out.changesGameCode) refuse('manifest.json: a "system" mod needs "patches", "page" or "css".');
    if (out.main === null && !out.changesGameCode) refuse('manifest.json must name at least one of "main", "patches", "page" and "css".');
  }
  if (out.main !== null && !isScriptName(out.main)) refuse('manifest.json: "main" must name a .js file at the top of the mod (letters, digits, "_" or "-").');
  if (out.worker !== null) {
    if (!isScriptName(out.worker)) refuse('manifest.json: "worker" must name a .js file at the top of the mod.');
    if (out.main === null) refuse('manifest.json: "worker" needs a "main".');
  }
  const named = fileNames(out).map(n => n.toLowerCase());
  if (new Set(named).size !== named.length) {
    if (out.worker && out.worker.toLowerCase() === out.main.toLowerCase()) refuse('manifest.json: "worker" and "main" must be different files.');
    refuse('manifest.json names the same file twice.');
  }
  if (manifest.network !== undefined) {
    if (!Array.isArray(manifest.network)) refuse('manifest.json: "network" must be a list of addresses.');
    if (manifest.network.length > LIMITS.network) refuse(`manifest.json: "network" lists more than ${LIMITS.network} addresses.`);
    for (const entry of manifest.network) {
      const { origin, error } = policy.checkDeclaredOrigin(entry);
      if (error) refuse(`manifest.json: network address "${short(entry)}" ${error}.`);
      if (!out.network.includes(origin)) out.network.push(origin);
    }
  }
  if (manifest.share !== undefined) {
    if (out.main === null) refuse('manifest.json: "share" needs a "main" (the script that receives what is shared).');
    if (!shareLink.isModId(out.id)) refuse('manifest.json: a mod with "share" needs an id of lower-case letters, digits and "-" only (share links cannot carry "_").');
    try { out.share = shareLink.validateShare(manifest.share); }
    catch (err) { refuse(`manifest.json: ${err.message}`); }
    if (out.share.handler && named.includes(out.share.handler.toLowerCase())) refuse('manifest.json: "share.handler" must be a file of its own (not "main", "worker" or another file the manifest names).');
  }
  return out;
}
// Every file a (checked) manifest names, in a fixed order (the share
// handler last).
const fileNames = m => [...Object.keys(FILE_KINDS).map(kind => m[kind]), m.share && m.share.handler].filter(Boolean);
const scriptNames = fileNames;

// ---------------------------------------------------------------- patches.json
// [{ id, file, edits: [{ find, replace }], append? }], checked strictly.
// file: "game_web_app.js" or "browserlands/<name>.js". Returns a clean copy.
const PATCH_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PATCH_FILE = /^(game_web_app\.js|browserlands\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.js)$/;
function validatePatches(value, name = 'patches.json') {
  if (!Array.isArray(value)) refuse(`${name} must be a list ([ ... ]) of patches.`);
  if (!value.length) refuse(`${name} holds no patches.`);
  if (value.length > LIMITS.patches) refuse(`${name} holds more than ${LIMITS.patches} patches.`);
  const ids = new Set();
  return value.map((patch, i) => {
    const where = `${name}, patch ${i + 1}`;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) refuse(`${where} must be an object.`);
    for (const key of Object.keys(patch)) if (!['id', 'file', 'edits', 'append'].includes(key)) refuse(`${where} has a field this app does not know: "${short(key)}".`);
    if (typeof patch.id !== 'string' || !PATCH_ID.test(patch.id)) refuse(`${where}: "id" must be 1 to 48 lower-case letters, digits or "-".`);
    if (ids.has(patch.id)) refuse(`${name} has the patch id "${patch.id}" twice.`);
    ids.add(patch.id);
    if (typeof patch.file !== 'string' || !PATCH_FILE.test(patch.file)) refuse(`${where}: "file" must be "game_web_app.js" or "browserlands/<name>.js".`);
    if (!Array.isArray(patch.edits) || !patch.edits.length) refuse(`${where}: "edits" must be a list of at least one { "find", "replace" }.`);
    if (patch.edits.length > LIMITS.edits) refuse(`${where} has more than ${LIMITS.edits} edits.`);
    const edits = patch.edits.map((edit, j) => {
      const at = `${where}, edit ${j + 1}`;
      if (!edit || typeof edit !== 'object' || Array.isArray(edit)) refuse(`${at} must be an object.`);
      for (const key of Object.keys(edit)) if (key !== 'find' && key !== 'replace') refuse(`${at} has a field this app does not know: "${short(key)}".`);
      if (typeof edit.find !== 'string' || !edit.find) refuse(`${at}: "find" must be text that is not empty.`);
      if (edit.find.length > LIMITS.find) refuse(`${at}: "find" is longer than ${LIMITS.find} characters.`);
      if (typeof edit.replace !== 'string') refuse(`${at}: "replace" must be text.`);
      if (edit.replace.length > LIMITS.replace) refuse(`${at}: "replace" is longer than ${LIMITS.replace} characters.`);
      return { find: edit.find, replace: edit.replace };
    });
    const out = { id: patch.id, file: patch.file, edits };
    if (patch.append !== undefined) {
      if (typeof patch.append !== 'string') refuse(`${where}: "append" must be text.`);
      if (patch.append.length > LIMITS.replace) refuse(`${where}: "append" is longer than ${LIMITS.replace} characters.`);
      out.append = patch.append;
    }
    return out;
  });
}

// Why a mod's game-code parts may not run (or be installed), or null.
const GAME_CODE_REFUSAL = 'Only Verified mods may change the game\'s code';
function gameCodeProblem(info) {
  if (!info || !info.manifest.changesGameCode || info.verified) return null;
  return `${GAME_CODE_REFUSAL}: it names ${['patches', 'page', 'css'].filter(k => info.manifest[k]).map(k => `"${k}"`).join(', ')}, but it is not signed with a trusted key.`;
}

const decoder = new TextDecoder('utf-8', { fatal: true });
function parseManifest(bytes) {
  let value;
  try { value = JSON.parse(decoder.decode(bytes).replace(/^﻿/, '')); }
  catch (err) { return refuse(`manifest.json is not valid UTF-8 JSON: ${short(err.message)}`); }
  return value;
}
function checkScriptText(name, bytes) {
  try { return decoder.decode(bytes); } catch { return refuse(`${name} is not UTF-8 text.`); }
}
function parsePatchesFile(name, bytes) {
  let value;
  try { value = JSON.parse(decoder.decode(bytes).replace(/^\uFEFF/, '')); }
  catch (err) { return refuse(`${name} is not valid UTF-8 JSON: ${short(err.message)}`); }
  return validatePatches(value, name);
}

// What a mod is, from its parts. raw: the parsed manifest as written;
// scripts: { name: Buffer }, every file it names; signature: text or null.
// patches: the checked patches.json, or null.
// deviceKeys: this device's own key (developer mode, scriptmods.js), kept
// apart from keys: a signature that verifies only with it is verified with
// signer 'device'; one that verifies with keys has signer 'official'.
function describe(raw, scripts, signature, keys, data = null, deviceKeys = null) {
  const manifest = validateManifest(raw);
  if (manifest.data && !data) refuse(`The manifest names a data folder ("${manifest.data}"), which only a mod installed as a folder can have.`);
  const signedFiles = { ...scripts };
  if (manifest.data) for (const [name, bytes] of Object.entries(data)) signedFiles[manifest.data + '/' + name] = bytes;
  const message = signedMessage(raw, signedFiles);
  const signed = signature !== null && signature !== undefined;
  const official = signed && verifySignature(message, signature, keys);
  const device = signed && !official && !!deviceKeys && verifySignature(message, signature, deviceKeys);
  const verified = official || device;
  const patches = manifest.patches ? parsePatchesFile(manifest.patches, scripts[manifest.patches]) : null;
  return {
    manifest, scripts, files: scripts, data: manifest.data ? data : null, patches, signature: signed ? String(signature).trim() : null,
    signed, verified, signer: official ? 'official' : device ? 'device' : null, message, hash: messageHash(message),
  };
}

// ---------------------------------------------------------------- reading
// An .asciimod file. Returns describe()'s result plus { manifestBytes, bytes }. Anything but
// manifest.json, signature.txt and the scripts the manifest names is refused.
async function readPackage(file, keys, { deviceKeys = null } = {}) {
  const zip = require('./pack-install.js');
  const fh = await fsp.open(file, 'r');
  try {
    let index;
    try { index = await zip.readZipIndex(fh); }
    catch (err) { return refuse(String(err && err.message || err)); }
    const { entries, fileSize } = index;
    if (entries.length > LIMITS.entries) refuse(`It holds ${entries.length} entries; an .asciimod holds only manifest.json, the files it names and signature.txt.`);
    const byName = new Map();
    for (const e of entries) {
      if (e.dir || e.name.includes('/')) refuse(`"${short(e.name)}" is in a folder; an .asciimod keeps its files at the top.`);
      const key = e.name.toLowerCase();
      if (byName.has(key)) refuse(`"${short(e.name)}" is in it twice.`);
      byName.set(key, e);
    }
    const read = async (e, most) => {
      if (e.size > most) refuse(`${e.name} is larger than ${Math.round(most / 1024)} KB.`);
      try { return await zip.entryData(fh, e, fileSize); }
      catch (err) { return refuse(String(err && err.message || err)); }
    };
    const manifestEntry = entries.find(e => e.name === MANIFEST);
    if (!manifestEntry) refuse('There is no manifest.json at its top, so it is not a script mod.');
    const manifestBytes = await read(manifestEntry, LIMITS.manifest);
    const raw = parseManifest(manifestBytes);
    const manifest = validateManifest(raw);
    const wanted = scriptNames(manifest);
    for (const e of entries) {
      if (e.name === MANIFEST || e.name === SIGNATURE) continue;
      if (!wanted.includes(e.name)) {
        refuse(path.extname(e.name).toLowerCase() === '.js'
          ? `${e.name} is a script the manifest does not name; only the files it names ("main", "worker", "page", "share.handler") are allowed.`
          : `${e.name} is not allowed in an .asciimod (only manifest.json, the files it names and signature.txt).`);
      }
    }
    const scripts = {};
    let total = 0;
    for (const name of wanted) {
      const e = entries.find(x => x.name === name);
      if (!e) refuse(`The manifest names ${name}, which is not in it.`);
      total += e.size;
      if (total > LIMITS.total) refuse(`Its files are larger than ${LIMITS.total / 1048576} MB.`);
      scripts[name] = await read(e, LIMITS.script);
      checkScriptText(name, scripts[name]);
    }
    const sigEntry = entries.find(e => e.name === SIGNATURE);
    const signature = sigEntry ? (await read(sigEntry, LIMITS.signature)).toString('utf8') : null;
    return { ...describe(raw, scripts, signature, keys, null, deviceKeys), manifestBytes, bytes: fileSize };
  } finally { await fh.close(); }
}

// An installed mod's folder, or the folder sign-mod.js packs. Only
// manifest.json, signature.txt (unless withoutSignature) and the named
// files are read; anything else in the folder (patches.src.js, notes) is
// ignored.
function readFolder(dir, keys, { withoutSignature = false, deviceKeys = null } = {}) {
  const readLimited = (name, most) => {
    const file = path.join(dir, name);
    const st = fs.lstatSync(file);
    if (!st.isFile()) refuse(`${name} is not a plain file.`);
    if (st.size > most) refuse(`${name} is larger than ${Math.round(most / 1024)} KB.`);
    return fs.readFileSync(file);
  };
  let rawBytes;
  try { rawBytes = readLimited(MANIFEST, LIMITS.manifest); }
  catch (err) { return refuse(err instanceof ModError ? err.message : 'manifest.json is missing.'); }
  const raw = parseManifest(rawBytes);
  const manifest = validateManifest(raw);
  const scripts = {};
  let total = 0;
  for (const name of scriptNames(manifest)) {
    try { scripts[name] = readLimited(name, LIMITS.script); }
    catch (err) { refuse(err instanceof ModError ? err.message : `The manifest names ${name}, which is missing.`); }
    total += scripts[name].length;
    if (total > LIMITS.total) refuse(`Its files are larger than ${LIMITS.total / 1048576} MB.`);
    checkScriptText(name, scripts[name]);
  }
  let data = null;
  if (manifest.data) {
    const sub = path.join(dir, manifest.data);
    let entries;
    try {
      if (!fs.lstatSync(sub).isDirectory()) throw new Error();
      entries = fs.readdirSync(sub, { withFileTypes: true });
    } catch { refuse(`The manifest names the data folder "${manifest.data}", which is missing.`); }
    if (entries.length > LIMITS.dataFiles) refuse(`The data folder holds more than ${LIMITS.dataFiles} files.`);
    data = {};
    let dataTotal = 0;
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (!e.isFile()) refuse(`${manifest.data}/${short(e.name)} is not a plain file (a data folder holds only files).`);
      if (!isDataFile(e.name)) refuse(`${manifest.data}/${short(e.name)}: data file names are letters, digits, "_" or "-", with one extension.`);
      data[e.name] = readLimited(path.join(manifest.data, e.name), LIMITS.dataFile);
      dataTotal += data[e.name].length;
      if (dataTotal > LIMITS.dataTotal) refuse(`Its data folder is larger than ${LIMITS.dataTotal / 1048576} MB.`);
    }
  }
  let signature = null;
  if (!withoutSignature) {
    try { signature = readLimited(SIGNATURE, LIMITS.signature).toString('utf8'); }
    catch (err) { if (err instanceof ModError) throw err; signature = null; }
  }
  return describe(raw, scripts, signature, keys, data, deviceKeys);
}

module.exports = {
  FORMAT, FORMATS, MAGIC, MAGIC_V2, MANIFEST, SIGNATURE, LIMITS, TYPES, OFF_KEY, ModError, GAME_CODE_REFUSAL,
  canonicalJson, signedMessage, messageHash, verifySignature, sign, publicKeys,
  validateManifest, validatePatches, gameCodeProblem, fileNames, scriptNames, isModId, isScriptName, isFileName,
  readPackage, readFolder, describe, sha256, isDataDir, isDataFile,
};
