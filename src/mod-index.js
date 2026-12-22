'use strict';
/* The mod index: which mods exist, and which were taken away. Kept free of
   Electron, so scripts/mod-index-tests.js checks it with plain node and a
   mocked fetch; main.js wires it to scriptmods.js. Format and the owner's
   workflow: docs/app/mod-index.md.

   Three files, in the GitHub repository's index\ folder, fetched from
   INDEX_BASE_URL (one constant):
     mods.json      { format: 1, kind: "mods", sequence, generated?,
                      mods: [{ id, name, version, type, autoDownload, url,
                               sha256, size, share? }] }
                    share: the mod's manifest "share" as build-index copies it
                    (share-link.js validateShare), for the share links' web
                    page; the app itself reads the installed mod's own.
     removed.json   { format: 1, kind: "removed", sequence,
                      removed: [{ id, reason?, date? }] }
     uri.json       { format: 1, kind: "uri", sequence, generated?,
                      routes: { <route>: <mod id> } }
                    the share links' names (share-link.js): a link
                    asciiwraps://uri/<route>/<data> goes to that mod. Routes
                    /^[a-z0-9][a-z0-9-]{0,31}$/, ids as share-link.js's
                    isModId, at most 500, each id once. The app also ships
                    a copy (index\uri.json in the app, BUNDLED), seeded
                    like a fetched one, so links work offline and on a first
                    run.
   each with a detached signature beside it (mods.json.sig, removed.json.sig, uri.json.sig):
   base64 Ed25519, by the same key as the mods (src/mod-signing-key.js), over
     "asciiwraps-index-v1\n" + kind + "\n" + the file's exact bytes
   (the kind in the message, so one file's signature never passes for
   another's).

   Why these rules:
   - A file is used only when its signature verifies and its sequence is
     not lower than the highest this app accepted before (state.json beside
     the cached copies): an old signed file served again (a rollback, which
     could bring back a removed mod or an old version) is refused. The same
     sequence is accepted only with the same bytes.
   - The last good copy of each is kept (userData\mod-index\). Offline, or
     when GitHub does not answer within FETCH_TIMEOUT_MS, the app starts with
     what is installed and the cached copies, and tries again next launch.
   - A removed index that does not verify is ignored: nothing is ever taken
     out on unsigned data. Removals apply whatever the auto-update setting
     says: the mod is uninstalled, blocked from every install path (index,
     .asciimod file, drag and drop) and never seeded if bundled.
   - Packages are fetched only over https from GitHub's own hosts
     (ALLOWED_HOSTS; redirects are followed by hand and each hop checked),
     with no cookies (Node's fetch has no cookie jar) and nothing about the
     player. A package must have exactly the size and sha256 the signed
     index says, unpack to a mod folder (extractPackage: only the files its
     manifest names, its data folder and signature.txt), and that mod's own
     signature.txt must verify; it is then installed the way bundled mods
     are (mod-folder.js installFromIndex: a temporary folder first).
   - Auto-update, two settings, both on by default. "Auto update
     optimizations": every autoDownload mod that is not installed, not
     removed and not deleted by the player is downloaded, and installed ones
     (bundled ones included) whose index version is newer are updated.
     "Auto update mods": the other index mods the player downloaded are
     updated. A mod without autoDownload is downloaded only when the player
     asks (download()). With a setting off, its mods are neither downloaded
     nor updated on their own; removals always apply. */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const format = require('./scriptmod-format.js');
const modFolder = require('./mod-folder.js');
const shareLink = require('./share-link.js');

const INDEX_BASE_URL = 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/';
// GitHub's own hosts. Release assets are served from github.com, which
// redirects to objects.githubusercontent.com or (since 2025)
// release-assets.githubusercontent.com.
const ALLOWED_HOSTS = new Set([
  'github.com', 'objects.githubusercontent.com', 'raw.githubusercontent.com', 'release-assets.githubusercontent.com',
]);
const KINDS = { mods: 'mods.json', removed: 'removed.json', uri: 'uri.json' };
// The kinds the app ships a copy of (bundledDir): only the share links' routes.
const BUNDLED = ['uri'];
const MAGIC = 'asciiwraps-index-v1\n';
const FETCH_TIMEOUT_MS = 8000;
const PACKAGE_TIMEOUT_MS = 180000;
const MAX_REDIRECTS = 5;
const LIMITS = {
  index: 1024 * 1024, signature: 1024, entries: 500, package: 128 * 1024 * 1024,
  reason: 300, date: 40, packageEntries: 1100,
};
const SHA256 = /^[0-9a-f]{64}$/;

class IndexError extends Error {}
const refuse = message => { throw new IndexError(message); };
const short = s => { s = String(s); return s.length > 80 ? s.slice(0, 77) + '...' : s; };

