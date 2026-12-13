'use strict';
/* Tests for src/public-api.js: the one address on the game's servers a mod
   may reach (GET https://api.asciilands.io/v1/public/..., and the same on
   api-na. and api-ap.), the old asciilands.io/api/ address refused with the
   right one, the shared cache (15 to 60 s, by full URL, host included), the
   3-per-5-s limit per mod, the limit for all mods together and the back-off
   after a 429 (per host). No network: request is a stub and the clock is
   set by hand. Run by scripts/check.js. */
const api = require('../src/public-api.js');

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; }
  catch (err) { failed++; failures.push(`${name}: ${err && err.message || err}`); }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg || 'assertion failed'); };
const BASE = 'https://api.asciilands.io/v1/public/';
const NA = 'https://api-na.asciilands.io/v1/public/';
const AP = 'https://api-ap.asciilands.io/v1/public/';
const OLD = 'https://asciilands.io/api/v1/public/';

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
  await test('addresses: only https://api|api-na|api-ap.asciilands.io/v1/public/<something>', () => {
    const ok = [BASE + 'players', BASE + 'realms/1/map?x=1&y=2', BASE + 'a/b/c#frag', 'https://API.ASCIILANDS.IO/v1/public/x', NA + 'towns', AP + 'towns', 'https://Api-Na.asciilands.io/v1/public/x'];
    for (const u of ok) assert(api.checkPublicApi(u).ok, 'refused ' + u);
    assert(api.checkPublicApi(BASE + 'x#frag').key === BASE + 'x', 'the fragment is kept in the key');
    assert(api.checkPublicApi(NA + 'x').key === NA + 'x', 'the host is not kept in the key');
    const bad = [
      BASE, 'https://api.asciilands.io/v1/publicx', 'https://api.asciilands.io/v1/private/me', 'https://api.asciilands.io/v1/public',
      'http://api.asciilands.io/v1/public/x', 'https://www.asciilands.io/v1/public/x', 'https://asciilands.io/v1/public/x', 'https://asciilands.com/v1/public/x',
      'https://api-eu.asciilands.io/v1/public/x', 'https://api-na2.asciilands.io/v1/public/x', 'https://wiki.asciilands.io/v1/public/x', 'https://x.api.asciilands.io/v1/public/x',
      'https://api.asciilands.io./v1/public/x', 'https://api.asciilands.com/v1/public/x', 'https://api.asciilands.io.evil.net/v1/public/x',
      'https://api.asciilands.io:8443/v1/public/x', 'https://api.asciilands.io:443x/v1/public/x', 'https://u:p@api.asciilands.io/v1/public/x', 'https://evil.io/v1/public/x',
      BASE + '../private/me', BASE + '%2e%2e/private/me', BASE + '..%2fprivate', BASE + 'a%2Fb', BASE + 'a\\..\\b', 'https://api.asciilands.io/v1/public/%2E%2E/x',
      'https://api.asciilands.io/v1/public/./../me', 'https://api.asciilands.io/V1/public/x', 'https://api.asciilands.io/api/v1/public/x', 'not a url', '', BASE + 'x'.repeat(3000),
      'wss://api.asciilands.io/v1/public/x',
    ];
    for (const u of bad) assert(!api.checkPublicApi(u).ok, 'allowed ' + u.slice(0, 80));
  });
  await test('the old address (asciilands.io/api/...) is refused, naming the right one, never rewritten', async () => {
    const r = api.checkPublicApi(OLD + 'towns?realm=eu');
    assert(!r.ok && r.reason.includes('https://api.asciilands.io/v1/public/towns?realm=eu') && /api-na/.test(r.reason) && /api-ap/.test(r.reason), r.reason);
    assert(!api.checkPublicApi('https://www.asciilands.io/api/v1/public/x').ok, 'www');
    assert(/api\.asciilands\.io\/v1\/public\/<endpoint>/.test(api.checkPublicApi('https://asciilands.io/api/v1/private/me').reason), 'other /api/ path');
    const { io, sent } = rig();
    const g = await io.get('m', OLD + 'towns');
    assert(g.error && /api\.asciilands\.io\/v1\/public\/towns/.test(g.error) && sent.length === 0, JSON.stringify(g));
  });
  await test('the broker picks this route for any URL on the three API hosts and the old /api/ address, so the rest are refused here', () => {
    for (const u of [BASE + 'x', NA + 'x', AP + 'x', 'https://api.asciilands.io/v1/private/me', 'https://api.asciilands.io/', 'http://api-na.asciilands.io/x', 'wss://api-ap.asciilands.io/ws', 'https://api.asciilands.io./x', OLD + 'x', 'https://asciilands.io/api/v1/private/me']) {
      assert(api.isPublicApiAddress(u), 'not routed ' + u);
    }
    for (const u of ['https://example.com/v1/public/x', 'https://asciilands.io/play', 'https://wiki.asciilands.io/api/towns', 'https://api-eu.asciilands.io/v1/public/x', 'https://x.api.asciilands.io/v1/public/x', 'not a url']) {
      assert(!api.isPublicApiAddress(u), 'wrongly routed ' + u);
    }
  });
  await test('GET only, no body', async () => {
    const { io, sent } = rig();
    assert((await io.get('m', BASE + 'x', { method: 'POST' })).error, 'POST allowed');
    assert((await io.get('m', BASE + 'x', { body: 'hi' })).error, 'a body allowed');
    assert((await io.get('m', BASE + 'x', { method: 'get' })).value, 'lower-case get refused');
    assert(sent.length === 1, 'sent ' + sent.length);
  });
  await test('cache: an answer without max-age or cache_seconds is kept 15 s', async () => {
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
  await test('cache: max-age is honoured within 15..60 s, else the body\'s cache_seconds', async () => {
    const { io, sent, answers, tick } = rig();
    const json = (cc, body) => ({ status: 200, headers: cc ? { 'cache-control': cc } : {}, text: JSON.stringify(body || {}) });
    answers[BASE + 'm60'] = json('public, max-age=60, s-maxage=60');
    answers[BASE + 'm600'] = json('max-age=600');
    answers[BASE + 'm1'] = json('max-age=1');
    answers[BASE + 'cs'] = json(null, { cache_seconds: 120 });
    answers[BASE + 'cs30'] = json(null, { cache_seconds: 30 });
    for (const k of ['m60', 'm600', 'm1', 'cs', 'cs30']) await io.get('m' + k, BASE + k);
    assert(sent.length === 5, 'sent ' + sent.length);
    tick(14999);
    for (const k of ['m60', 'm600', 'm1', 'cs', 'cs30']) assert((await io.get('x', BASE + k)).value.cached, k + ' not kept 15 s');
    tick(1);
    assert(!(await io.get('y', BASE + 'm1')).value.cached, 'max-age=1 kept past 15 s');
    tick(15000);
    assert((await io.get('x', BASE + 'cs30')).value.cached === false, 'cache_seconds 30 kept past 30 s');
    tick(29999);
    assert((await io.get('z', BASE + 'm60')).value.cached && (await io.get('z', BASE + 'm600')).value.cached && (await io.get('z', BASE + 'cs')).value.cached, 'not kept 60 s');
    tick(1);
    const again = await Promise.all(['m60', 'm600', 'cs'].map(k => io.get('w' + k, BASE + k)));
    assert(again.every(r => r.value && !r.value.cached), 'kept past 60 s: ' + JSON.stringify(again.map(r => r.value && r.value.cached)));
  });
  await test('hosts: the same path on two hosts is two cache entries, never mixed', async () => {
    const { io, sent } = rig();
    const eu = await io.get('a', BASE + 'towns');
    const na = await io.get('b', NA + 'towns');
    assert(!eu.value.cached && !na.value.cached && sent.length === 2, 'api-na was answered from the api entry');
    assert(JSON.parse(na.value.text).url === NA + 'towns' && na.value.url === NA + 'towns', na.value.text);
    assert((await io.get('c', NA + 'towns')).value.text === na.value.text && (await io.get('c', BASE + 'towns')).value.text === eu.value.text, 'entries mixed');
    assert(io.stats().entries === 2, 'entries ' + io.stats().entries);
  });
  await test('hosts: a limited request for api-na is refused, not answered with api\'s fresh entry for the same path', async () => {
    const { io, sent } = rig();
    assert((await io.get('a', BASE + 'towns')).value, 'eu');
    for (let i = 0; i < 2; i++) assert((await io.get('a', BASE + 'n' + i)).value, 'n' + i);
    const na = await io.get('a', NA + 'towns');
    assert(na.error && !na.value && /3 public API requests/.test(na.error), JSON.stringify(na));
    assert(sent.length === 3, 'sent ' + sent.length);
  });
  await test('global limit: all mods together at most 8 uncached in 10 s and 25 in 60 s, over all hosts', async () => {
    const { io, sent, tick } = rig();
    const hosts = [BASE, NA, AP];
    for (let i = 0; i < 8; i++) assert((await io.get('mod' + i, hosts[i % 3] + 'g' + i)).value, 'refused ' + i);
    const ninth = await io.get('mod9', AP + 'g9');
    assert(ninth.error && /all mods together may send at most 8 public API requests every 10 seconds/.test(ninth.error), JSON.stringify(ninth));
    assert((await io.get('mod9', BASE + 'g0')).value.cached, 'a cached answer was limited');
    tick(10000);
    let n = 8;
    for (let round = 0; round < 3 && n < 25; round++) {
      for (let i = 0; i < 8 && n < 25; i++, n++) assert((await io.get('r' + n, hosts[n % 3] + 'g' + n)).value, 'refused ' + n);
      tick(10000);
    }
    assert(n === 25 && sent.length === 25, 'sent ' + sent.length);
    const over = await io.get('late', BASE + 'g25');
    assert(over.error && /25 public API requests every 60 seconds/.test(over.error), JSON.stringify(over));
    tick(19999);
    assert((await io.get('late', BASE + 'g25')).error, 'allowed before the first ones are 60 s old');
    tick(1);
    assert((await io.get('late', BASE + 'g25')).value, 'still refused once the first ones are 60 s old');
  });
  await test('429: that host is backed off for all mods for 10 s (or Retry-After, at most 60 s); the others are not', async () => {
    const { io, sent, answers, tick } = rig();
    assert((await io.get('a', NA + 'towns')).value, 'first na');
    tick(14000);
    answers[NA + 'busy'] = { status: 429, statusText: 'Too Many Requests', headers: {}, text: 'slow down' };
    const r = await io.get('a', NA + 'busy');
    assert(r.error && /429/.test(r.error) && /api-na\.asciilands\.io/.test(r.error), JSON.stringify(r));
    const other = await io.get('b', NA + 'other');
    assert(other.error && /429/.test(other.error), 'another mod reached api-na: ' + JSON.stringify(other));
    assert((await io.get('b', NA + 'towns')).value.cached, 'a fresh cached answer for the same URL was not served');
    tick(2000);
    assert(/429/.test((await io.get('b', NA + 'towns')).error || ''), 'an expired entry was served or a request sent during the back-off');
    assert((await io.get('c', BASE + 'busy')).value && (await io.get('c', AP + 'busy')).value, 'api or api-ap backed off by api-na');
    const sentBefore = sent.length;
    assert((await io.get('d', NA + 'busy')).error && sent.length === sentBefore, 'the 429 was cached or sent again');
    tick(7999);
    assert((await io.get('d', NA + 'busy')).error, 'allowed before 10 s');
    tick(1);
    delete answers[NA + 'busy'];
    assert((await io.get('d', NA + 'busy')).value, 'still backed off after 10 s');
    answers[AP + 'slow'] = { status: 429, headers: { 'retry-after': '30' }, text: '' };
    assert((await io.get('e', AP + 'slow')).error, 'ap 429');
    tick(29000);
    assert(/429/.test((await io.get('f', AP + 'x')).error || ''), 'Retry-After not honoured');
    tick(1000);
    assert((await io.get('f', AP + 'x')).value, 'still backed off after Retry-After');
    answers[BASE + 'long'] = { status: 429, headers: { 'retry-after': '3600' }, text: '' };
    tick(10000);
    assert((await io.get('g', BASE + 'long')).error, 'eu 429');
    tick(60000);
    assert((await io.get('g', BASE + 'y')).value, 'Retry-After not capped at 60 s');
  });
  for (const f of failures) console.log('FAIL public API: ' + f);
  return { passed, failed };
}

module.exports = { run };
if (require.main === module) run().then(r => { console.log(`public API tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
