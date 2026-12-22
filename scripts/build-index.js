'use strict';
/* Builds and signs the mod index (index\mods.json, index\removed.json,
   index\uri.json and their .sig files; format and workflow:
   docs/app/mod-index.md).

     node scripts/build-index.js [--tag <release tag>]
         packages every bundled mod (builtin-mods\<id>\) into
         dist\index-packages\, then writes index\mods.json (one entry per mod,
         its package's sha256 and size, the address it will have as a GitHub
         Release asset) with the sequence one higher, and signs it. Nothing is
         written when nothing changed. Default tag: "mods". Then uri.json,
         as --uri.
     node scripts/build-index.js --uri
         writes index\uri.json (the share links' routes) from the hand-edited
         index\uri-routes.json ({ "<route>": "<mod id>" }), with the sequence
         one higher, and signs it; nothing is written when nothing changed.
         Refused: a route whose mod is not in index\mods.json or declares no
         "share", a mod with two routes, and a route that named another mod
         in the uri.json before (links already passed around would go to a
         different mod).
     node scripts/build-index.js --remove <id> --reason "<text>"
         adds the id to index\removed.json (with the reason and today's date),
         takes it out of index\mods.json and its route out of uri.json and
         uri-routes.json, and signs them with higher sequences.
     node scripts/build-index.js --check
         changes nothing; fails when a signature does not verify with the app's
         key (src/mod-signing-key.js) or a package in dist\index-packages\
         differs from the index.

   A package is a zip of the mod folder as the app reads it (manifest.json,
   the files it names, signature.txt and its data folder, if any; never
   patches.src.js or notes), every entry with the same fixed time, so the same
   files make the same bytes. A mod without a data folder is also a valid
   .asciimod (<id>-<version>.asciimod); one with a data folder is a .zip,
   which only the index installs. Each mod's own signature.txt must verify
   first (npm run sign-builtin-mods). A mod whose files changed while its
   version did not is refused: the app updates by version.

   Themes and sound packs (mods.json "looks", for the "Auto update themes
   and sound packs" setting): every theme folder in themes\ and pack folder
   in sounds\ is packaged as the .theme or .asciisound a player could add by
   hand (<id>-<version>.theme / .asciisound), read back with the app's
   installer, and listed with its version. One whose licence says "do not
   redistribute" is left out (it cannot go on a public release), and so is
   one with no version. The same version-bump rule applies.

   A mod whose manifest declares "share" (share links, share-link.js) has
   that declaration copied into its entry, as the manifest check cleaned it.

   autoDownload is true for "Game Optimization" mods and false for the rest
   (far-terrain). System mods ("system": true, e.g. asciiwraps-report) are
   left out: they are part of the app and ship in every release; the app
   never installs, updates or removes them from the index, and --remove
   refuses their ids. The private key: ASCIIWRAPS_MOD_KEY, else
   %USERPROFILE%\.asciiwraps\mod-signing-key.pem (scripts/mod-signing.js),
   never printed. Without it the files are written unsigned (no .sig) with a
   warning: the app ignores an index that is not signed. scripts\ is not
   part of the released app. */
const fs = require('fs');
const path = require('path');
const format = require('../src/scriptmod-format.js');
const modIndex = require('../src/mod-index.js');
const modFolder = require('../src/mod-folder.js');
const signing = require('./mod-signing.js');
const { zipEntries } = require('./zip.js');
const { PUBLIC_KEY_PEM } = require('../src/mod-signing-key.js');

const ROOT = path.join(__dirname, '..');
const BUILTIN = path.join(ROOT, 'builtin-mods');
const LOOK_DIRS = { theme: path.join(ROOT, 'themes'), pack: path.join(ROOT, 'sounds') };
const LOOK_EXT = { theme: '.theme', pack: '.asciisound' };
const LOOK_MANIFEST = { theme: 'theme.json', pack: 'pack.json' };
const NO_REDISTRIBUTION = /do not redistribute|not for redistribution/i;
const INDEX_DIR = path.join(ROOT, 'index');
const PACKAGES = path.join(ROOT, 'dist', 'index-packages');
const ROUTES_SOURCE = path.join(INDEX_DIR, 'uri-routes.json');
const REPO = 'sickbadassdragon/asciiwraps';
const AUTO_TYPE = 'Game Optimization';
const FIXED_TIME = new Date(2020, 0, 1, 0, 0, 0);

const fail = message => { console.error('build-index: ' + message); process.exit(1); };
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const has = name => process.argv.includes(name);