// ---------------------------------------------------------------- addresses
// Why a package or index address may not be fetched, or null.
function urlProblem(url) {
  let u;
  try { u = new URL(String(url)); } catch { return 'it is not an address'; }
  if (u.protocol !== 'https:') return 'it is not https';
  if (u.username || u.password) return 'it holds a user name or password';
  if (u.port && u.port !== '443') return 'it names a port';
  if (!ALLOWED_HOSTS.has(u.hostname.toLowerCase())) return `its host ${u.hostname} is not one of GitHub's (${[...ALLOWED_HOSTS].join(', ')})`;
  return null;
}

// GET with every rule above: https to the allowed hosts only (each redirect
// hop checked, at most MAX_REDIRECTS), no cookies, no referrer, one timeout
// for the whole request, and never more than maxBytes read. Returns a Buffer.
async function fetchLimited(url, { fetch: doFetch, maxBytes, timeoutMs = FETCH_TIMEOUT_MS }) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    let current = String(url);
    for (let hop = 0; ; hop++) {
      const why = urlProblem(current);
      if (why) refuse(`${short(current)} was not fetched: ${why}.`);
      const res = await doFetch(current, {
        method: 'GET', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { accept: '*/*', 'user-agent': 'asciiwraps-mod-index' }, signal: ac.signal,
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        if (hop >= MAX_REDIRECTS) refuse('Too many redirects.');
        const location = res.headers.get('location');
        if (!location) refuse('A redirect without an address.');
        current = new URL(location, current).href;
        try { await res.body?.cancel(); } catch {}
        continue;
      }
      if (!res.ok) refuse(`${short(current)} answered ${res.status}.`);
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) refuse(`${short(current)} is larger than ${maxBytes} bytes.`);
      if (!res.body) return Buffer.from(await res.arrayBuffer());
      const chunks = [];
      let total = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) { try { await reader.cancel(); } catch {} refuse(`${short(current)} is larger than ${maxBytes} bytes.`); }
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks);
    }
  } catch (err) {
    if (err instanceof IndexError) throw err;
    if (ac.signal.aborted) throw new IndexError(`${short(url)} did not answer within ${Math.round(timeoutMs / 1000)} s.`);
    throw new IndexError(`${short(url)} could not be fetched: ${err && err.message || err}`);
  } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- the index files
const message = (kind, bytes) => Buffer.concat([Buffer.from(MAGIC + kind + '\n', 'utf8'), Buffer.from(bytes)]);
const signIndex = (kind, bytes, privateKey) => format.sign(message(kind, bytes), privateKey);
const verifyIndex = (kind, bytes, signatureText, keys) => format.verifySignature(message(kind, bytes), signatureText, keys);

const textField = (v, what, most, required) => {
  if (v === undefined || v === null) { if (required) refuse(`${what} is missing.`); return ''; }
  if (typeof v !== 'string' || v.length > most || /[\x00-\x1f\x7f]/.test(v)) refuse(`${what} must be text of at most ${most} characters.`);
  if (required && !v.trim()) refuse(`${what} is empty.`);
  return v;
};
const isSequence = n => Number.isSafeInteger(n) && n >= 1;

// The parsed, checked contents of an index file (no signature check here).
function validateIndex(kind, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(`${KINDS[kind]} must be an object.`);
  if (value.format !== 1) refuse(`${KINDS[kind]}: "format" must be 1.`);
  if (value.kind !== kind) refuse(`${KINDS[kind]}: "kind" must be "${kind}".`);
  if (!isSequence(value.sequence)) refuse(`${KINDS[kind]}: "sequence" must be a whole number from 1.`);
  if (kind === 'uri') return validateRoutes(value);
  const list = value[kind];
  if (!Array.isArray(list)) refuse(`${KINDS[kind]}: "${kind}" must be a list.`);
  if (list.length > LIMITS.entries) refuse(`${KINDS[kind]} lists more than ${LIMITS.entries} mods.`);
  const ids = new Set();
  const out = { kind, sequence: value.sequence, generated: typeof value.generated === 'string' ? value.generated.slice(0, 40) : '', [kind]: [] };
  for (const [i, e] of list.entries()) {
    const at = `${KINDS[kind]}, entry ${i + 1}`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) refuse(`${at} must be an object.`);
    if (!modFolder.isUsableId(e.id)) refuse(`${at}: "id" is not a mod id.`);
    if (ids.has(e.id)) refuse(`${KINDS[kind]} lists "${e.id}" twice.`);
    ids.add(e.id);
    if (kind === 'removed') {
      out.removed.push({ id: e.id, reason: textField(e.reason, `${at}: "reason"`, LIMITS.reason, false), date: textField(e.date, `${at}: "date"`, LIMITS.date, false) });
      continue;
    }
    if (typeof e.autoDownload !== 'boolean') refuse(`${at}: "autoDownload" must be true or false.`);
    if (!format.TYPES.includes(e.type)) refuse(`${at}: "type" must be one of ${format.TYPES.join(', ')}.`);
    const why = urlProblem(e.url);
    if (why) refuse(`${at}: "url" ${why}.`);
    if (typeof e.sha256 !== 'string' || !SHA256.test(e.sha256)) refuse(`${at}: "sha256" must be 64 lower-case hex digits.`);
    if (!Number.isSafeInteger(e.size) || e.size < 1 || e.size > LIMITS.package) refuse(`${at}: "size" must be 1 to ${LIMITS.package} bytes.`);
    const entry = {
      id: e.id, name: textField(e.name, `${at}: "name"`, 80, true), version: textField(e.version, `${at}: "version"`, 32, true),
      type: e.type, autoDownload: e.autoDownload, url: e.url, sha256: e.sha256, size: e.size,
    };
    if (e.share !== undefined) {
      // Only the share links' web page uses it; the app goes by the installed mod's manifest. So one this app does not
      // know (a later app's) is left out, and the rest of the list still counts. build-index checks it strictly.
      try { if (shareLink.isModId(e.id)) entry.share = shareLink.validateShare(e.share); }
      catch (err) { if (!(err instanceof shareLink.ShareError)) throw err; }
    }
    out.mods.push(entry);
  }
  if (kind === 'mods') out.looks = validateLooks(value.looks);
  return out;
}

