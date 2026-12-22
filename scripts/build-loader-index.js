'use strict';
/* Builds and signs the loader's update list (index\loader.json and
   loader.json.sig; how it works and how to publish an update:
   docs/app/updates.md).

     npm run build-loader-index -- --channel experimental --zip dist\Asciiwraps-Modloader-<version>-win-x64.zip [--notes "<text>"] [--full-only]
         unpacks the zip the way the app will (src/loader-update.js
         extractAppZip: every check the app makes), reads the version and
         channel from its app.asar's package.json, and writes that channel's
         entry: the version, the release asset's address
           https://github.com/sickbadassdragon/asciiwraps/releases/download/v<version>/<zip name>
         and the zip's sha256 and size. When the build's other files are beside
         the zip (scripts/build.js: build-info.json, the app.asar, the Setup
         exe, the portable exe, SHA256SUMS.txt), they are checked to be of the
         same build and the entry also gets "code" (the app.asar, with its
         Electron and the fingerprint of the zip's themes), "installer" (the
         Setup exe) and "portable".
         --full-only leaves "code" out: every copy then takes the full update
         (needed when src/boot.js changed, which a code update cannot bring
         into effect). The other channel's entry is kept. The
         sequence goes one up and the file is signed. Nothing is written when
         nothing changed. The files must be the exact ones uploaded to the
         release (their bytes are what the app checks).
     node scripts/build-loader-index.js --channel stable --version <x.y.z> --asset-name <zip name> --asset-sha256 <hex> --asset-size <bytes> [--notes "<text>"]
         the same for a release that is published but whose zip is not here
         (the values from GitHub's own asset digest: gh release view
         v<x.y.z> --json assets). The zip is then not unpacked or checked
         here, so prefer --zip.
     node scripts/build-loader-index.js --check [--zip <file>]
         changes nothing; fails when index\loader.json does not verify with
         the app's key (src/mod-signing-key.js) or is not valid, and, with
         --zip, when that zip is not the one a channel names.

   The private key: ASCIIWRAPS_MOD_KEY, else
   %USERPROFILE%\.asciiwraps\mod-signing-key.pem (scripts/mod-signing.js),
   never printed. Without it the file is written unsigned (no .sig) with a
   warning: the app ignores a list that is not signed. scripts\ is not part
   of the released app. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const loaderUpdate = require('../src/loader-update.js');
const signing = require('./mod-signing.js');
const { PUBLIC_KEY_PEM } = require('../src/mod-signing-key.js');

const ROOT = path.join(__dirname, '..');
const INDEX_DIR = path.join(ROOT, 'index');
const FILE = path.join(INDEX_DIR, loaderUpdate.INDEX_FILE);

const fail = message => { console.error('build-loader-index: ' + message); process.exit(1); };
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const has = name => process.argv.includes(name);

function readCurrent() {
  if (!fs.existsSync(FILE)) return null;
  const bytes = fs.readFileSync(FILE);
  const value = loaderUpdate.validateIndex(JSON.parse(bytes.toString('utf8')));
  let sig = null;
  try { sig = fs.readFileSync(FILE + '.sig', 'utf8'); } catch {}
  return { value, bytes, sig };
}

function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(1 << 20);
  try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

// The zip, checked as the app checks it, and what was built with it:
// { version, channel, name, sha256, size, code?, installer?, portable? }.
async function readZip(file) {
  const zipFile = path.resolve(file);
  if (!fs.existsSync(zipFile)) fail(`${zipFile} does not exist`);
  const size = fs.statSync(zipFile).size;
  if (size > loaderUpdate.LIMITS.zip) fail(`the zip is larger than the app accepts (${loaderUpdate.LIMITS.zip} bytes)`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-loader-index-'));
  try {
    console.log(`  unpacking ${path.basename(zipFile)} the way the app will (a minute for a full release)...`);
    const { appDir, shipped } = await loaderUpdate.extractAppZip(zipFile, path.join(work, 'stage'));
    const pkg = loaderUpdate.readAsarPackage(path.join(appDir, ...loaderUpdate.ASAR.split('/')));
    if (!loaderUpdate.parseVersion(pkg.version)) fail(`its package.json has the version "${pkg.version}", not x.y.z`);
    loaderUpdate.checkStagedApp(appDir, { version: pkg.version, channel: loaderUpdate.channelOf(pkg) });
    if (pkg.asciiwrapsUpdateTest !== undefined) fail('it is a test build, never a release');
    const built = beside(zipFile, appDir, pkg.version);
    console.log(`  ${shipped.files.length} files; version ${pkg.version}, channel ${loaderUpdate.channelOf(pkg)}${pkg.asciiwrapsChannel ? '' : ' (no "asciiwrapsChannel" in it: by its major version)'}`);
    return { version: pkg.version, channel: loaderUpdate.channelOf(pkg), name: path.basename(zipFile), sha256: sha256File(zipFile), size, ...built };
  } catch (err) {
    if (err instanceof loaderUpdate.UpdateError || err.name === 'InstallError') fail(`the app would refuse this zip: ${err.message}`);
    throw err;
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 }); }
}

// The code update, the installer and the portable exe built with this zip
// (build-info.json and SHA256SUMS.txt beside it), checked: { code, installer,
// portable }, or {} with a warning when the zip is on its own.
function beside(zipFile, appDir, version) {
  const dir = path.dirname(zipFile);
  let info;
  try { info = JSON.parse(fs.readFileSync(path.join(dir, 'build-info.json'), 'utf8')); }
  catch { console.warn('  warning: no build-info.json beside the zip: listing the zip only (no code update, installer or portable exe)'); return {}; }
  const sums = new Map(fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map(l => [l.slice(66), l.slice(0, 64)]));
  const asset = name => {
    const file = path.join(dir, name);
    const sha256 = sha256File(file);
    if (sums.get(name) !== sha256) fail(`${name} is not the file SHA256SUMS.txt lists: build again`);
    return { name, sha256, size: fs.statSync(file).size };
  };
  if (info.version !== version || info.zip !== path.basename(zipFile)) fail(`build-info.json beside the zip is of another build (${info.version}, ${info.zip})`);
  asset(info.zip);
  const code = asset(info.code);
  if (sha256File(path.join(appDir, ...loaderUpdate.ASAR.split('/'))) !== code.sha256) fail(`${info.code} is not the app.asar in the zip: build again`);
  const themes = loaderUpdate.themesFingerprint(appDir);
  if (!themes) fail('the themes in the zip could not be read');
  return { code: { ...code, electron: info.electron, themes }, installer: asset(info.installer), portable: asset(info.portable) };
}

function write(value, key) {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
  loaderUpdate.validateIndex(JSON.parse(bytes.toString('utf8')));
  fs.mkdirSync(INDEX_DIR, { recursive: true });
  fs.writeFileSync(FILE, bytes);
  if (key) {
    const sig = loaderUpdate.signIndex(bytes, key.privateKey);
    if (!loaderUpdate.verifyIndex(bytes, sig, [key.publicPem])) fail('the signature did not verify (this should not happen)');
    fs.writeFileSync(FILE + '.sig', sig + '\n');
    const official = loaderUpdate.verifyIndex(bytes, sig, [PUBLIC_KEY_PEM]);
    console.log(`  index/${loaderUpdate.INDEX_FILE} (sequence ${value.sequence}) signed${official ? ' with the official key' : ' with a key the app does not trust'}`);
  } else {
    try { fs.rmSync(FILE + '.sig'); } catch {}
    console.warn(`  index/${loaderUpdate.INDEX_FILE} (sequence ${value.sequence}) written UNSIGNED: no private key here; the app ignores it until it is signed`);
  }
}

async function build() {
  const channel = arg('--channel');
  if (!loaderUpdate.CHANNELS.includes(channel)) fail(`usage: --channel ${loaderUpdate.CHANNELS.join('|')} --zip <release zip>`);
  let release;
  if (arg('--zip')) {
    release = await readZip(arg('--zip'));
    if (release.channel !== channel) fail(`the zip is a ${release.channel} build (its package.json), not ${channel}`);
  } else if (arg('--asset-sha256')) {
    const version = arg('--version');
    const name = arg('--asset-name');
    const sha256 = String(arg('--asset-sha256') || '').toLowerCase().replace(/^sha256:/, '');
    const size = Number(arg('--asset-size'));
    if (!loaderUpdate.parseVersion(version) || !name || !/^[0-9a-f]{64}$/.test(sha256) || !Number.isSafeInteger(size)) {
      fail('usage: --channel <c> --version <x.y.z> --asset-name <zip name> --asset-sha256 <hex> --asset-size <bytes>');
    }
    if (loaderUpdate.channelOf({ version }) !== channel) console.warn(`  warning: ${version} looks like a ${loaderUpdate.channelOf({ version })} version (1.x is experimental); the zip itself is not checked here`);
    release = { version, channel, name, sha256, size };
  } else fail('give --zip <release zip> (or, for a release whose zip is not here, --version, --asset-name, --asset-sha256 and --asset-size)');

  const notes = arg('--notes');
  const assetEntry = a => ({ url: loaderUpdate.releaseUrl(release.version, a.name), sha256: a.sha256, size: a.size });
  const { code, installer, portable } = release;
  const entry = {
    version: release.version,
    ...assetEntry(release),
    ...(notes ? { notes } : {}),
    ...(code && !has('--full-only') ? { code: { ...assetEntry(code), electron: code.electron, themes: code.themes } } : {}),
    ...(installer ? { installer: assetEntry(installer) } : {}),
    ...(portable ? { portable: assetEntry(portable) } : {}),
  };
  const before = readCurrent();
  const channels = {};
  for (const c of loaderUpdate.CHANNELS) {
    if (c === channel) channels[c] = entry;
    else if (before && before.value.channels[c]) {
      const o = before.value.channels[c];
      channels[c] = {
        version: o.version, url: o.url, sha256: o.sha256, size: o.size, ...(o.notes ? { notes: o.notes } : {}),
        ...(o.code ? { code: o.code } : {}), ...(o.installer ? { installer: o.installer } : {}), ...(o.portable ? { portable: o.portable } : {}),
      };
    }
  }
  const old = before && before.value.channels[channel];
  if (old && loaderUpdate.compareVersions(entry.version, old.version) < 0) fail(`${channel} is at ${old.version} already; ${entry.version} is older (the app never goes back a version)`);
  const changed = k => old[k] && entry[k] && old[k].sha256 !== entry[k].sha256;
  if (old && old.version === entry.version && (old.sha256 !== entry.sha256 || changed('code') || changed('installer') || changed('portable'))) fail(`${channel} ${entry.version} is listed with other bytes: a release's files must not change; give the new build a new version`);
  const key = (() => { try { return signing.loadKey(); } catch (err) { console.warn('build-loader-index: ' + err.message); return null; } })();
  // The file's own entries (the checked ones also carry the empty optional fields).
  const same = before && JSON.stringify(JSON.parse(before.bytes.toString('utf8')).channels) === JSON.stringify(channels);
  if (same && (!key || (before.sig && loaderUpdate.verifyIndex(before.bytes, before.sig, [PUBLIC_KEY_PEM])))) {
    console.log(`build-loader-index: index/${loaderUpdate.INDEX_FILE} is up to date (sequence ${before.value.sequence})`);
    return;
  }
  const sequence = before ? before.value.sequence + (same ? 0 : 1) : 1;
  write({ format: 1, kind: 'loader', sequence, generated: new Date().toISOString(), channels }, key);
  console.log(`\n${channel}: ${entry.version}  ${entry.size} bytes  sha256 ${entry.sha256}\n  ${entry.url}`);
  for (const k of ['code', 'installer', 'portable']) if (entry[k]) console.log(`  ${k}: ${entry[k].size} bytes  ${entry[k].url}`);
  console.log('Upload exactly these files to the release first, then push index/ to the modloader branch.');
}

async function check() {
  const problems = [];
  let current = null;
  try { current = readCurrent(); } catch (err) { problems.push(`index/${loaderUpdate.INDEX_FILE}: ${err.message}`); }
  if (!current && !problems.length) problems.push(`index/${loaderUpdate.INDEX_FILE} is missing`);
  if (current) {
    if (!current.sig) problems.push(`index/${loaderUpdate.INDEX_FILE} is not signed`);
    else {
      try { loaderUpdate.parseIndex(current.bytes, current.sig, [PUBLIC_KEY_PEM]); }
      catch (err) { problems.push(err.message); }
    }
    if (arg('--zip')) {
      const file = path.resolve(arg('--zip'));
      const sha = sha256File(file);
      const size = fs.statSync(file).size;
      const match = Object.entries(current.value.channels).find(([, e]) => [e, e.code, e.installer, e.portable].some(a => a && a.sha256 === sha && a.size === size));
      if (!match) problems.push(`${path.basename(file)} is not a file any channel names`);
      else console.log(`build-loader-index: ${path.basename(file)} is ${match[0]} ${match[1].version}`);
    }
  }
  for (const p of problems) console.error('FAIL ' + p);
  if (problems.length) process.exit(1);
  console.log(`build-loader-index: index/${loaderUpdate.INDEX_FILE} signed (sequence ${current.value.sequence}): ${Object.entries(current.value.channels).map(([c, e]) => `${c} ${e.version}`).join(', ')}`);
}

(async () => {
  if (has('--check')) await check();
  else await build();
})().catch(err => fail(err && err.stack || String(err)));
