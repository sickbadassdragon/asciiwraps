'use strict';
/* npm run check: a syntax check (node --check) of every JavaScript file in
   src\, scripts\ and, when present, personal\ (optional local extras, not
   part of this repository), then the install tests (scripts/install-tests.js:
   the zip reader and its refusals, sound pack detection, sounds.json "order"
   and the sound pack layering), the recolour tests (scripts/recolor-tests.js:
   palette.json's colour map, and the theme creator's copy of the recolour)
   and the script mod tests (scripts/scriptmod-tests.js: the .asciimod format
   and its signature, the broker's address policy, the backstop's list and
   the leak check's private-key rule) and the recommended settings tests
   (scripts/recommend-tests.js: the preset, glyph density and resolution
   rules, and the GPU type) and the uninstaller tests
   (scripts/uninstall-tests.js: checkTarget's refusals, shipped-files.json
   and the .bat text). */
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
for (const dir of ['src', 'scripts', 'personal']) walk(path.join(ROOT, dir));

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

(async () => {
  const install = await require('./install-tests.js').run();
  console.log(`install tests: ${install.passed} passed, ${install.failed} failed`);
  const recolour = await require('./recolor-tests.js').run();
  console.log(`recolour tests: ${recolour.passed} passed, ${recolour.failed} failed`);
  const scriptMods = await require('./scriptmod-tests.js').run();
  console.log(`script mod tests: ${scriptMods.passed} passed, ${scriptMods.failed} failed`);
  const recommended = require('./recommend-tests.js').run();
  console.log(`recommended settings tests: ${recommended.passed} passed, ${recommended.failed} failed`);
  const uninstall = require('./uninstall-tests.js').run();
  console.log(`uninstaller tests: ${uninstall.passed} passed, ${uninstall.failed} failed`);
  process.exit(failed || install.failed || recolour.failed || scriptMods.failed || recommended.failed || uninstall.failed ? 1 : 0);
})().catch(err => {
  console.error('tests could not run:', err && err.stack || err);
  process.exit(1);
});