// uri.json's routes: { <route>: <mod id> }, checked. Returned as a plain
// object in the file's order; read with share-link.js resolveRoute / routeOf
// (own keys only).
function validateRoutes(value) {
  const routes = value.routes;
  if (!routes || typeof routes !== 'object' || Array.isArray(routes)) refuse('uri.json: "routes" must be an object.');
  const names = Object.keys(routes);
  if (names.length > shareLink.LIMITS.routes) refuse(`uri.json lists more than ${shareLink.LIMITS.routes} routes.`);
  const out = { kind: 'uri', sequence: value.sequence, generated: typeof value.generated === 'string' ? value.generated.slice(0, 40) : '', routes: {} };
  const targets = new Map();
  for (const name of names) {
    if (!shareLink.isRoute(name)) refuse(`uri.json: "${short(name)}" is not a route (1 to 32 lower-case letters, digits and "-", not starting with "-").`);
    const id = routes[name];
    if (!shareLink.isModId(id)) refuse(`uri.json: the route "${name}" does not name a mod id share links can carry.`);
    if (targets.has(id)) refuse(`uri.json: "${id}" has two routes ("${targets.get(id)}" and "${name}").`);
    targets.set(id, name);
    out.routes[name] = id;
  }
  return out;
}

// For scripts/build-index.js: what is wrong with routes ({ <route>: <id> })
// against mods.json's checked contents and the uri.json before (checked, or
// null): a route's mod must be in mods.json and declare "share", and a route
// never names another mod than before (links already passed around would go
// to it). [text], empty when nothing is.
function routeProblems(routes, mods, before) {
  const problems = [];
  const entries = new Map((mods ? mods.mods : []).map(e => [e.id, e]));
  for (const [route, id] of Object.entries(routes)) {
    const e = entries.get(id);
    if (!e) problems.push(`the route "${route}": the mod "${id}" is not in index/mods.json`);
    else if (!e.share) problems.push(`the route "${route}": ${id} declares no "share" (in the version in index/mods.json)`);
    if (before && Object.hasOwn(before.routes, route) && before.routes[route] !== id) {
      problems.push(`the route "${route}" named ${before.routes[route]} before; it cannot name ${id} now (links already shared would go to another mod). Pick a new route.`);
    }
  }
  return problems;
}

// mods.json's optional "looks": themes and sound packs the index offers
// updates for (the "Auto update themes and sound packs" setting). Older apps
// read only "mods", so they ignore it. Each entry: kind ("theme" or "pack"),
// id (the theme's or pack's folder name), name, version, url, sha256, size.
// A package is the .theme or .asciisound file the player could install by
// hand; the index's signature and the sha256 vouch for it (themes and packs
// carry no script, so they have no signature of their own).
const LOOK_KINDS = ['theme', 'pack'];
const LOOK_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
function validateLooks(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) refuse('mods.json: "looks" must be a list.');
  if (list.length > LIMITS.entries) refuse(`mods.json lists more than ${LIMITS.entries} themes and sound packs.`);
  const seen = new Set();
  return list.map((e, i) => {
    const at = `mods.json, looks entry ${i + 1}`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) refuse(`${at} must be an object.`);
    if (!LOOK_KINDS.includes(e.kind)) refuse(`${at}: "kind" must be "theme" or "pack".`);
    if (typeof e.id !== 'string' || !LOOK_ID.test(e.id) || e.id.toLowerCase() === 'original') refuse(`${at}: "id" is not a theme or pack id.`);
    const key = e.kind + ':' + e.id;
    if (seen.has(key)) refuse(`mods.json lists the ${e.kind} "${e.id}" twice.`);
    seen.add(key);
    const why = urlProblem(e.url);
    if (why) refuse(`${at}: "url" ${why}.`);
    if (typeof e.sha256 !== 'string' || !SHA256.test(e.sha256)) refuse(`${at}: "sha256" must be 64 lower-case hex digits.`);
    if (!Number.isSafeInteger(e.size) || e.size < 1 || e.size > LIMITS.package) refuse(`${at}: "size" must be 1 to ${LIMITS.package} bytes.`);
    return {
      kind: e.kind, id: e.id, name: textField(e.name, `${at}: "name"`, 80, true), version: textField(e.version, `${at}: "version"`, 32, true),
      url: e.url, sha256: e.sha256, size: e.size,
    };
  });
}

