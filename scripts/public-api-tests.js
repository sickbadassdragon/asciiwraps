'use strict';
/* Tests for src/public-api.js: the one address on the game's site a mod may
   reach (GET https://asciilands.io/api/v1/public/...), the shared 15 s
   cache and the 3-per-5-s limit per mod. No network: request is a stub and
   the clock is set by hand. Run by scripts/check.js. */
const api = require('../src/public-api.js');

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; }
  catch (err) { failed++; failures.push(`${name}: ${err && err.message || err}`); }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg || 'assertion failed'); };
const BASE = 'https://asciilands.io/api/v1/public/';

function rig() {
  let t = 1000000;
  const sent = [];
  const answers = {};
  const io = api.create({
    now: () => t,
    request: async url => { sent.push(url); if (answers[url] instanceof Error) throw answers[url]; return answers[url] || { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, text: JSON.stringify({ url }) }; },
  });
  return { io, sent, answers, tick: ms => { t += ms; } };
}

async function run() {
  await test('addresses: only https://asciilands.io/api/v1/public/<something>', () => {
    const ok = [BASE + 'players', BASE + 'realms/1/map?x=1&y=2', BASE + 'a/b/c#frag', 'https://ASCIILANDS.IO/api/v1/public/x'];
    for (const u of ok) assert(api.checkPublicApi(u).ok, 'refused ' + u);
    assert(api.checkPublicApi(BASE + 'x#frag').key === BASE + 'x', 'the fragment is kept in the key');
    const bad = [
      BASE, 'https://asciilands.io/api/v1/publicx', 'https://asciilands.io/api/v1/private/me', 'https://asciilands.io/api/v1/public',
      'http://asciilands.io/api/v1/public/x', 'https://www.asciilands.io/api/v1/public/x', 'https://asciilands.com/api/v1/public/x',
      'https://asciilands.io:8443/api/v1/public/x', 'https://u:p@asciilands.io/api/v1/public/x', 'https://evil.io/api/v1/public/x',
      BASE + '../private/me', BASE + '%2e%2e/private/me', BASE + '..%2fprivate', BASE + 'a%2Fb', BASE + 'a\\..\\b', 'https://asciilands.io/api/v1/public/%2E%2E/x',
      'https://asciilands.io/api/v1/public/./../me', 'https://asciilands.io/API/v1/public/x', 'not a url', '', 'https://asciilands.io/api/v1/public/' + 'x'.repeat(3000),
    ];
    for (const u of bad) assert(!api.checkPublicApi(u).ok, 'allowed ' + u.slice(0, 80));
  });
  await test('the broker picks this route for any asciilands.io /api/ address, so the rest are refused here', () => {
    assert(api.isPublicApiAddress(BASE + 'x') && api.isPublicApiAddress('https://asciilands.io/api/v1/private/me'), 'not routed');
    assert(!api.isPublicApiAddress('https://example.com/api/v1/public/x') && !api.isPublicApiAddress('https://asciilands.io/play'), 'wrongly routed');
  });
  await test('GET only, no body', async () => {
    const { io, sent } = rig();
    assert((await io.get('m', BASE + 'x', { method: 'POST' })).error, 'POST allowed');
    assert((await io.get('m', BASE + 'x', { body: 'hi' })).error, 'a body allowed');
    assert((await io.get('m', BASE + 'x', { method: 'get' })).value, 'lower-case get refused');
    assert(sent.length === 1, 'sent ' + sent.length);
  });
  await test('cache: another mod asking within 15 s gets the cached answer; after 15 s it is fetched again', async () => {
    const { io, sent, tick } = rig();
    const a = await io.get('a', BASE + 'players');
    tick(14000);
    const b = await io.get('b', BASE + 'players');
    assert(a.value && !a.value.cached && b.value.cached && b.value.text === a.value.text && sent.length === 1, JSON.stringify([a, b, sent]));
    tick(1001);
    const c = await io.get('b', BASE + 'players');
    assert(!c.value.cached && sent.length === 2, 'not fetched again');
    assert((await io.get('a', BASE + 'players?page=2')).value && sent.length === 3, 'the query is not part of the key');
  });
  await test('a request already on its way is shared, not sent twice', async () => {
    const { io, sent } = rig();
    const [a, b] = await Promise.all([io.get('a', BASE + 'x'), io.get('b', BASE + 'x')]);
    assert(a.value && b.value && sent.length === 1 && b.value.cached, JSON.stringify(sent));
  });
  await test('limit: 3 uncached requests per mod in any 5 s; cached ones never count; each mod has its own', async () => {
    const { io, sent, tick } = rig();
    for (let i = 0; i < 3; i++) assert((await io.get('a', BASE + 'n' + i)).value, 'refused ' + i);
    const fourth = await io.get('a', BASE + 'n3');
    assert(fourth.error && /3 public API requests every 5 seconds/.test(fourth.error), JSON.stringify(fourth));
    for (let i = 0; i < 10; i++) assert((await io.get('a', BASE + 'n1')).value.cached, 'a cached answer was limited');
    assert((await io.get('b', BASE + 'n3')).value, 'mod b was limited by mod a');
    tick(4999);
    assert((await io.get('a', BASE + 'n4')).error, 'allowed before 5 s');
    tick(1);
    assert((await io.get('a', BASE + 'n4')).value, 'still refused after 5 s');
    assert(sent.length === 5, 'sent ' + sent.length);
  });
  await test('failures: not cached, the mod gets the reason; redirects are not followed', async () => {
    const { io, sent, answers } = rig();
    answers[BASE + 'bad'] = new Error('offline');
    assert(/offline/.test((await io.get('a', BASE + 'bad')).error), 'no reason');
    delete answers[BASE + 'bad'];
    assert((await io.get('a', BASE + 'bad')).value, 'the failure was cached');
    answers[BASE + 'moved'] = { redirect: 'https://evil.io/', status: 302 };
    assert(/redirect/.test((await io.get('a', BASE + 'moved')).error), 'a redirect was followed');
    assert(sent.length === 3, 'sent ' + sent.length);
  });
  await test('answers over 2 MB are refused', async () => {
    const { io, answers } = rig();
    answers[BASE + 'big'] = { status: 200, headers: {}, text: 'x'.repeat(api.LIMITS.response + 1) };
    assert(/larger than 2 MB/.test((await io.get('a', BASE + 'big')).error), 'a big answer passed');
  });
  for (const f of failures) console.log('FAIL public API: ' + f);
  return { passed, failed };
}

module.exports = { run };
if (require.main === module) run().then(r => { console.log(`public API tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