function readIndex(kind) {
  const file = path.join(INDEX_DIR, modIndex.KINDS[kind]);
  if (!fs.existsSync(file)) return null;
  const bytes = fs.readFileSync(file);
  const value = modIndex.validateIndex(kind, JSON.parse(bytes.toString('utf8')));
  let sig = null;
  try { sig = fs.readFileSync(file + '.sig', 'utf8'); } catch {}
  return { value, bytes, sig };
}

// Writes an index file and its signature (or, without a key, removes a
// stale .sig so nobody mistakes the file for a signed one).
function writeIndex(kind, value, key) {
  const file = path.join(INDEX_DIR, modIndex.KINDS[kind]);
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
  modIndex.validateIndex(kind, JSON.parse(bytes.toString('utf8')));
  fs.mkdirSync(INDEX_DIR, { recursive: true });
  fs.writeFileSync(file, bytes);
  if (key) {
    const sig = modIndex.signIndex(kind, bytes, key.privateKey);
    if (!modIndex.verifyIndex(kind, bytes, sig, [key.publicPem])) fail('the signature did not verify (this should not happen)');
    fs.writeFileSync(file + '.sig', sig + '\n');
    const official = modIndex.verifyIndex(kind, bytes, sig, [PUBLIC_KEY_PEM]);
    console.log(`  ${path.relative(ROOT, file)} (sequence ${value.sequence}) signed${official ? ' with the official key' : ' with a key the app does not trust'}`);
  } else {
    try { fs.rmSync(file + '.sig'); } catch {}
    console.warn(`  ${path.relative(ROOT, file)} (sequence ${value.sequence}) written UNSIGNED: no private key here; the app ignores it until it is signed`);
  }
}

function loadKeyOrNull() {
  try { return signing.loadKey(); }
  catch (err) { console.warn('build-index: ' + err.message); return null; }
}

// A bundled mod whose manifest says "system": true (never in the index).
function isSystemMod(id) {
  try { return JSON.parse(fs.readFileSync(path.join(BUILTIN, id, format.MANIFEST), 'utf8')).system === true; } catch { return false; }
}

// Packages one bundled mod; returns its index entry.
function packageMod(id, tag) {
  const dir = path.join(BUILTIN, id);
  const info = format.readFolder(dir, [PUBLIC_KEY_PEM]);
  if (info.manifest.id !== id) fail(`${id}: its manifest says id "${info.manifest.id}"`);
  if (!info.verified) fail(`${id}: its signature.txt does not verify with the app's key (run npm run sign-builtin-mods)`);
  const m = info.manifest;
  const name = `${id}-${m.version}${m.data ? '.zip' : '.asciimod'}`;
  const entries = [
    { name: format.MANIFEST, data: fs.readFileSync(path.join(dir, format.MANIFEST)) },
    ...Object.entries(info.scripts).map(([n, data]) => ({ name: n, data })),
    { name: format.SIGNATURE, data: Buffer.from(info.signature + '\n') },
    ...(m.data ? Object.entries(info.data).map(([n, data]) => ({ name: `${m.data}/${n}`, data })) : []),
  ];
  fs.mkdirSync(PACKAGES, { recursive: true });
  const out = path.join(PACKAGES, name);
  zipEntries(entries, out, { mtime: FIXED_TIME });
  const bytes = fs.readFileSync(out);
  if (bytes.length > modIndex.LIMITS.package) fail(`${id}: the package is larger than the app accepts`);
  return {
    id, name: m.name, version: m.version, type: m.type, autoDownload: m.type === AUTO_TYPE,
    url: `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
    sha256: format.sha256(bytes), size: bytes.length,
    // What it takes by share link (checked with the manifest), for the share links' web page.
    ...(m.share ? { share: m.share } : {}),
  };
}

// Every file of a theme or pack folder (not dot files), sorted, as zip entries.
function folderEntries(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...folderEntries(dir, r));
    else if (e.isFile()) out.push({ name: r, data: fs.readFileSync(path.join(dir, ...r.split('/'))) });
  }
  return out;
}

// The themes and sound packs that can be published: [{ kind, id, dir, manifest }].
function lookFolders() {
  const out = [];
  for (const [kind, root] of Object.entries(LOOK_DIRS)) {
    let names = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort(); } catch {}
    for (const id of names) {
      let manifest;
      try { manifest = JSON.parse(fs.readFileSync(path.join(root, id, LOOK_MANIFEST[kind]), 'utf8').replace(/^\uFEFF/, '')); }
      catch { console.log(`  ${kind} ${id}: no readable ${LOOK_MANIFEST[kind]}, left out`); continue; }
      const licence = String(manifest.license || manifest.licence || '');
      if (NO_REDISTRIBUTION.test(licence)) { console.log(`  ${kind} ${id}: its licence says not to redistribute it, left out`); continue; }
      if (manifest.version === undefined || manifest.version === '') { console.log(`  ${kind} ${id}: no version, left out`); continue; }
      out.push({ kind, id, dir: path.join(root, id), manifest });
    }
  }
  return out;
}

// Packages one theme or pack; returns its "looks" entry after the app's own
// installer read it back as that theme or pack.
async function packageLook({ kind, id, dir, manifest }, tag) {
  const installer = require('../src/pack-install.js');
  const version = String(manifest.version);
  const name = `${id}-${version}${LOOK_EXT[kind]}`;
  fs.mkdirSync(PACKAGES, { recursive: true });
  const out = path.join(PACKAGES, name);
  zipEntries(folderEntries(dir), out, { mtime: FIXED_TIME });
  const bytes = fs.readFileSync(out);
  if (bytes.length > modIndex.LIMITS.package) fail(`${kind} ${id}: the package is larger than the app accepts`);
  const plan = await installer.inspect(out);
  if (plan.kind !== kind || plan.id !== id || plan.version !== version) fail(`${kind} ${id}: the package reads back as the ${plan.kind} "${plan.id}" ${plan.version}`);
  return {
    kind, id, name: String(manifest.name || id).slice(0, 80), version,
    url: `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
    sha256: format.sha256(bytes), size: bytes.length,
  };
}