// Themes and packs to update: only ones the player has (never downloaded on
// their own), when the index lists a newer version. installed:
// { "theme:<id>": version, "pack:<id>": version }.
function planLooks({ index, installed, on }) {
  if (!on || !index || !index.looks) return [];
  return index.looks.filter(e => {
    const have = installed[e.kind + ':' + e.id];
    return typeof have === 'string' && have !== '' && modFolder.compareVersions(e.version, have) > 0;
  });
}

// Downloads one theme or pack package into workDir, checked against the
// index (size, sha256). Returns { file, cleanup }; the app's installer
// (pack-install.js) checks what is inside, as for a file added by hand.
async function stageLook(entry, { fetch: doFetch, workDir, timeoutMs = PACKAGE_TIMEOUT_MS }) {
  const why = urlProblem(entry.url);
  if (why) refuse(`${entry.id}: its package address ${why}.`);
  const bytes = await fetchLimited(entry.url, { fetch: doFetch, maxBytes: Math.min(entry.size, LIMITS.package), timeoutMs });
  if (bytes.length !== entry.size) refuse(`${entry.id}: the package is ${bytes.length} bytes, not the ${entry.size} the index says.`);
  if (format.sha256(bytes) !== entry.sha256) refuse(`${entry.id}: the package's sha256 does not match the index.`);
  await fsp.mkdir(workDir, { recursive: true });
  const stamp = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
  const file = path.join(workDir, `${entry.kind}-${entry.id}-${stamp}${entry.kind === 'theme' ? '.theme' : '.asciisound'}`);
  await fsp.writeFile(file, bytes, { flag: 'wx' });
  return { file, cleanup: () => { try { fs.rmSync(file, { force: true }); } catch {} } };
}

const decoder = new TextDecoder('utf-8', { fatal: true });
// bytes and the signature's text, as fetched or cached: the checked index,
// or throws. Size, signature first, then the contents.
function parseIndex(kind, bytes, signatureText, keys) {
  if (!Object.hasOwn(KINDS, kind)) refuse('Unknown index.');
  if (!bytes || bytes.length > LIMITS.index) refuse(`${KINDS[kind]} is larger than ${LIMITS.index} bytes.`);
  if (!signatureText || String(signatureText).length > LIMITS.signature) refuse(`${KINDS[kind]} has no signature.`);
  if (!verifyIndex(kind, bytes, signatureText, keys)) refuse(`${KINDS[kind]}'s signature does not verify.`);
  let value;
  try { value = JSON.parse(decoder.decode(bytes).replace(/^\uFEFF/, '')); }
  catch (err) { return refuse(`${KINDS[kind]} is not UTF-8 JSON: ${short(err.message)}`); }
  return validateIndex(kind, value);
}

