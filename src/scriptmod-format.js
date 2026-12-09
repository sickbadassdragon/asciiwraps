'use strict';
/* The .asciimod format: reading, checking and the signed message. Kept free
   of Electron, so the app (scriptmods.js), the signing script
   (scripts/sign-mod.js) and plain-node tests (scripts/scriptmod-tests.js)
   share exactly the same code.

   An .asciimod file is a zip (read with pack-install.js's own zip reader and
   all its checks) holding, at its top and nothing else:
     manifest.json   { format: 1, id, name, version, author, description,
                       main: "mod.js", worker?: "worker.js",
                       network?: ["https://api.example.com", "wss://..."] }
     the scripts     only the .js files the manifest names (main, worker)
     signature.txt   optional: base64 Ed25519 signature (signed mods)

   The signed message is
     "asciimod-v1\n"
     + sha256 hex of the canonical manifest JSON (keys sorted at every level,
       no whitespace) + "\n"
     + for each script, sorted by name: "<name>\t<sha256 hex>\n"
   so a signature covers the scripts and the whole manifest, its network list
   included. The hash of that message (messageHash) is what the player
   approves; a mod that changes in any way must be approved again. */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const policy = require('./mod-policy.js');

const FORMAT = 1;
const MAGIC = 'asciimod-v1\n';
const MANIFEST = 'manifest.json';
const SIGNATURE = 'signature.txt';
const ID = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const SCRIPT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}\.js$/;
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const LIMITS = { manifest: 64 * 1024, script: 2 * 1024 * 1024, total: 4 * 1024 * 1024, signature: 1024, network: 16, entries: 4 };
const FIELDS = new Set(['format', 'id', 'name', 'version', 'author', 'description', 'main', 'worker', 'network', 'license', 'homepage']);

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

// scripts: { name: Buffer|string }. Returns the message as a Buffer.
function signedMessage(manifest, scripts) {
  const names = Object.keys(scripts).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let text = MAGIC + sha256(canonicalJson(manifest)) + '\n';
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
const isScriptName = name => typeof name === 'string' && SCRIPT.test(name) && !DEVICE.test(name.slice(0, -3));

// The manifest, checked: returns a clean copy (the signed message is made
// from the manifest as written, not from this copy).
function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) refuse('manifest.json must be an object ({ ... }).');
  for (const key of Object.keys(manifest)) if (!FIELDS.has(key)) refuse(`manifest.json has a field this app does not know: "${short(key)}".`);
  if (manifest.format !== FORMAT) refuse(`manifest.json must say "format": ${FORMAT}.`);
  if (!isModId(manifest.id)) refuse('manifest.json: "id" must be 2 to 48 lower-case letters, digits, "_" or "-", starting with a letter or digit.');
  const out = {
    format: FORMAT,
    id: manifest.id,
    name: text(manifest.name, 'name', 80, true),
    version: text(manifest.version, 'version', 32, true),
    author: text(manifest.author, 'author', 80, true),
    description: text(manifest.description, 'description', 1000, false),
    license: text(manifest.license, 'license', 80, false),
    homepage: text(manifest.homepage, 'homepage', 200, false),
    main: manifest.main,
    worker: manifest.worker === undefined ? null : manifest.worker,
    network: [],
  };
  if (!isScriptName(out.main)) refuse('manifest.json: "main" must name a .js file at the top of the mod (letters, digits, "_" or "-").');
  if (out.worker !== null) {
    if (!isScriptName(out.worker)) refuse('manifest.json: "worker" must name a .js file at the top of the mod.');
    if (out.worker.toLowerCase() === out.main.toLowerCase()) refuse('manifest.json: "worker" and "main" must be different files.');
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
  return out;
}
const scriptNames = m => (m.worker ? [m.main, m.worker] : [m.main]);

const decoder = new TextDecoder('utf-8', { fatal: true });
function parseManifest(bytes) {
  let value;
  try { value = JSON.parse(decoder.decode(bytes).replace(/^﻿/, '')); }
  catch (err) { return refuse(`manifest.json is not valid UTF-8 JSON: ${short(err.message)}`); }
  return value;
}
function checkScriptText(name, bytes) {
  try { decoder.decode(bytes); } catch { refuse(`${name} is not UTF-8 text.`); }
}

// What a mod is, from its parts. raw: the parsed manifest as written;
// scripts: { name: Buffer }; signature: text or null.
function describe(raw, scripts, signature, keys) {
  const manifest = validateManifest(raw);
  const message = signedMessage(raw, scripts);
  const signed = signature !== null && signature !== undefined;
  const verified = signed && verifySignature(message, signature, keys);
  return {
    manifest, scripts, signature: signed ? String(signature).trim() : null,
    signed, verified, message, hash: messageHash(message),
  };
}

// ---------------------------------------------------------------- reading
// An .asciimod file. Returns describe()'s result plus { manifestBytes, bytes }. Anything but
// manifest.json, signature.txt and the scripts the manifest names is refused.
async function readPackage(file, keys) {
  const zip = require('./pack-install.js');
  const fh = await fsp.open(file, 'r');
  try {
    let index;
    try { index = await zip.readZipIndex(fh); }
    catch (err) { return refuse(String(err && err.message || err)); }
    const { entries, fileSize } = index;
    if (entries.length > LIMITS.entries) refuse(`It holds ${entries.length} entries; an .asciimod holds only manifest.json, its scripts and signature.txt.`);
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
          ? `${e.name} is a script the manifest does not name; only "main" and "worker" are allowed.`
          : `${e.name} is not allowed in an .asciimod (only manifest.json, the scripts it names and signature.txt).`);
      }
    }
    const scripts = {};
    let total = 0;
    for (const name of wanted) {
      const e = entries.find(x => x.name === name);
      if (!e) refuse(`The manifest names ${name}, which is not in it.`);
      total += e.size;
      if (total > LIMITS.total) refuse(`Its scripts are larger than ${LIMITS.total / 1048576} MB.`);
      scripts[name] = await read(e, LIMITS.script);
      checkScriptText(name, scripts[name]);
    }
    const sigEntry = entries.find(e => e.name === SIGNATURE);
    const signature = sigEntry ? (await read(sigEntry, LIMITS.signature)).toString('utf8') : null;
    return { ...describe(raw, scripts, signature, keys), manifestBytes, bytes: fileSize };
  } finally { await fh.close(); }
}

// An installed mod's folder, or the folder sign-mod.js packs. Only
// manifest.json, signature.txt (unless withoutSignature) and the named
// scripts are read; anything else in the folder is ignored.
function readFolder(dir, keys, { withoutSignature = false } = {}) {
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
  for (const name of scriptNames(manifest)) {
    try { scripts[name] = readLimited(name, LIMITS.script); }
    catch (err) { refuse(err instanceof ModError ? err.message : `The manifest names ${name}, which is missing.`); }
    checkScriptText(name, scripts[name]);
  }
  let signature = null;
  if (!withoutSignature) {
    try { signature = readLimited(SIGNATURE, LIMITS.signature).toString('utf8'); }
    catch (err) { if (err instanceof ModError) throw err; signature = null; }
  }
  return describe(raw, scripts, signature, keys);
}

module.exports = {
  FORMAT, MAGIC, MANIFEST, SIGNATURE, LIMITS, ModError,
  canonicalJson, signedMessage, messageHash, verifySignature, sign, publicKeys,
  validateManifest, scriptNames, isModId, isScriptName, readPackage, readFolder, describe, sha256,
};