// The packages must read back exactly the way the app reads them.
async function checkPackage(entry, keys) {
  const file = path.join(PACKAGES, decodeURIComponent(entry.url.split('/').pop()));
  const bytes = fs.readFileSync(file);
  if (format.sha256(bytes) !== entry.sha256 || bytes.length !== entry.size) throw new Error(`${entry.id}: ${path.basename(file)} differs from the index`);
  const work = fs.mkdtempSync(path.join(require('os').tmpdir(), 'asciiwraps-index-check-'));
  try {
    await modIndex.extractPackage(file, path.join(work, 'mod'));
    const info = format.readFolder(path.join(work, 'mod'), keys);
    if (!info.verified || info.manifest.id !== entry.id || info.manifest.version !== entry.version) throw new Error(`${entry.id}: the package does not read back as a Verified ${entry.id} ${entry.version}`);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

async function build() {
  const tag = arg('--tag') || 'mods';
  const key = loadKeyOrNull();
  const removed = readIndex('removed');
  const gone = new Set(removed ? removed.value.removed.map(r => r.id) : []);
  const ids = fs.readdirSync(BUILTIN, { withFileTypes: true })
    .filter(e => e.isDirectory() && fs.existsSync(path.join(BUILTIN, e.name, format.MANIFEST))).map(e => e.name).sort();
  const mods = [];
  for (const id of ids) {
    if (gone.has(id)) { console.log(`  ${id}: in removed.json, left out`); continue; }
    if (isSystemMod(id)) { console.log(`  ${id}: a system mod (ships with the app), left out`); continue; }
    mods.push(packageMod(id, tag));
  }
  for (const e of mods) await checkPackage(e, [PUBLIC_KEY_PEM]);
  const looks = [];
  for (const folder of lookFolders()) looks.push(await packageLook(folder, tag));
  const before = readIndex('mods');
  const oldLooks = before ? new Map(before.value.looks.map(e => [e.kind + ':' + e.id, e])) : new Map();
  for (const e of looks) {
    const o = oldLooks.get(e.kind + ':' + e.id);
    if (o && o.version === e.version && o.sha256 !== e.sha256) {
      fail(`the ${e.kind} ${e.id} ${e.version}: its files changed but its version did not. Bump "version" in its ${LOOK_MANIFEST[e.kind]}, then run this again.`);
    }
    if (o && o.version === e.version && o.sha256 === e.sha256) e.url = o.url;
  }
  const old = before ? new Map(before.value.mods.map(e => [e.id, e])) : new Map();
  // A mod only goes with --remove: leaving it out here would leave it on every PC that has it.
  for (const id of old.keys()) {
    if (!gone.has(id) && !mods.some(e => e.id === id)) fail(`${id} is in index/mods.json but not in builtin-mods. If it is retired: node scripts/build-index.js --remove ${id} --reason "<what the player should know>" (players' apps then delete it).`);
  }
  for (const e of mods) {
    const o = old.get(e.id);
    if (o && o.version === e.version && o.sha256 !== e.sha256) {
      fail(`${e.id} ${e.version}: its files changed but its version did not. Bump "version" in its manifest.json, sign it again (npm run sign-builtin-mods), then run this again.`);
    }
    // An unchanged package keeps its address (it may sit under an older tag).
    if (o && o.version === e.version && o.sha256 === e.sha256) e.url = o.url;
  }
  const same = before && JSON.stringify(before.value.mods) === JSON.stringify(mods) && JSON.stringify(before.value.looks) === JSON.stringify(looks);
  if (same && (!key || before.sig)) {
    console.log(`build-index: index/mods.json is up to date (sequence ${before.value.sequence})`);
    if (key && !modIndex.verifyIndex('mods', before.bytes, before.sig, [PUBLIC_KEY_PEM])) writeIndex('mods', before.value, key);
  } else {
    const sequence = before ? before.value.sequence + (same ? 0 : 1) : 1;
    writeIndex('mods', { format: 1, kind: 'mods', sequence, generated: new Date().toISOString(), mods, ...(looks.length ? { looks } : {}) }, key);
  }
  if (!removed) writeIndex('removed', { format: 1, kind: 'removed', sequence: 1, removed: [] }, key);
  console.log(`\nPackages (upload to the GitHub release "${tag}" of ${REPO}, then push index/):`);
  for (const e of mods) console.log(`  ${path.join('dist', 'index-packages', decodeURIComponent(e.url.split('/').pop()))}  ${e.size} bytes  autoDownload ${e.autoDownload}`);
  for (const e of looks) console.log(`  ${path.join('dist', 'index-packages', decodeURIComponent(e.url.split('/').pop()))}  ${e.size} bytes  (${e.kind})`);
  console.log('');
  buildUri(key);
}

function removeId() {
  const id = arg('--remove');
  const reason = arg('--reason') || '';
  if (!modFolder.isUsableId(id)) fail('usage: node scripts/build-index.js --remove <mod id> --reason "<text>"');
  if (isSystemMod(id)) fail(`${id} is a system mod: part of the app, never in the index; the app would not remove it anyway`);
  if (reason.length > modIndex.LIMITS.reason) fail(`the reason is longer than ${modIndex.LIMITS.reason} characters`);
  const key = loadKeyOrNull();
  const removed = readIndex('removed');
  const value = removed ? removed.value : { format: 1, kind: 'removed', sequence: 0, removed: [] };
  if (value.removed.some(r => r.id === id)) fail(`${id} is in removed.json already`);
  const list = value.removed.map(r => ({ id: r.id, ...(r.reason ? { reason: r.reason } : {}), ...(r.date ? { date: r.date } : {}) }));
  list.push({ id, ...(reason ? { reason } : {}), date: new Date().toISOString().slice(0, 10) });
  writeIndex('removed', { format: 1, kind: 'removed', sequence: value.sequence + 1, removed: list }, key);
  const mods = readIndex('mods');
  if (mods && mods.value.mods.some(e => e.id === id)) {
    writeIndex('mods', { format: 1, kind: 'mods', sequence: mods.value.sequence + 1, generated: new Date().toISOString(), mods: mods.value.mods.filter(e => e.id !== id), ...(mods.value.looks.length ? { looks: mods.value.looks } : {}) }, key);
  }
  dropRoutesOf(id, key);
  console.log(`build-index: ${id} removed. Push index/ to publish it. Also delete builtin-mods/${id} (or it is left out of every index build).`);
}

// ---------------------------------------------------------------- uri.json
// index\uri-routes.json: { "<route>": "<mod id>" }, made empty when missing.
function readRouteSource() {
  if (!fs.existsSync(ROUTES_SOURCE)) {
    fs.mkdirSync(INDEX_DIR, { recursive: true });
    fs.writeFileSync(ROUTES_SOURCE, '{}\n');
    console.log(`  ${path.relative(ROOT, ROUTES_SOURCE)} made (empty)`);
  }
  let value;
  try { value = JSON.parse(fs.readFileSync(ROUTES_SOURCE, 'utf8').replace(/^\uFEFF/, '')); }
  catch (err) { return fail(`${path.relative(ROOT, ROUTES_SOURCE)} is not JSON: ${err.message}`); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${path.relative(ROOT, ROUTES_SOURCE)} must be an object: { "<route>": "<mod id>" }`);
  return value;
}

function buildUri(key) {
  const source = readRouteSource();
  const sorted = Object.fromEntries(Object.keys(source).sort().map(r => [r, source[r]]));
  const draft = { format: 1, kind: 'uri', sequence: 1, routes: sorted };
  try { modIndex.validateIndex('uri', draft); }
  catch (err) { return fail(`${path.relative(ROOT, ROUTES_SOURCE)}: ${err.message.replace(/^uri\.json:? ?/, '')}`); }
  const mods = readIndex('mods');
  const before = readIndex('uri');
  const problems = modIndex.routeProblems(sorted, mods && mods.value, before && before.value);
  if (problems.length) fail('uri.json not written:\n  ' + problems.join('\n  '));
  for (const [route, id] of before ? Object.entries(before.value.routes) : []) {
    if (!Object.hasOwn(sorted, route)) console.warn(`  the route "${route}" (${id}) is no longer in uri.json: links made with it stop working`);
  }
  const same = before && JSON.stringify(before.value.routes) === JSON.stringify(sorted);
  if (same && (!key || before.sig)) {
    console.log(`build-index: index/uri.json is up to date (sequence ${before.value.sequence})`);
    if (key && !modIndex.verifyIndex('uri', before.bytes, before.sig, [PUBLIC_KEY_PEM])) writeIndex('uri', JSON.parse(before.bytes.toString('utf8')), key);
    return;
  }
  const sequence = before ? before.value.sequence + (same ? 0 : 1) : 1;
  writeIndex('uri', { format: 1, kind: 'uri', sequence, generated: new Date().toISOString(), routes: sorted }, key);
}

// --remove: the removed mod's route goes from the source and uri.json.
function dropRoutesOf(id, key) {
  const source = fs.existsSync(ROUTES_SOURCE) ? readRouteSource() : {};
  const gone = Object.keys(source).filter(r => source[r] === id);
  if (gone.length) {
    for (const r of gone) delete source[r];
    fs.writeFileSync(ROUTES_SOURCE, JSON.stringify(source, null, 2) + '\n');
    console.log(`  ${path.relative(ROOT, ROUTES_SOURCE)}: the route${gone.length === 1 ? '' : 's'} ${gone.map(r => `"${r}"`).join(', ')} taken out`);
  }
  const before = readIndex('uri');
  if (before && Object.values(before.value.routes).includes(id)) {
    const routes = Object.fromEntries(Object.entries(before.value.routes).filter(([, v]) => v !== id));
    writeIndex('uri', { format: 1, kind: 'uri', sequence: before.value.sequence + 1, generated: new Date().toISOString(), routes }, key);
  }
}

async function check() {
  const problems = [];
  for (const kind of Object.keys(modIndex.KINDS)) {
    const x = readIndex(kind);
    if (!x) { problems.push(`index/${modIndex.KINDS[kind]} is missing`); continue; }
    if (!x.sig) problems.push(`index/${modIndex.KINDS[kind]} is not signed`);
    else {
      try { modIndex.parseIndex(kind, x.bytes, x.sig, [PUBLIC_KEY_PEM]); }
      catch (err) { problems.push(err.message); }
    }
    if (kind === 'uri') {
      const mods = readIndex('mods');
      problems.push(...modIndex.routeProblems(x.value.routes, mods && mods.value, null));
    }
    if (kind === 'mods') {
      for (const e of x.value.mods) {
        try { await checkPackage(e, [PUBLIC_KEY_PEM]); }
        catch (err) { problems.push(err.code === 'ENOENT' ? `${e.id}: its package is not in dist/index-packages (run build-index)` : err.message); }
      }
      for (const e of x.value.looks) {
        const file = path.join(PACKAGES, decodeURIComponent(e.url.split('/').pop()));
        try {
          const bytes = fs.readFileSync(file);
          if (format.sha256(bytes) !== e.sha256 || bytes.length !== e.size) problems.push(`the ${e.kind} ${e.id}: ${path.basename(file)} differs from the index`);
        } catch (err) { problems.push(`the ${e.kind} ${e.id}: its package is not in dist/index-packages (run build-index)`); }
      }
    }
  }
  for (const p of problems) console.error('FAIL ' + p);
  if (problems.length) process.exit(1);
  console.log('build-index: index files signed and packages match');
}

(async () => {
  if (has('--check')) await check();
  else if (has('--remove')) removeId();
  else if (has('--uri')) buildUri(loadKeyOrNull());
  else await build();
})().catch(err => fail(err && err.stack || String(err)));
