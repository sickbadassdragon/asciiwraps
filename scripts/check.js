'use strict';
/* npm run check: a syntax check (node --check) of every JavaScript file in
   src\, scripts\, builtin-mods\ and, when present, personal\ (optional local extras, not
   part of this repository), then the install tests (scripts/install-tests.js:
   the zip reader and its refusals, sound pack detection, sounds.json "order"
   and the sound pack layering), the recolour tests (scripts/recolor-tests.js:
   palette.json's colour map, and the theme creator's copy of the recolour)
   and the script mod tests (scripts/scriptmod-tests.js: the .asciimod format
   and its signature, format 2 and its trust rule, patches.json, the mods
   folder's seeding and move, the broker's address policy, the backstop's
   list and the leak check's private-key rule), the bundled mods check
   (scripts/build-builtin-mods.js --check), the bundled mods tests
   (scripts/builtin-mods-tests.js: each mod parses, LEGACY_SETTINGS, off
   keys, and every ported patch byte-identical to the old built-in list; with
   ASCIIWRAPS_CLIENT_DIR set, also against the game's client scripts there),
   the far buildings tests (scripts/far-buildings-tests.js: far-terrain's
   bake of the wiki's map feed and its fetch schedule and cache, with a
   mocked fetch), the far terrain tests (scripts/far-terrain-tests.js:
   far-terrain's camera model, from a tree in the pass or from the camera's own
   values when there is none; the Screenshot camera mod and its contract
   with far-terrain), the recommended settings tests
   (scripts/recommend-tests.js: the preset, glyph density and resolution
   rules, and the GPU type), the uninstaller tests
   (scripts/uninstall-tests.js: checkTarget's refusals, shipped-files.json
   and the .bat text), the mod index's signatures (index\mods.json,
   removed.json and uri.json must verify with the app's key) and the mod index tests
   (scripts/mod-index-tests.js: signatures, sequences, removals, auto-update,
   hashes, hosts, offline, packages; mocked fetch), and the developer mode
   tests (scripts/device-signing-tests.js: this PC's own signing key, its
   trust only in developer mode and never for bundled mods or the mod
   index, the approval's signer, per-mod storage and the state feed's
   extra fields), the loader's update list (index\loader.json, when there
   is one, must verify with the app's key) and the loader update tests
   (scripts/loader-update-tests.js: the list's signature and label,
   sequences, versions and channels, addresses, sizes and hashes, zip
   names, the app's side, the helper's swap and rollback in a temporary
   folder, the code updates and the installer, the start guard and boot.js,
   and released 1.3.4's updater against a new list and zip), and the share link tests (scripts/share-link-tests.js: the
   manifest's "share" and its handler, the link data and address, routes,
   the inbox, the share handler's rules). */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const files = [];
const walk = dir => {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && e.name !== 'node_modules') walk(full);
    else if (/\.(c|m)?js$/.test(e.name)) files.push(full);
  }
};
for (const dir of ['src', 'scripts', 'builtin-mods', 'personal']) walk(path.join(ROOT, dir));

let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    failed++;
    console.error('FAIL ' + path.relative(ROOT, file) + '\n' + String(err.stderr || err.message));
  }
}
console.log(`${files.length - failed} of ${files.length} files OK`);

// The sound editor's event list (web/sound/catalog.js) must match the app's catalog.
try {
  execFileSync(process.execPath, [path.join(__dirname, 'build-web-catalog.js'), '--check'], { stdio: ['ignore', 'ignore', 'pipe'] });
  console.log('web sound catalog: up to date');
} catch (err) {
  failed++;
  console.error('FAIL web/sound/catalog.js is out of date: run node scripts/build-web-catalog.js\n' + String(err.stderr || ''));
}

// The bundled mods (builtin-mods\): each patches.json is what its
// patches.src.js makes, and each signature verifies with the app's key
// (ASCIIWRAPS_ALLOW_UNSIGNED_BUILTINS=1 allows a missing or stale signature
// while they are not signed yet).
{
  const { problems, warnings, mods } = require('./build-builtin-mods.js').check();
  for (const w of warnings) console.warn('bundled mods: warning (ASCIIWRAPS_ALLOW_UNSIGNED_BUILTINS=1): ' + w);
  for (const p of problems) console.error('FAIL bundled mods: ' + p);
  if (problems.length) failed++;
  else console.log(`bundled mods: ${mods} up to date${warnings.length ? ' (unsigned allowed)' : ' and signed'}`);
}

// The mod index (index\): every file signed with the app's key.
{
  const modIndex = require('../src/mod-index.js');
  const { PUBLIC_KEY_PEM } = require('../src/mod-signing-key.js');
  const problems = [];
  for (const [kind, file] of Object.entries(modIndex.KINDS)) {
    const full = path.join(ROOT, 'index', file);
    try { modIndex.parseIndex(kind, fs.readFileSync(full), fs.readFileSync(full + '.sig', 'utf8'), [PUBLIC_KEY_PEM]); }
    catch (err) { problems.push(`index/${file}: ${err.code === 'ENOENT' ? 'missing (or its .sig is): run node scripts/build-index.js' : err.message}`); }
  }
  for (const p of problems) console.error('FAIL mod index: ' + p);
  if (problems.length) failed++;
  else console.log(`mod index: ${Object.values(modIndex.KINDS).map(f => 'index/' + f).join(', ')} signed`);
}

