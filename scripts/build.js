'use strict';
/* Builds the release zip (build.bat runs this).

     node scripts/build.js                       the zip
     node scripts/build.js --copy-to-documents   also copy the zip to Documents

   1. electron-builder makes the app folder (no installer, nothing signed).
      Only package.json, src\ and optimizations\ (without their
      patches.src.js sources) go into the app; never the optional local
      extras.
   2. The release folder is put together:
        Asciilands Desktop\Asciilands Desktop.exe (+ Electron's files)
   3. The leak check reads it; any problem stops the build.
   4. It is zipped to dist\Asciilands-Desktop-<version>-win-x64.zip, and the
      zip's SHA256 is written to dist\SHA256SUMS.txt. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { zipFolder } = require('./zip.js');
const leakCheck = require('./leak-check.js');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const pkg = require(path.join(ROOT, 'package.json'));
const APP_NAME = pkg.productName;                         // "Asciilands Desktop"

const args = new Set(process.argv.slice(2).map(a => a.toLowerCase()));
const COPY = args.has('--copy-to-documents');
const ZIP_NAME = `Asciilands-Desktop-${pkg.version}-win-x64.zip`;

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

async function main() {
  console.log(`Building ${APP_NAME} ${pkg.version}`);
  if (fs.existsSync(path.join(ROOT, 'personal'))) console.log('   Optional local extras are never part of the build.');
  // Every optimization's patches.json must be up to date (node scripts/build-optimizations.js).
  {
    const { problems } = require('./build-optimizations.js').check();
    if (problems.length) fail('The optimizations are not ready:\n   ' + problems.join('\n   '));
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