// ---------------------------------------------------------------- the cache and the sequence
// dir holds each kind's file and .sig (the last good copies) and state.json
// ({ sequences: { mods, removed, uri } }). bundledDir (optional): the app's
// own copies of the BUNDLED kinds; each is seeded at load() like a fetched
// file (signature and sequence checked, cached when newer).
function createStore({ dir, keys, bundledDir = null, log = () => {} }) {
  const current = { mods: null, removed: null, uri: null };
  const raw = { mods: null, removed: null, uri: null };
  let sequences = { mods: 0, removed: 0, uri: 0 };
  const stateFile = path.join(dir, 'state.json');
  const writeAtomic = (file, data) => {
    fs.mkdirSync(dir, { recursive: true });
    const temp = file + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
    fs.writeFileSync(temp, data);
    fs.renameSync(temp, file);
  };
  function load() {
    try {
      const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      for (const kind of Object.keys(KINDS)) if (s && s.sequences && isSequence(s.sequences[kind])) sequences[kind] = s.sequences[kind];
    } catch {}
    for (const [kind, file] of Object.entries(KINDS)) {
      let bytes, sig;
      try { bytes = fs.readFileSync(path.join(dir, file)); sig = fs.readFileSync(path.join(dir, file + '.sig'), 'utf8'); }
      catch { continue; }
      try {
        const index = parseIndex(kind, bytes, sig, keys);
        if (index.sequence < sequences[kind]) { log(`mod index: the cached ${file} is older than one accepted before; not used`); continue; }
        current[kind] = index;
        raw[kind] = bytes;
        if (index.sequence > sequences[kind]) sequences[kind] = index.sequence;
      } catch (err) { log(`mod index: the cached ${file} is not used: ${err.message}`); }
    }
    if (bundledDir) {
      for (const kind of BUNDLED) {
        let bytes, sig;
        try { bytes = fs.readFileSync(path.join(bundledDir, KINDS[kind])); sig = fs.readFileSync(path.join(bundledDir, KINDS[kind] + '.sig'), 'utf8'); }
        catch { continue; }
        try {
          const index = parseIndex(kind, bytes, sig, keys);
          // Only when newer than what is cached (an equal one is the same file).
          if (current[kind] && index.sequence <= current[kind].sequence) continue;
          accept(kind, bytes, sig);
          log(`mod index: the app's own ${KINDS[kind]} (sequence ${index.sequence}) is in use`);
        } catch (err) { log(`mod index: the app's own ${KINDS[kind]} is not used: ${err.message}`); }
      }
    }
  }
  // A fetched file: used and cached when it verifies and is not a rollback.
  // Returns the index, or throws (the cached copy then stays in use).
  function accept(kind, bytes, signatureText) {
    const index = parseIndex(kind, bytes, signatureText, keys);
    const highest = Math.max(sequences[kind], current[kind] ? current[kind].sequence : 0);
    if (index.sequence < highest) refuse(`${KINDS[kind]} has sequence ${index.sequence}, lower than ${highest} accepted before (an old copy); not used.`);
    if (index.sequence === highest && raw[kind] && !raw[kind].equals(Buffer.from(bytes))) refuse(`${KINDS[kind]} has the same sequence (${highest}) as the copy accepted before but different contents; not used.`);
    current[kind] = index;
    raw[kind] = Buffer.from(bytes);
    sequences[kind] = index.sequence;
    try {
      writeAtomic(path.join(dir, KINDS[kind]), bytes);
      writeAtomic(path.join(dir, KINDS[kind] + '.sig'), String(signatureText).trim() + '\n');
      writeAtomic(stateFile, JSON.stringify({ sequences }, null, 2));
    } catch (err) { log(`mod index: could not cache ${KINDS[kind]}: ${err.message}`); }
    return index;
  }
  return { load, accept, get: kind => current[kind], sequence: kind => sequences[kind] };
}

// ---------------------------------------------------------------- what to do
// index: mods.json's checked contents or null; removed: removed.json's or
// null; installed: { id: { version, verified, modified, system? } } (modified: a
// bundled mod the player changed, left alone; system: a part of the app,
// scriptmods.js, never removed or replaced by the index, whatever removed.json
// or mods.json say); declined(id): the player deleted it. Returns { remove: [id], download: [entry], update: [entry] }.
// autoUpdate: the two settings, { optimizations, mods } (true or false sets
// both). Optimizations are the entries with autoDownload: with that setting
// on, missing ones are downloaded and installed ones updated. Mods are the
// rest: with that setting on, the ones the player downloaded are updated;
// they are never downloaded on their own.
const autoSettings = a => (a && typeof a === 'object'
  ? { optimizations: a.optimizations === true, mods: a.mods === true }
  : { optimizations: a === true, mods: a === true });
function plan({ index, removed, installed, declined = () => false, autoUpdate }) {
  const gone = new Set(removed ? removed.removed.map(r => r.id) : []);
  const out = { remove: Object.keys(installed).filter(id => gone.has(id) && !installed[id].system).sort(), download: [], update: [] };
  const auto = autoSettings(autoUpdate);
  if (!index || (!auto.optimizations && !auto.mods)) return out;
  for (const e of index.mods) {
    if (gone.has(e.id)) continue;
    if (!(e.autoDownload ? auto.optimizations : auto.mods)) continue;
    const have = installed[e.id];
    if (have && have.system) continue;
    if (!have) {
      if (e.autoDownload && !declined(e.id)) out.download.push(e);
    } else if (have.verified && !have.modified && modFolder.compareVersions(e.version, have.version) > 0) {
      out.update.push(e);
    }
  }
  return out;
}