// The loader's update list (index\loader.json): signed with the app's key
// when it is there (scripts/build-loader-index.js).
{
  const loaderUpdate = require('../src/loader-update.js');
  const { PUBLIC_KEY_PEM } = require('../src/mod-signing-key.js');
  const full = path.join(ROOT, 'index', loaderUpdate.INDEX_FILE);
  if (!fs.existsSync(full)) console.log('loader index: index/loader.json not published yet');
  else {
    try {
      const index = loaderUpdate.parseIndex(fs.readFileSync(full), fs.readFileSync(full + '.sig', 'utf8'), [PUBLIC_KEY_PEM]);
      console.log(`loader index: index/loader.json signed (${Object.entries(index.channels).map(([c, e]) => c + ' ' + e.version).join(', ') || 'no channels'})`);
    } catch (err) {
      failed++;
      console.error('FAIL loader index: index/loader.json: ' + (err.code === 'ENOENT' ? 'its .sig is missing: run node scripts/build-loader-index.js' : err.message));
    }
  }
}

(async () => {
  const install = await require('./install-tests.js').run();
  console.log(`install tests: ${install.passed} passed, ${install.failed} failed`);
  const recolour = await require('./recolor-tests.js').run();
  console.log(`recolour tests: ${recolour.passed} passed, ${recolour.failed} failed`);
  const scriptMods = await require('./scriptmod-tests.js').run();
  console.log(`script mod tests: ${scriptMods.passed} passed, ${scriptMods.failed} failed`);
  const builtins = await require('./builtin-mods-tests.js').run();
  for (const s of builtins.skipped) console.log('bundled mods tests: skipped ' + s);
  console.log(`bundled mods tests: ${builtins.passed} passed, ${builtins.failed} failed`);
  const recommended = require('./recommend-tests.js').run();
  console.log(`recommended settings tests: ${recommended.passed} passed, ${recommended.failed} failed`);
  const uninstall = require('./uninstall-tests.js').run();
  console.log(`uninstaller tests: ${uninstall.passed} passed, ${uninstall.failed} failed`);
  const farBuildings = await require('./far-buildings-tests.js').run();
  console.log(`far buildings tests: ${farBuildings.passed} passed, ${farBuildings.failed} failed`);
  const farTerrain = require('./far-terrain-tests.js').run();
  console.log(`far terrain tests: ${farTerrain.passed} passed, ${farTerrain.failed} failed`);
  const google = require('./google-signin-tests.js').run();
  for (const s of google.skipped) console.log('google sign-in tests: skipped ' + s);
  console.log(`google sign-in tests: ${google.passed} passed, ${google.failed} failed`);
  const publicApi = await require('./public-api-tests.js').run();
  console.log(`public API tests: ${publicApi.passed} passed, ${publicApi.failed} failed`);
  const shareLinks = await require('./share-link-tests.js').run();
  console.log(`share link tests: ${shareLinks.passed} passed, ${shareLinks.failed} failed`);
  const index = await require('./mod-index-tests.js').run();
  console.log(`mod index tests: ${index.passed} passed, ${index.failed} failed`);
  const pageScripts = await require('./page-scripts-tests.js').run();
  console.log(`page script tests: ${pageScripts.passed} passed, ${pageScripts.failed} failed`);
  const device = await require('./device-signing-tests.js').run();
  console.log(`developer mode, storage and state tests: ${device.passed} passed, ${device.failed} failed`);
  const loaderUpdate = await require('./loader-update-tests.js').run();
  console.log(`loader update tests: ${loaderUpdate.passed} passed, ${loaderUpdate.failed} failed`);
  const sideBySide = await require('./side-by-side-tests.js').run();
  for (const s of sideBySide.skipped) console.log('side-by-side tests: skipped ' + s);
  console.log(`side-by-side tests: ${sideBySide.passed} passed, ${sideBySide.failed} failed`);
  const docs = await require('./docs-tests.js').run();
  console.log(`docs tests: ${docs.passed} passed, ${docs.failed} failed`);
  process.exit(failed || docs.failed || sideBySide.failed || install.failed || recolour.failed || scriptMods.failed || builtins.failed || recommended.failed || uninstall.failed || farBuildings.failed || farTerrain.failed || google.failed || publicApi.failed || shareLinks.failed || index.failed || pageScripts.failed || device.failed || loaderUpdate.failed ? 1 : 0);
})().catch(err => {
  console.error('tests could not run:', err && err.stack || err);
  process.exit(1);
});
