'use strict';
/* Builds the release files (build.bat runs this).

     node scripts/build.js                       every theme in themes\
     node scripts/build.js --public              only the themes git would share
     node scripts/build.js --copy-to-documents   also copy the zip to Documents

   1. electron-builder makes the app folder (nothing signed). Only
      package.json, src\, mods\README.txt (the copy the app writes into the
      player's mods folder) and builtin-mods\ (the bundled mods the app puts
      in the player's mods folder, without their patches.src.js sources) go
      into the app; never the optional local extras, and never web\ (the
      editors' web pages). Of the bundled mods only the "Game Optimization"
      ones and the system mods ("system": true, part of the app, e.g.
      asciiwraps-report) ship (releaseBundledMods): they are in the download,
      on from the first start. The others (far-terrain and
      screenshot-camera, type "Interface": INDEX_ONLY, checked by name too)
      are left out of the release and offered in the mod index
      (index\mods.json, built by scripts/build-index.js) for the player to
      download; once downloaded they update like the rest. Run from source,
      every bundled mod is still seeded.
   2. The release folder is put together:
        Asciilands Desktop\Asciilands Desktop.exe (+ Electron's files)
        Asciilands Desktop\resources\themes\   the chosen themes (read-only;
                                     the player's own themes, mods and sound
                                     packs live in %APPDATA%\Asciilands Desktop)
        Asciilands Desktop\resources\shipped-files.json
                                     every file and folder of the release,
                                     for the uninstaller (only these are
                                     removed from a zip copy's folder) and the
                                     updates:
                                     { "version": 1, "app": "...",
                                       "files": [relative, "/", sorted],
                                       "dirs": [relative, deepest first] }
      Its app.asar is checked file by file against the sources: it is also
      the code update.
   3. The leak check reads it; any problem stops the build.
   4. From exactly that folder, into dist\ (with --public; without it the
      zip's, the Setup exe's and the portable exe's names end in -local: they
      may hold themes that are not shared):
        Asciiwraps-Modloader-Setup-<version>.exe      the installer
        Asciiwraps-Modloader-<version>-portable.exe   one exe that runs from wherever it is saved
        Asciiwraps-Modloader-<version>-win-x64.zip    the zip (no install)
        Asciiwraps-Modloader-<version>-app.asar       the code update
        SHA256SUMS.txt, and build-info.json (the version and the exact
        Electron, which the update list needs: scripts/build-loader-index.js)

   Test builds of the installer and the updates (never a release):
     node scripts/build.js --update-test <config.json> --out <folder> [--version x.y.z]
   <config.json> is what package.json gets as "asciiwrapsUpdateTest"
   (src/test-build.js: a local server, a test key, its own profile, name,
   appId and link scheme). --out must not be in dist\. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { zipFolder } = require('./zip.js');
const leakCheck = require('./leak-check.js');

const ROOT = path.join(__dirname, '..');
const testBuild = require('../src/test-build.js');
const loaderUpdate = require('../src/loader-update.js');
const pkg = require(path.join(ROOT, 'package.json'));
const APP_NAME = pkg.productName;                         // "Asciilands Desktop" (inside: app-name.js)
const { DISPLAY_NAME } = require('../src/app-name.js');
const THEME_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const argv = process.argv.slice(2);
const args = new Set(argv.map(a => a.toLowerCase()));
const PUBLIC = args.has('--public');
const COPY = args.has('--copy-to-documents');
const value = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const names = version => {
  const local = PUBLIC ? '' : '-local';
  return {
    zip: `Asciiwraps-Modloader-${version}-win-x64${local}.zip`,
    installer: `Asciiwraps-Modloader-Setup-${version}${local}.exe`,
    portable: `Asciiwraps-Modloader-${version}-portable${local}.exe`,
    code: `Asciiwraps-Modloader-${version}-app.asar`,
  };
};

const step = text => console.log('\n== ' + text);

// The bundled mods by type: { ship: [ids], leave: [ids] }. Only "Game
// Optimization" mods and system mods ("system": true: part of the app, never
// in the mod index) go into the release; the rest come from the mod index.
const RELEASE_TYPE = 'Game Optimization';
function releaseBundledMods() {
  const dir = path.join(ROOT, 'builtin-mods');
  const out = { ship: [], leave: [] };
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || !fs.existsSync(path.join(dir, e.name, 'manifest.json'))) continue;
    const m = JSON.parse(fs.readFileSync(path.join(dir, e.name, 'manifest.json'), 'utf8'));
    (m.type === RELEASE_TYPE || m.system === true ? out.ship : out.leave).push(e.name);
  }
  out.ship.sort(); out.leave.sort();
  return out;
}
// The Interface mods that must never be in the release whatever their manifest says (they come from the mod
// index only, autoDownload false): alchemy-notebook, far-terrain, screenshot-camera (since far-terrain 2.0.0 moved its camera out) and
// waypoint-notebook.
const INDEX_ONLY = ['alchemy-notebook', 'far-terrain', 'screenshot-camera', 'waypoint-notebook'];
// What is wrong with a { ship, leave } split for a release: [text] (none: fine). Also tested by
// scripts/builtin-mods-tests.js.
function releaseProblems(split) {
  const out = [];
  for (const id of INDEX_ONLY) {
    if (split.ship.includes(id)) out.push(id + ' must not be bundled in the release (it comes from the mod index)');
    else if (!split.leave.includes(id)) out.push(id + ' is not among the bundled mods (builtin-mods\\' + id + ' missing?)');
  }
  return out;
}
const fail = text => { console.error('\nBUILD FAILED: ' + text); process.exit(1); };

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

// Never shipped from inside a theme: work in progress, previews, backups.
const keepThemeFile = (name, isDir) => !name.startsWith('.') && !name.startsWith('_')
  && !(isDir && name.toLowerCase() === 'previews') && !/\.(bak|orig)(-|$)|\.bak\b/i.test(name)
  && !/^(thumbs\.db|desktop\.ini)$/i.test(name);

// Themes players get from Browse themes/soundpacks (the mod index's "looks"),
// never in the release: a new player installs them from the menu.
const INDEX_ONLY_THEMES = ['arcane'];
function chooseThemes() {
  const all = chooseAllThemes();
  for (const id of INDEX_ONLY_THEMES) all.delete(id);
  return all;
}
// Themes for the build: theme id -> list of files (relative to the theme), or
// null for "the whole folder".
function chooseAllThemes() {
  const themesDir = path.join(ROOT, 'themes');
  const local = fs.existsSync(themesDir)
    ? fs.readdirSync(themesDir, { withFileTypes: true }).filter(e => e.isDirectory() && THEME_ID.test(e.name) && e.name.toLowerCase() !== 'original').map(e => e.name)
    : [];
  if (!PUBLIC) return new Map(local.map(id => [id, null]));

  // Public: exactly the theme files git would share (tracked, or new and not
  // ignored). Without git, a downloaded copy of the source has only those.
  let listed;
  try {
    listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'themes'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    // In a git checkout the ignored themes may be on disk: never guess there.
    if (fs.existsSync(path.join(ROOT, '.git'))) fail('--public needs git to tell the shared themes apart, and git did not run. Install Git, or build without --public.');
    console.log('   git is not available here, so every theme in themes\\ is used.');
    console.log('   (A download of the source code only contains the public themes.)');
    return new Map(local.map(id => [id, null]));
  }
  const out = new Map();
  for (const file of listed.split('\0').filter(Boolean)) {
    const parts = file.split('/');
    if (parts.length < 3 || !THEME_ID.test(parts[1])) continue;
    if (!fs.existsSync(path.join(ROOT, file))) continue;
    if (!out.has(parts[1])) out.set(parts[1], []);
    out.get(parts[1]).push(parts.slice(2).join('/'));
  }
  return out;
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

// resources\shipped-files.json: every file in the release folder (itself
// included) and every folder, relative, with "/". The uninstaller removes
// exactly these from the app's folder and leaves anything else there.
const SHIPPED_LIST = 'resources/shipped-files.json';
function writeShippedList(stage) {
  const files = [SHIPPED_LIST];
  const dirs = [];
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix + entry.name;
      if (entry.isDirectory()) { dirs.push(rel); walk(path.join(dir, entry.name), rel + '/'); }
      else if (rel !== SHIPPED_LIST) files.push(rel);
    }
  };
  walk(stage, '');
  const depth = rel => rel.split('/').length;
  const list = {
    version: 1,
    app: APP_NAME,
    files: [...new Set(files)].sort(),
    dirs: dirs.sort().sort((a, b) => depth(b) - depth(a)),
  };
  fs.writeFileSync(path.join(stage, ...SHIPPED_LIST.split('/')), JSON.stringify(list, null, 2) + '\n');
  return list;
}

// The settings of this build: { out, version, test (the test build's
// settings, or null) }. A release can never carry test settings.
function buildKind() {
  if (!argv.includes('--update-test')) {
    if (pkg.asciiwrapsUpdateTest !== undefined) fail('package.json has "asciiwrapsUpdateTest": that is for test builds only, never a release.');
    if (argv.includes('--out') || argv.includes('--version')) fail('--out and --version are for --update-test builds only.');
    return { out: path.join(ROOT, 'dist'), version: pkg.version, test: null };
  }
  let test = null;
  try { test = testBuild.read({ asciiwrapsUpdateTest: JSON.parse(fs.readFileSync(path.resolve(value('--update-test')), 'utf8')) }); }
  catch (err) { fail(`--update-test: ${err.message}`); }
  if (test.publicKeyPem.trim() === require('../src/mod-signing-key.js').PUBLIC_KEY_PEM.trim()) fail('--update-test: a test build must not trust the official key');
  if (test.appId === pkg.build.appId || test.name === pkg.build.nsis.shortcutName) fail('--update-test: a test build needs its own "appId" and "name"');
  if (!value('--out')) fail('--update-test needs --out <folder> (never dist\\)');
  const out = path.resolve(value('--out'));
  if ((out + path.sep).toLowerCase().startsWith(path.join(ROOT, 'dist').toLowerCase() + path.sep)) fail('--update-test: --out must not be in dist\\');
  const version = value('--version') || pkg.version;
  if (!loaderUpdate.parseVersion(version)) fail(`--version ${version} is not x.y.z`);
  return { out, version, test };
}

// Every file in the app.asar (also the code update) is byte for byte its
// source file (a file changed while electron-builder packed it makes an
// app.asar whose header and contents disagree; it would not start). The
// package.json files are electron-builder's own rewrites.
function checkAsar(asarFile, { version, test }) {
  const appPkg = loaderUpdate.readAsarPackage(asarFile);
  if (appPkg.version !== version) fail(`the app's package.json has version ${appPkg.version}, not ${version}`);
  if (appPkg.main !== 'src/boot.js') fail(`the app's entry point is ${appPkg.main}, not src/boot.js (the code updates need it)`);
  if (!test && appPkg.asciiwrapsUpdateTest !== undefined) fail('the app\'s package.json has test settings: never in a release');
  if (test && !appPkg.asciiwrapsUpdateTest) fail('the test build has no test settings');
  const asar = require('@electron/asar');
  let checked = 0;
  for (const listed of asar.listPackage(asarFile)) {
    const rel = listed.replace(/^[\\/]+/, '');
    const info = asar.statFile(asarFile, rel);
    if (info.files || path.basename(rel) === 'package.json') continue;
    if (info.unpacked) fail(`app.asar: ${rel} is unpacked (not expected)`);
    let source;
    try { source = fs.readFileSync(path.join(ROOT, rel)); } catch { fail(`app.asar: ${rel} has no source file`); }
    if (!asar.extractFile(asarFile, rel).equals(source)) fail(`app.asar: ${rel} is not its source file (was it changed during the build?)`);
    checked++;
  }
  console.log(`   app.asar: version ${appPkg.version}, ${checked} files identical to their sources${test ? ', TEST settings' : ''}`);
}

async function main() {
  const kind = buildKind();
  const { out: OUT, version, test } = kind;
  const NAMES = names(version);
  console.log(`Building ${DISPLAY_NAME} ${version} (${test ? `TEST BUILD into ${OUT}; not a release` : PUBLIC ? 'public: shared themes only' : 'every theme in themes\\'})`);
  if (fs.existsSync(path.join(ROOT, 'personal'))) console.log('   Optional local extras are never part of the build.');
  // The bundled mods must be generated and signed (npm run sign-builtin-mods).
  {
    const { problems, warnings } = require('./build-builtin-mods.js').check();
    for (const w of warnings) console.warn('   warning: ' + w);
    if (problems.length) fail('The bundled mods are not ready:\n   ' + problems.join('\n   '));
  }

  step('1/5  Making the app folder with electron-builder (this takes a minute)');
  fs.mkdirSync(OUT, { recursive: true });
  const builderOut = path.join(OUT, 'builder');
  rm(builderOut);
  const builder = require('electron-builder');
  const bundledMods = releaseBundledMods();
  { const bad = releaseProblems(bundledMods); if (bad.length) fail(bad.join('; ')); }
  console.log(`   Bundled mods in the release (${RELEASE_TYPE}, and system mods): ${bundledMods.ship.join(', ') || '(none)'}`);
  console.log(`   Left out (in the mod index instead): ${bundledMods.leave.join(', ') || '(none)'}`);
  const config = {
    ...pkg.build,
    ...(test ? { appId: test.appId, extraMetadata: { version, asciiwrapsUpdateTest: test } } : {}),
    files: [...pkg.build.files, ...bundledMods.leave.map(id => `!builtin-mods/${id}/**/*`)],
    directories: { ...(pkg.build.directories || {}), output: builderOut },
  };
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('dir', builder.Arch.x64),
    config,
    publish: 'never',
  });
  const unpacked = path.join(builderOut, 'win-unpacked');
  if (!fs.existsSync(path.join(unpacked, APP_NAME + '.exe'))) fail('electron-builder did not make "' + APP_NAME + '.exe".');
  // Checked in the archive itself: exactly the optimization mods are in it.
  {
    const asarFile = path.join(unpacked, 'resources', 'app.asar');
    const inside = new Set(require('@electron/asar').listPackage(asarFile)
      .map(p => p.replace(/\\/g, '/').split('/')).filter(p => p[1] === 'builtin-mods' && p.length >= 3).map(p => p[2]));
    const leaked = bundledMods.leave.filter(id => inside.has(id));
    const missing = bundledMods.ship.filter(id => !inside.has(id));
    if (leaked.length) fail('These mods must not be bundled in the release: ' + leaked.join(', '));
    if (missing.length) fail('These optimization or system mods are missing from the release: ' + missing.join(', '));
  }

  step('2/5  Putting the release folder together');
  const stageRoot = path.join(OUT, 'stage');
  const stage = path.join(stageRoot, APP_NAME);
  rm(stageRoot);
  copyTree(unpacked, stage);
  const themes = chooseThemes();
  for (const [id, files] of themes) {
    const from = path.join(ROOT, 'themes', id);
    const to = path.join(stage, 'resources', 'themes', id);
    if (!files) copyTree(from, to, keepThemeFile);
    else {
      for (const rel of files) {
        if (rel.split('/').some(part => !keepThemeFile(part, false))) continue;
        fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
        fs.copyFileSync(path.join(from, rel), path.join(to, rel));
      }
    }
  }
  fs.mkdirSync(path.join(stage, 'resources', 'themes'), { recursive: true });
  // No mods\ or sounds\ beside the exe: the app makes them in userData.
  console.log('   Themes: ' + ([...themes.keys()].join(', ') || '(none)'));
  const shipped = writeShippedList(stage);
  console.log(`   shipped-files.json: ${shipped.files.length} files, ${shipped.dirs.length} folders`);
  const asarFile = path.join(stage, 'resources', 'app.asar');
  checkAsar(asarFile, kind);

  step('3/5  Leak check');
  const result = leakCheck.report(leakCheck.check(stage, ROOT));
  console.log(result.text);
  fs.writeFileSync(path.join(OUT, 'leak-check.txt'), result.text + '\n');
  if (result.failed) fail('the leak check found something that must not be in the public app (see above).');

  step('4/5  The installer, the portable exe, the zip and the code update');
  for (const name of Object.values(NAMES)) rm(path.join(OUT, name));
  // The installer and the portable exe: from the checked folder (prepackaged).
  // Their names, shortcuts and Apps entry say DISPLAY_NAME; the app's exe
  // keeps APP_NAME.
  let include = pkg.build.nsis.include;
  if (test) {
    include = path.join(OUT, 'installer-test.nsh');
    fs.writeFileSync(include, `!define ASCIIWRAPS_SCHEME "${test.scheme}"\r\n!include "${path.join(ROOT, pkg.build.nsis.include)}"\r\n`);
  }
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget(['nsis', 'portable'], builder.Arch.x64),
    prepackaged: stage,
    config: {
      ...config,
      productName: test ? test.name : DISPLAY_NAME,
      win: { ...config.win, executableName: APP_NAME },
      nsis: {
        ...config.nsis, include, artifactName: NAMES.installer,
        ...(test ? { shortcutName: test.name, uninstallDisplayName: test.name } : {}),
      },
      portable: { ...config.portable, artifactName: NAMES.portable },
    },
    publish: 'never',
  });
  for (const name of [NAMES.installer, NAMES.portable]) {
    if (!fs.existsSync(path.join(builderOut, name))) fail(`electron-builder did not make ${name}.`);
    fs.copyFileSync(path.join(builderOut, name), path.join(OUT, name));
  }
  // The portable target copies its elevate.exe into the folder afterwards (and
  // has no option not to). Removed: the updater (1.3.4 too) refuses a zip with
  // a file shipped-files.json does not name.
  rm(path.join(stage, 'resources', 'elevate.exe'));
  const { files, bytes } = zipFolder(stage, path.join(OUT, NAMES.zip));
  if (files !== shipped.files.length) fail(`the zip has ${files} files, shipped-files.json names ${shipped.files.length}: the installer or portable build changed the app folder`);
  fs.copyFileSync(asarFile, path.join(OUT, NAMES.code));
  // The Electron a code update needs: the one packed into this build.
  const electron = require('electron/package.json').version;
  for (const name of [NAMES.installer, NAMES.portable]) console.log(`   ${name}  ${(fs.statSync(path.join(OUT, name)).size / 1048576).toFixed(1)} MB`);
  console.log(`   ${NAMES.zip}  ${(bytes / 1048576).toFixed(1)} MB, ${files} files`);
  console.log(`   ${NAMES.code}  ${(fs.statSync(asarFile).size / 1048576).toFixed(1)} MB (the code update), Electron ${electron}`);

  step('5/5  Checksums');
  const lines = Object.values(NAMES).map(name => `${sha256(path.join(OUT, name))}  ${name}`);
  console.log(lines.map(l => '   ' + l).join('\n'));
  fs.writeFileSync(path.join(OUT, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, 'build-info.json'), JSON.stringify({ version, electron, ...NAMES }, null, 2) + '\n');

  if (COPY) {
    const docs = path.join(os.homedir(), 'Documents');
    fs.mkdirSync(docs, { recursive: true });
    fs.copyFileSync(path.join(OUT, NAMES.zip), path.join(docs, NAMES.zip));
    console.log(`\n   Copied to ${path.join(docs, NAMES.zip)}`);
  }

  console.log(`\nDone. Your files are in:\n   ${OUT}\n`);
}

if (require.main === module) main().catch(err => fail(err && err.stack || String(err)));

module.exports = { releaseBundledMods, releaseProblems, RELEASE_TYPE, INDEX_ONLY, INDEX_ONLY_THEMES, chooseThemes };