// ---------------------------------------------------------------- packages
// A package is a zip holding a mod folder at its top: manifest.json, the
// files it names, signature.txt and, for a mod with one, its data folder
// ("<data>/<file>"). A mod without a data folder is also a valid .asciimod.
// Unpacked into dest (a new, empty folder) after every name and size is
// checked; format.readFolder() then checks it all again, signature included.
async function extractPackage(file, dest) {
  const zip = require('./pack-install.js');
  const fh = await fsp.open(file, 'r');
  try {
    let index;
    try { index = await zip.readZipIndex(fh); } catch (err) { return refuse(`The package is not a zip the app reads: ${err.message}`); }
    const { entries, fileSize } = index;
    if (entries.length > LIMITS.packageEntries) refuse('The package holds too many files.');
    const manifestEntry = entries.find(e => !e.dir && e.name === format.MANIFEST);
    if (!manifestEntry) refuse('The package has no manifest.json at its top.');
    if (manifestEntry.size > format.LIMITS.manifest) refuse('Its manifest.json is too large.');
    let manifest;
    try { manifest = format.validateManifest(JSON.parse((await zip.entryData(fh, manifestEntry, fileSize)).toString('utf8').replace(/^\uFEFF/, ''))); }
    catch (err) { return refuse(`Its manifest.json is not usable: ${err.message}`); }
    const top = new Set([format.MANIFEST, format.SIGNATURE, ...format.fileNames(manifest)]);
    const most = format.LIMITS.total + format.LIMITS.dataTotal + format.LIMITS.manifest + format.LIMITS.signature;
    let total = 0;
    const files = [];
    for (const e of entries) {
      const parts = e.name.split('/');
      if (e.dir) {
        if (parts.length === 1 && manifest.data && parts[0] === manifest.data) continue;
        refuse(`The package holds a folder "${short(e.name)}" its manifest does not name.`);
      }
      const ok = parts.length === 1 ? top.has(parts[0])
        : parts.length === 2 && !!manifest.data && parts[0] === manifest.data && format.isDataFile(parts[1]);
      if (!ok) refuse(`The package holds "${short(e.name)}", which is not part of the mod.`);
      total += e.size;
      if (total > most) refuse('The package unpacks to more than a mod may hold.');
      files.push(e);
    }
    await fsp.mkdir(dest, { recursive: false });
    if (manifest.data) await fsp.mkdir(path.join(dest, manifest.data));
    for (const e of files) {
      const data = await zip.entryData(fh, e, fileSize);
      await fsp.writeFile(path.join(dest, ...e.name.split('/')), data, { flag: 'wx' });
    }
  } finally { await fh.close(); }
}

