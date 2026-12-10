'use strict';
/* npm run check: a syntax check (node --check) of every JavaScript file in
   src\, scripts\, optimizations\ and, when present, personal\ (optional
   local extras, not part of this repository), then the optimizations check
   (scripts/build-optimizations.js --check: every patches.json is what its
   patches.src.js makes), the optimizations tests
   (scripts/optimizations-tests.js: each one parses, off keys, every ported
   patch byte-identical to the old built-in list, the helpers' equivalence
   tests; with ASCIIWRAPS_CLIENT_DIR set, also every patch against the game's
   client scripts there) and the Google sign-in tests
   (scripts/google-signin-tests.js). */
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
for (const dir of ['src', 'scripts', 'optimizations', 'personal']) walk(path.join(ROOT, dir));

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

{
  const { problems, count } = require('./build-optimizations.js').check();
  for (const p of problems) console.error('FAIL optimizations: ' + p);
  if (problems.length) failed++;
  else console.log(`optimizations: ${count} up to date`);
}

try {
  const optimizations = require('./optimizations-tests.js').run();
  for (const s of optimizations.skipped) console.log('optimizations tests: skipped ' + s);
  console.log(`optimizations tests: ${optimizations.passed} passed, ${optimizations.failed} failed`);
  const google = require('./google-signin-tests.js').run();
  for (const s of google.skipped) console.log('google sign-in tests: skipped ' + s);
  console.log(`google sign-in tests: ${google.passed} passed, ${google.failed} failed`);
  process.exit(failed || optimizations.failed || google.failed ? 1 : 0);
} catch (err) {
  console.error('tests could not run:', err && err.stack || err);
  process.exit(1);
}
