'use strict';
/* Tests for Google sign-in in the player's browser (src/google-signin.js and
   the google-signin patch in src/game-patches.js). Plain node. With
   ASCIIWRAPS_CLIENT_DIR set (a folder of the live client's scripts, never
   committed), the patch is also applied to the live account-entry.js and the
   result must parse. Run by scripts/check.js (npm run check). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { create, bindingCookies } = require('../src/google-signin.js');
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

const GOOGLE = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y';

function run() {
  test('bindingCookies ignores Cloudflare cookies and reads every Set-Cookie', () => {
    eq(bindingCookies({}), [], 'none');
    eq(bindingCookies({ 'Set-Cookie': ['__cf_bm=abc; path=/; HttpOnly', '_cfuvid=1; path=/'] }), [], 'cloudflare only');
    eq(bindingCookies({ 'set-cookie': ['oauth_state=s; Secure; HttpOnly', '__cf_bm=a'] }), ['oauth_state'], 'binding');
    eq(bindingCookies({ 'Set-Cookie': 'g_state=1' }), ['g_state'], 'single string');
  });
  test('no start seen: not part of a direct sign-in', () => {
    const g = create();
    eq(g.decide(GOOGLE, 1000), null, 'decide');
  });
  test('start without a binding cookie: open in the browser, once', () => {
    const g = create();
    g.started({ 'set-cookie': ['__cf_bm=a'] }, 1000);
    eq(g.decide(GOOGLE, 2000), 'browser', 'first');
    eq(g.decide(GOOGLE, 2001), null, 'consumed');
  });
  test('start with a binding cookie: fall back to the code', () => {
    const g = create();
    g.started({ 'set-cookie': ['oauth_state=s'] }, 1000);
    eq(g.decide(GOOGLE, 2000), 'fallback', 'decide');
  });
  test('an address the server gives on its own host also opens in the browser', () => {
    const g = create();
    g.started({}, 1000);
    eq(g.decide('https://api.asciilands.io/v1/auth/google/redirect?x=1', 1500), 'browser', 'decide');
  });
  test('the code tab and non-https addresses are left alone; a stale start expires', () => {
    const g = create();
    g.started({}, 1000);
    eq(g.decide('https://asciilands.io/play/browserlands/signin.html#nonce=x', 1500), null, 'code tab');
    eq(g.decide('http://example.com/', 1500), null, 'http');
    eq(g.decide(GOOGLE, 1000 + 3 * 60 * 1000), null, 'stale');
  });
  test('isStart matches only the game API start call', () => {
    const g = create();
    eq(g.isStart('https://api.asciilands.io/v1/auth/google/start'), true, 'api');
    eq(g.isStart('https://api-na.asciilands.io/v1/auth/google/start'), true, 'api-na');
    eq(g.isStart('https://evil.example/v1/auth/google/start'), false, 'other host');
    eq(g.isStart('https://api.asciilands.io/v1/auth/discord/start'), false, 'discord');
  });
  test('google-signin is a built-in patch on account-entry.js with two edits', () => {
    const p = gamePatches.BUILTIN_PATCHES.find(x => x.id === 'google-signin');
    eq(!!p, true, 'present');
    eq(p.file, 'browserlands/account-entry.js', 'file');
    eq(p.edits.length, 2, 'edits');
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
