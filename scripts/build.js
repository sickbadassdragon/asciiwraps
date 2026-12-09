'use strict';
/* Builds the release zip (build.bat runs this).

     node scripts/build.js                       every theme in themes\
     node scripts/build.js --public              only the themes git would share
     node scripts/build.js --copy-to-documents   also copy the zip to Documents

   1. electron-builder makes the app folder (no installer, nothing signed).
      Only package.json, src\, mods\README.txt (the copy the app writes
      into the player's mods folder) and builtin-mods\ (the bundled mods
      the app puts in the player's mods folder, without their
      patches.src.js sources) go into the app; never the
      optional local extras, and never web\ (the editors' web pages).
   2. The release folder is put together:
        Asciilands Desktop\Asciilands Desktop.exe (+ Electron's files)
        Asciilands Desktop\resources\themes\   the chosen themes (read-only;
                                     the player's own themes, mods and sound
                                     packs live in %APPDATA%\Asciilands Desktop)
        Asciilands Desktop\resources\shipped-files.json
                                     every file and folder of the release,
                                     for the uninstaller (only these are
                                     removed from the app's folder):
                                     { "version": 1, "app": "...",
                                       "files": [relative, "/", sorted],
                                       "dirs": [relative, deepest first] }
   3. The leak check reads it; any problem stops the build.
   4. It is zipped to dist\Asciilands-Desktop-<version>-win-x64.zip (with
      --public) or ...-win-x64-local.zip (without: may hold themes that are
      not shared, so it is named apart), and the zip's SHA256 is written to
      dist\SHA256SUMS.txt. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { zipFolder } = require('./zip.js');
const leakCheck = require('./leak-check.js');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const pkg = require(path.join(ROOT, 'package.json'));
const APP_NAME = pkg.productName;                         // "Asciilands Desktop"
const THEME_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const args = new Set(process.argv.slice(2).map(a => a.toLowerCase()));
const PUBLIC = args.has('--public');
const COPY = args.has('--copy-to-documents');
const ZIP_NAME = `Asciilands-Desktop-${pkg.version}-win-x64${PUBLIC ? '' : '-local'}.zip`;

const step = text => console.log('\n== ' + text);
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

// Themes for the build: theme id -> list of files (relative to the theme), or
// null for "the whole folder".
function chooseThemes() {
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

async function main() {
  console.log(`Building ${APP_NAME} ${pkg.version} (${PUBLIC ? 'public: shared themes only' : 'every theme in themes\\'})`);
  if (fs.existsSync(path.join(ROOT, 'personal'))) console.log('   Optional local extras are never part of the build.');
  // The bundled mods must be generated and signed (npm run sign-builtin-mods).
  {
    const { problems, warnings } = require('./build-builtin-mods.js').check();
    for (const w of warnings) console.warn('   warning: ' + w);
    if (problems.length) fail('The bundled mods are not ready:\n   ' + problems.join('\n   '));
  }

  step('1/5  Making the app folder with electron-builder (this takes a minute)');
  const builderOut = path.join(DIST, 'builder');
  rm(builderOut);
  const builder = require('electron-builder');
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('dir', builder.Arch.x64),
    config: { ...pkg.build, directories: { ...(pkg.build.directories || {}), output: builderOut } },
    publish: 'never',
  });
  const unpacked = path.join(builderOut, 'win-unpacked');
  if (!fs.existsSync(path.join(unpacked, APP_NAME + '.exe'))) fail('electron-builder did not make "' + APP_NAME + '.exe".');

  step('2/5  Putting the release folder together');
  const stageRoot = path.join(DIST, 'stage');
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

  step('3/5  Leak check');
  const result = leakCheck.report(leakCheck.check(stage, ROOT));
  console.log(result.text);
  fs.writeFileSync(path.join(DIST, 'leak-check.txt'), result.text + '\n');
  if (result.failed) fail('the leak check found something that must not be in the public app (see above).');

  step('4/5  Zipping');
  const zipFile = path.join(DIST, ZIP_NAME);
  rm(zipFile);
  const { files, bytes } = zipFolder(stage, zipFile);
  console.log(`   ${files} files, ${(bytes / 1048576).toFixed(1)} MB`);

  step('5/5  Checksum');
  const hash = sha256(zipFile);
  fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), `${hash}  ${ZIP_NAME}\n`);
  console.log(`   SHA256  ${hash}`);
  console.log('   written to dist\\SHA256SUMS.txt');

  if (COPY) {
    const docs = path.join(os.homedir(), 'Documents');
    fs.mkdirSync(docs, { recursive: true });
    fs.copyFileSync(zipFile, path.join(docs, ZIP_NAME));
    console.log(`\n   Copied to ${path.join(docs, ZIP_NAME)}`);
  }

  console.log(`\nDone. Your zip is here:\n   ${zipFile}\n`);
}

main().catch(err => fail(err && err.stack || String(err)));