// Downloads one index entry and unpacks it into a new folder in workDir.
// Returns { info, dir, cleanup() }: info is format.readFolder()'s, Verified,
// with the entry's id and version. Anything else throws (and cleans up).
async function stagePackage(entry, { fetch: doFetch, workDir, keys, timeoutMs = PACKAGE_TIMEOUT_MS }) {
  const why = urlProblem(entry.url);
  if (why) refuse(`${entry.id}: its package address ${why}.`);
  const bytes = await fetchLimited(entry.url, { fetch: doFetch, maxBytes: Math.min(entry.size, LIMITS.package), timeoutMs });
  if (bytes.length !== entry.size) refuse(`${entry.id}: the package is ${bytes.length} bytes, not the ${entry.size} the index says.`);
  if (format.sha256(bytes) !== entry.sha256) refuse(`${entry.id}: the package's sha256 does not match the index.`);
  await fsp.mkdir(workDir, { recursive: true });
  const stamp = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
  const file = path.join(workDir, `${entry.id}-${stamp}.zip`);
  const dir = path.join(workDir, `${entry.id}-${stamp}`);
  const cleanup = () => {
    try { fs.rmSync(file, { force: true }); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  };
  try {
    await fsp.writeFile(file, bytes, { flag: 'wx' });
    await extractPackage(file, dir);
    const info = format.readFolder(dir, keys);
    if (info.manifest.id !== entry.id) refuse(`${entry.id}: the package holds the mod "${info.manifest.id}".`);
    if (info.manifest.version !== entry.version) refuse(`${entry.id}: the package holds version ${info.manifest.version}, not ${entry.version}.`);
    // The official key only (keys never holds this PC's own developer key).
    if (!info.verified || info.signer !== 'official') refuse(`${entry.id}: the mod's own signature.txt does not verify with the app's key.`);
    return { info, dir, cleanup };
  } catch (err) { cleanup(); throw err; }
}

// ---------------------------------------------------------------- the app's side
// options:
//   dir        userData\mod-index (cache, state, downloads)
//   keys       trusted public keys (scriptmods.trustedKeys())
//   fetch      the fetch to use (Node's; mocked in the tests)
//   baseUrl    INDEX_BASE_URL unless testing
//   autoUpdate () -> { optimizations, mods }, the two settings (see plan)
//   host       the installed mods (scriptmods.js):
//                installed() -> { id: { name, version, verified, modified } }
//                declined(id) -> bool
//                install(info, dir) -> Promise   (mod-folder installFromIndex and the app's bookkeeping)
//                remove(id) -> Promise           (mod-folder removeForIndex and the same)
//                setRemoved(Map id -> { reason, date })
//              installedLooks() -> { "theme:<id>": version, "pack:<id>": version } (optional)
//              installLook(entry, file) -> Promise   (pack-install.js, then a rescan; optional)
//   log        (text) -> void
//   autoUpdate().looks: the "Auto update themes and sound packs" setting
//   bundledDir the app's own index folder (BUNDLED kinds: uri.json), or null
function create({ dir, keys, fetch: doFetch = (...a) => fetch(...a), baseUrl = INDEX_BASE_URL, autoUpdate = () => ({ optimizations: true, mods: true }), host, log = () => {}, timeoutMs = FETCH_TIMEOUT_MS, bundledDir = null }) {
  const store = createStore({ dir, keys, bundledDir, log });
  const status = { checked: null, ok: null, error: '', busy: false, downloading: new Set(), errors: [], changes: [] };
  const notices = [];               // [{ id, name, reason }] removed this run
  let removedMap = new Map();
  let running = null;
  // Installs and removals one at a time (a launch's refresh, the setting
  // switched on, a Download press).
  let chain = Promise.resolve();
  const serial = fn => { const next = chain.then(fn, fn); chain = next.catch(() => {}); return next; };

  function publishRemoved() {
    const r = store.get('removed');
    removedMap = new Map((r ? r.removed : []).map(e => [e.id, { reason: e.reason, date: e.date }]));
    host.setRemoved(removedMap);
  }
  // Cached copies (verified again): before the bundled mods are seeded.
  function loadCached() {
    store.load();
    publishRemoved();
  }
  async function fetchKind(kind) {
    const file = KINDS[kind];
    const [bytes, sig] = await Promise.all([
      fetchLimited(baseUrl + file, { fetch: doFetch, maxBytes: LIMITS.index, timeoutMs }),
      fetchLimited(baseUrl + file + '.sig', { fetch: doFetch, maxBytes: LIMITS.signature, timeoutMs }),
    ]);
    return store.accept(kind, bytes, sig.toString('utf8'));
  }
  async function installEntry(entry) {
    status.downloading.add(entry.id);
    let staged = null;
    try {
      staged = await stagePackage(entry, { fetch: doFetch, workDir: path.join(dir, 'downloads'), keys });
      await host.install(staged.info, staged.dir);
      log(`mod index: installed ${entry.id} ${entry.version}`);
      return { ok: true };
    } finally {
      status.downloading.delete(entry.id);
      if (staged) staged.cleanup();
    }
  }
  // Removals (always), then downloads and updates (with the setting on).
  const apply = () => serial(applyNow);
  async function applyNow() {
    const index = store.get('mods');
    const removed = store.get('removed');
    const installed = host.installed();
    const todo = plan({ index, removed, installed, declined: id => host.declined(id), autoUpdate: autoUpdate() });
    const out = { removed: [], installed: [], failed: [] };
    for (const id of todo.remove) {
      const why = removedMap.get(id) || {};
      try {
        await host.remove(id);
        out.removed.push(id);
        notices.push({ id, name: (installed[id] && installed[id].name) || id, reason: why.reason || '' });
        log(`mod index: removed ${id}${why.reason ? ` (${why.reason})` : ''}`);
      } catch (err) { out.failed.push({ id, error: err.message }); log(`mod index: could not remove ${id}: ${err.message}`); }
    }
    for (const entry of [...todo.update, ...todo.download]) {
      try {
        await installEntry(entry);
        out.installed.push(entry.id);
        // For the launcher's Logs: what changed since the app started.
        const had = installed[entry.id];
        status.changes.push({ id: entry.id, name: entry.name, version: entry.version, from: had ? had.version : null });
      }
      catch (err) { out.failed.push({ id: entry.id, error: err.message }); log(`mod index: ${entry.id} not installed: ${err.message}`); }
    }
    // Themes and sound packs the player has, when the index has a newer version.
    if (host.installedLooks && host.installLook) {
      const have = host.installedLooks();
      for (const entry of planLooks({ index, installed: have, on: !!(autoUpdate() || {}).looks })) {
        const tag = entry.kind + ':' + entry.id;
        let staged = null;
        try {
          staged = await stageLook(entry, { fetch: doFetch, workDir: path.join(dir, 'downloads') });
          await host.installLook(entry, staged.file);
          out.installed.push(tag);
          status.changes.push({ id: tag, name: entry.name, version: entry.version, from: have[tag] });
          log(`mod index: updated the ${entry.kind} ${entry.id} to ${entry.version}`);
        } catch (err) {
          out.failed.push({ id: tag, name: entry.name, error: err.message });
          log(`mod index: the ${entry.kind} ${entry.id} not updated: ${err.message}`);
        } finally { if (staged) staged.cleanup(); }
      }
    }
    status.errors = out.failed;
    return out;
  }
  // At launch: fetch all three (each may fail alone; the cached copy then
  // stays), then apply. Never throws. uri.json's problems are only logged
  // (the launcher's index status is about mods).
  function refresh() {
    if (running) return running;
    status.busy = true;
    running = (async () => {
      const problems = [];
      for (const kind of ['removed', 'mods']) {
        try { await fetchKind(kind); }
        catch (err) { problems.push(err.message); log(`mod index: ${KINDS[kind]} not updated: ${err.message}`); }
      }
      await refreshRoutes();
      publishRemoved();
      status.checked = new Date().toISOString();
      status.ok = !problems.length;
      status.error = problems.join(' ');
      try { return await apply(); }
      catch (err) { log(`mod index: ${err.stack || err}`); return { removed: [], installed: [], failed: [] }; }
    })().finally(() => { status.busy = false; running = null; });
    return running;
  }
  // uri.json alone (at launch with the rest; and once more by share links
  // for a route the copy in use does not know). Never throws; true when a
  // copy was accepted.
  let routesRunning = null;
  function refreshRoutes() {
    if (routesRunning) return routesRunning;
    routesRunning = fetchKind('uri').then(() => true, err => { log(`mod index: ${KINDS.uri} not updated: ${err.message}`); return false; })
      .finally(() => { routesRunning = null; });
    return routesRunning;
  }
  // removed.json and mods.json alone, nothing installed or removed: for a share link whose mod is not in
  // the copy in use (it may have been listed since the last launch). Never throws; true when mods.json was fetched.
  let listRunning = null;
  function refreshList() {
    if (listRunning) return listRunning;
    const one = kind => fetchKind(kind).then(() => true, err => { log(`mod index: ${KINDS[kind]} not updated: ${err.message}`); return false; });
    listRunning = Promise.all([one('mods'), one('removed')]).then(([ok]) => { publishRemoved(); return ok; }).finally(() => { listRunning = null; });
    return listRunning;
  }
  const routes = () => { const u = store.get('uri'); return u ? u.routes : null; };

  // The player's Download button (any index mod, autoDownload or not).
  async function download(id) {
    if (removedMap.has(id)) return { ok: false, error: removedText(id) };
    const index = store.get('mods');
    const entry = index && index.mods.find(e => e.id === id);
    if (!entry) return { ok: false, error: 'That mod is not in the mod index.' };
    if (status.downloading.has(id)) return { ok: false, error: 'It is being downloaded already.' };
    return serial(async () => {
      if (host.installed()[id] && !host.declined(id)) return { ok: true };
      try { await installEntry(entry); return { ok: true }; }
      catch (err) { return { ok: false, error: err.message }; }
    });
  }
  const removedText = id => {
    const r = removedMap.get(id);
    return `The mod "${id}" was removed from the mod index${r && r.reason ? `: ${r.reason}` : ''}. It cannot be installed.`;
  };
  // Browse themes/soundpacks: Download for one theme or pack from "looks".
  async function downloadLook(kind, id) {
    const index = store.get('mods');
    const entry = index && index.looks.find(e => e.kind === kind && e.id === id);
    if (!entry) return { ok: false, error: 'That theme or sound pack is not in the mod index.' };
    if (!host.installLook) return { ok: false, error: 'Themes and sound packs cannot be installed here.' };
    const tag = kind + ':' + id;
    if (status.downloading.has(tag)) return { ok: false, error: 'It is being downloaded already.' };
    return serial(async () => {
      status.downloading.add(tag);
      let staged = null;
      try {
        staged = await stageLook(entry, { fetch: doFetch, workDir: path.join(dir, 'downloads') });
        await host.installLook(entry, staged.file);
        log(`mod index: installed the ${kind} ${id} ${entry.version}`);
        return { ok: true };
      } catch (err) { return { ok: false, error: err.message }; }
      finally { status.downloading.delete(tag); if (staged) staged.cleanup(); }
    });
  }
  // For the launcher: themes and packs in "looks" the player does not have.
  function availableLooks() {
    const index = store.get('mods');
    if (!index || !host.installedLooks) return [];
    const have = host.installedLooks();
    return index.looks.map(e => ({
      kind: e.kind, id: e.id, name: e.name, version: e.version, size: e.size,
      installed: !!have[e.kind + ':' + e.id], downloading: status.downloading.has(e.kind + ':' + e.id),
    }));
  }
  // For the launcher: index mods that are not installed (and not removed).
  function available() {
    const index = store.get('mods');
    if (!index) return [];
    const have = host.installed();
    // Installed ones too (installed: true), so Browse can show them as Installed.
    return index.mods.filter(e => !removedMap.has(e.id)).map(e => ({
      id: e.id, name: e.name, version: e.version, type: e.type, size: e.size, autoDownload: e.autoDownload,
      installed: !!have[e.id], declined: !have[e.id] && host.declined(e.id), downloading: status.downloading.has(e.id),
    }));
  }
  return {
    loadCached, refresh, apply, download, available, downloadLook, availableLooks,
    refreshRoutes, refreshList, routes,
    resolveRoute: route => shareLink.resolveRoute(routes(), route),
    routeOf: id => shareLink.routeOf(routes(), id),
    isRemoved: id => removedMap.has(id), removedText,
    notices: () => notices.slice(),
    status: () => ({ checked: status.checked, ok: status.ok, error: status.error, busy: status.busy, errors: status.errors.slice(), changes: status.changes.slice() }),
  };
}

module.exports = {
  INDEX_BASE_URL, ALLOWED_HOSTS, KINDS, BUNDLED, LIMITS, MAGIC, FETCH_TIMEOUT_MS, IndexError,
  urlProblem, fetchLimited, message, signIndex, verifyIndex, validateIndex, parseIndex, routeProblems, createStore, plan, planLooks, stageLook,
  extractPackage, stagePackage, create,
};
