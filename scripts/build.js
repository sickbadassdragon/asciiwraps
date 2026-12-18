'use strict';
/* Builds the release (build.bat runs this): three ways to get the same app.

     node scripts/build.js                       the release, in dist\
     node scripts/build.js --copy-to-documents   also copy the three files to Documents

   dist\ then holds
     Asciilands-Desktop-<version>-win-x64.zip        unzip anywhere, start the exe
     Asciilands-Desktop-Setup-<version>.exe          the installer (per user, no admin)
     Asciilands-Desktop-<version>-portable.exe       one exe that runs from wherever it is saved
     Asciilands-Desktop-<version>-app.asar           the app's own code: the code update
                                                     (docs/updates.md), not for players to run
     SHA256SUMS.txt                                  the sha256 of all four
     build-info.json                                 the version and the exact Electron
                                                     version (read from the built exe),
                                                     for scripts/build-update-index.js

   1. electron-builder makes the app folder. Only package.json, src\ and
      optimizations\ (without their patches.src.js sources) go into the app;
      never the optional local extras.
   2. The release folder is put together:
        Asciilands Desktop\Asciilands Desktop.exe (+ Electron's files)
      and its app.asar's package.json is checked (the version, the stable
      channel, the entry point src/boot.js, no updater test settings). That
      app.asar is also the code update (Asciilands-Desktop-<version>-app.asar),
      and the built exe is asked its Electron version.
   3. The leak check reads it; any problem stops the build.
   4. The installer (NSIS, one click, per user) and the portable exe are made
      by electron-builder from exactly that checked folder (prepackaged).
   5. The folder is zipped.
   6. The four files' sha256 go to SHA256SUMS.txt.
   Nothing is signed (no code-signing certificate): Windows SmartScreen warns
   about the two exes until they are known (docs/updates.md).

   A test build of the updater (docs/updates.md, "Testing"), never a release:
     node scripts/build.js --update-test <config.json> --out <folder> [--version x.y.z]
   config.json: { baseUrl: "http://127.0.0.1:<port>/", publicKeyPem, userData, answer?,
                  sharedDir?, appData? (docs/side-by-side.md) }
   It is put into the app's package.json as "asciiwrapsUpdateTest" (and the
   version, if given), so that build reads its update list from that local
   server, trusts only that test key and keeps its own profile folder. The
   files go to <folder>, never to dist\. A release build refuses to run when
   package.json has that field, and fails if its app.asar does. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { zipFolder } = require('./zip.js');
const leakCheck = require('./leak-check.js');

const ROOT = path.join(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const APP_NAME = pkg.productName;                         // "Asciilands Desktop"

const argv = process.argv.slice(2);
const flag = name => argv.some(a => a.toLowerCase() === name);
const value = name => { const i = argv.findIndex(a => a.toLowerCase() === name); return i >= 0 ? argv[i + 1] : undefined; };
const COPY = flag('--copy-to-documents');

const step = text => console.log('\n== ' + text);
const fail = text => { console.error('\nBUILD FAILED: ' + text); process.exit(1); };

// ---------------------------------------------------------------- release or test build
const TEST_CONFIG = value('--update-test');
let testSettings = null;
let OUT = path.join(ROOT, 'dist');
let VERSION = pkg.version;
if (TEST_CONFIG) {
  const update = require('../src/update.js');
  try { testSettings = JSON.parse(fs.readFileSync(path.resolve(TEST_CONFIG), 'utf8')); }
  catch (err) { fail(`--update-test: ${err.message}`); }
  if (!update.isTestOrigin(update.originOf(testSettings.baseUrl)) || !/\/$/.test(testSettings.baseUrl)) fail('--update-test: "baseUrl" must be http://127.0.0.1:<port>/ (ending in /)');
  if (typeof testSettings.publicKeyPem !== 'string') fail('--update-test: "publicKeyPem" is missing');
  if (testSettings.publicKeyPem.trim() === require('../src/update-key.js').PUBLIC_KEY_PEM.trim()) fail('--update-test: a test build must not trust the official key');
  if (typeof testSettings.userData !== 'string' || !path.isAbsolute(testSettings.userData)) fail('--update-test: "userData" must be an absolute folder');
  for (const k of ['sharedDir', 'appData']) if (testSettings[k] !== undefined && (typeof testSettings[k] !== 'string' || !path.isAbsolute(testSettings[k]))) fail(`--update-test: "${k}" must be an absolute folder`);
  if (!value('--out')) fail('--update-test needs --out <folder> (never dist\\)');
  OUT = path.resolve(value('--out'));
  if (path.resolve(OUT).toLowerCase().startsWith(path.join(ROOT, 'dist').toLowerCase())) fail('--update-test: --out must not be in dist\\');
  if (value('--version')) VERSION = value('--version');
  if (!update.parseVersion(VERSION)) fail(`--version ${VERSION} is not x.y.z`);
} else {
  if (pkg.asciiwrapsUpdateTest !== undefined) fail('package.json has "asciiwrapsUpdateTest": that is for updater test builds only, never a release.');
  if (value('--out') || value('--version')) fail('--out and --version are for --update-test builds only.');
}
const extraMetadata = TEST_CONFIG ? { version: VERSION, asciiwrapsUpdateTest: testSettings } : {};

const NAMES = {
  zip: `Asciilands-Desktop-${VERSION}-win-x64.zip`,
  installer: `Asciilands-Desktop-Setup-${VERSION}.exe`,
  portable: `Asciilands-Desktop-${VERSION}-portable.exe`,
  code: `Asciilands-Desktop-${VERSION}-app.asar`,
};

function rm(target) { fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }

function copyTree(from, to, keep = () => true) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (!keep(entry.name, entry.isDirectory())) continue;
    if (entry.isDirectory()) copyTree(src, dst, keep);
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}

function sha256(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(1 << 20);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

// Every file in an app.asar: [{ name ('src/main.js'), offset, size, unpacked }].
function listAsar(asarFile) {
  const buf = fs.readFileSync(asarFile);
  const headerSize = buf.readUInt32LE(4);
  const tree = JSON.parse(buf.toString('utf8', 16, 16 + buf.readInt32LE(12)));
  const out = [];
  const walk = (node, prefix) => {
    for (const [name, entry] of Object.entries(node.files || {})) {
      const full = prefix ? prefix + '/' + name : name;
      if (entry.files) walk(entry, full);
      else if (!entry.link) out.push({ name: full, offset: 8 + headerSize + Number(entry.offset || 0), size: entry.size, unpacked: !!entry.unpacked });
    }
  };
  walk(tree, '');
  return { buf, files: out };
}

// package.json from an app.asar (its header, then that one file).
function readAsarPackage(asarFile) {
  const fd = fs.openSync(asarFile, 'r');
  try {
    const read = (length, position) => { const b = Buffer.alloc(length); fs.readSync(fd, b, 0, length, position); return b; };
    const headerSize = read(8, 0).readUInt32LE(4);
    const header = read(headerSize, 8);
    const tree = JSON.parse(header.toString('utf8', 8, 8 + header.readInt32LE(4)));
    const entry = tree.files['package.json'];
    return JSON.parse(read(entry.size, 8 + headerSize + Number(entry.offset)).toString('utf8'));
  } finally { fs.closeSync(fd); }
}

async function main() {
  console.log(`Building ${APP_NAME} ${VERSION}${TEST_CONFIG ? ` (UPDATER TEST BUILD into ${OUT}; not a release)` : ''}`);
  if (fs.existsSync(path.join(ROOT, 'personal'))) console.log('   Optional local extras are never part of the build.');
  // Every optimization's patches.json must be up to date (node scripts/build-optimizations.js).
  {
    const { problems } = require('./build-optimizations.js').check();
    if (problems.length) fail('The optimizations are not ready:\n   ' + problems.join('\n   '));
  }
  fs.mkdirSync(OUT, { recursive: true });
  const builder = require('electron-builder');
  const builderOut = path.join(OUT, 'builder');
  const config = { ...pkg.build, extraMetadata, directories: { ...(pkg.build.directories || {}), output: builderOut } };

  step('1/6  Making the app folder with electron-builder (this takes a minute)');
  rm(builderOut);
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('dir', builder.Arch.x64),
    config,
    publish: 'never',
  });
  const unpacked = path.join(builderOut, 'win-unpacked');
  if (!fs.existsSync(path.join(unpacked, APP_NAME + '.exe'))) fail('electron-builder did not make "' + APP_NAME + '.exe".');

  step('2/6  Putting the release folder together');
  const stageRoot = path.join(OUT, 'stage');
  const stage = path.join(stageRoot, APP_NAME);
  rm(stageRoot);
  copyTree(unpacked, stage);
  {
    const appPkg = readAsarPackage(path.join(stage, 'resources', 'app.asar'));
    if (appPkg.version !== VERSION) fail(`the app's package.json has version ${appPkg.version}, not ${VERSION}`);
    if (appPkg.asciiwrapsChannel !== 'stable') fail('the app\'s package.json is not on the stable channel');
    if (appPkg.main !== 'src/boot.js') fail(`the app's entry point is ${appPkg.main}, not src/boot.js (the code updates need it)`);
    if (!TEST_CONFIG && appPkg.asciiwrapsUpdateTest !== undefined) fail('the app\'s package.json has updater test settings: never in a release');
    if (TEST_CONFIG && !appPkg.asciiwrapsUpdateTest) fail('the test build has no updater test settings');
    console.log(`   app.asar: version ${appPkg.version}, channel ${appPkg.asciiwrapsChannel}${TEST_CONFIG ? ', updater TEST settings' : ', no test settings'}`);
    // Every other file in it must be byte for byte its source file (a file
    // changed while electron-builder packed it makes an app.asar whose
    // header and contents disagree; it would not start). This app.asar is
    // also the code update, so it is checked here, once.
    const { buf, files } = listAsar(path.join(stage, 'resources', 'app.asar'));
    let checked = 0;
    for (const f of files) {
      if (f.name === 'package.json') continue;
      if (f.unpacked) fail(`app.asar: ${f.name} is unpacked (not expected)`);
      let src;
      try { src = fs.readFileSync(path.join(ROOT, ...f.name.split('/'))); } catch { fail(`app.asar: ${f.name} has no source file`); }
      if (f.offset + f.size > buf.length || !buf.subarray(f.offset, f.offset + f.size).equals(src)) fail(`app.asar: ${f.name} is not its source file (was it changed during the build?)`);
      checked++;
    }
    console.log(`   app.asar: ${checked} files identical to their sources`);
  }

  // The code update is this app.asar exactly; its Electron is the built exe's own.
  const asarFile = path.join(stage, 'resources', 'app.asar');
  const codeFile = path.join(OUT, NAMES.code);
  rm(codeFile);
  fs.copyFileSync(asarFile, codeFile);
  let electronVersion = '';
  try {
    electronVersion = require('child_process').execFileSync(path.join(stage, APP_NAME + '.exe'), ['-e', 'process.stdout.write(process.versions.electron)'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 60000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (err) { fail(`the built exe could not be asked its Electron version: ${err.message}`); }
  if (!require('../src/update.js').ELECTRON_VERSION.test(electronVersion)) fail(`the built exe says its Electron version is "${electronVersion}"`);
  if (electronVersion !== require('electron/package.json').version) fail(`the built exe has Electron ${electronVersion}, node_modules has ${require('electron/package.json').version}`);
  console.log(`   ${NAMES.code}  ${(fs.statSync(codeFile).size / 1024).toFixed(0)} KB (the code update), Electron ${electronVersion}`);

  step('3/6  Leak check');
  const result = leakCheck.report(leakCheck.check(stage, ROOT));
  console.log(result.text);
  fs.writeFileSync(path.join(OUT, 'leak-check.txt'), result.text + '\n');
  if (result.failed) fail('the leak check found something that must not be in the public app (see above).');

  step('4/6  The installer and the portable exe (electron-builder, from the checked folder)');
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget(['nsis', 'portable'], builder.Arch.x64),
    prepackaged: stage,
    config,
    publish: 'never',
  });
  for (const kind of ['installer', 'portable']) {
    const made = path.join(builderOut, NAMES[kind]);
    if (!fs.existsSync(made)) fail(`electron-builder did not make ${NAMES[kind]}.`);
    const dest = path.join(OUT, NAMES[kind]);
    rm(dest);
    fs.copyFileSync(made, dest);
    console.log(`   ${NAMES[kind]}  ${(fs.statSync(dest).size / 1048576).toFixed(1)} MB`);
  }

  step('5/6  Zipping');
  const zipFile = path.join(OUT, NAMES.zip);
  rm(zipFile);
  const { files, bytes } = zipFolder(stage, zipFile);
  console.log(`   ${files} files, ${(bytes / 1048576).toFixed(1)} MB`);

  step('6/6  Checksums');
  const lines = [];
  for (const kind of ['zip', 'installer', 'portable', 'code']) {
    const hash = sha256(path.join(OUT, NAMES[kind]));
    lines.push(`${hash}  ${NAMES[kind]}`);
    console.log(`   ${hash}  ${NAMES[kind]}`);
  }
  fs.writeFileSync(path.join(OUT, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
  console.log(`   written to ${path.join(OUT, 'SHA256SUMS.txt')}`);
  fs.writeFileSync(path.join(OUT, 'build-info.json'), JSON.stringify({ version: VERSION, electron: electronVersion, code: NAMES.code }, null, 2) + '\n');
  console.log(`   ${path.join(OUT, 'build-info.json')}: ${VERSION}, Electron ${electronVersion}`);

  if (COPY) {
    const docs = path.join(os.homedir(), 'Documents');
    fs.mkdirSync(docs, { recursive: true });
    for (const name of [NAMES.zip, NAMES.installer, NAMES.portable]) fs.copyFileSync(path.join(OUT, name), path.join(docs, name));
    console.log(`\n   Copied to ${docs}`);
  }

  console.log(`\nDone. Your files are here:\n${Object.values(NAMES).map(n => '   ' + path.join(OUT, n)).join('\n')}\n`);
  if (!TEST_CONFIG) console.log('To offer it as an update: docs/updates.md, "Publishing an update".\n');
}

main().catch(err => fail(err && err.stack || String(err)));
