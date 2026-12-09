'use strict';
/* Tests for the built-in google-signin patch (src/game-patches.js
   BUILTIN_PATCHES). Plain node. With ASCIIWRAPS_CLIENT_DIR set (a folder of
   the live client's scripts, never committed), the patch is also applied to
   the live account-entry.js and the result must parse. Run by
   scripts/check.js (npm run check). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const gamePatches = require('../src/game-patches.js');

const results = { passed: 0, failed: 0, skipped: [] };
function test(name, fn) {
  try { fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function eq(actual, expected, what) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

function run() {
  const p = gamePatches.BUILTIN_PATCHES.find(x => x.id === 'google-signin');
  test('google-signin is a built-in patch on account-entry.js with two edits', () => {
    eq(!!p, true, 'present');
    eq(p.file, 'browserlands/account-entry.js', 'file');
    eq(p.edits.length, 2, 'edits');
  });
  test('the panel keeps the 3 second wait and opens only the game sign-in page', () => {
    const r = p.edits[1].replace;
    eq(/let wait=3;/.test(r), true, 'wait');
    eq(/open\.disabled=true;/.test(r), true, 'starts disabled');
    eq((r.match(/window\.open\(/g) || []).length, 2, 'window.open: the panel button and the original line');
    eq(r.includes('window.open(url.href,'), true, 'opens url');
  });

  const dir = process.env.ASCIIWRAPS_CLIENT_DIR;
  const file = dir && ['account-entry.js', path.join('browserlands', 'account-entry.js')].map(f => path.join(dir, f)).find(f => fs.existsSync(f));
  if (!file) results.skipped.push('live account-entry.js (set ASCIIWRAPS_CLIENT_DIR)');
  else {
    test('the patch applies once to the live account-entry.js and the result parses', () => {
      const text = fs.readFileSync(file, 'utf8');
      const out = gamePatches.applyAll(gamePatches.forUrl('https://asciilands.io/play/browserlands/account-entry.js?v=1', gamePatches.BUILTIN_PATCHES), text);
      eq(out.results.map(r => r.applied), [true], 'applied');
      new vm.Script(out.text);
    });
  }
  return results;
}

module.exports = { run };
if (require.main === module) {
  const r = run();
  for (const s of r.skipped) console.log('skipped ' + s);
  console.log(`google sign-in tests: ${r.passed} passed, ${r.failed} failed`);
  process.exit(r.failed ? 1 : 0);
}
