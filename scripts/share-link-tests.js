'use strict';
/* Tests for share links: src/share-link.js (the manifest's "share" and its
   handler, the data, the <data> encoding, the asciiwraps:// address and
   routes), src/share-inbox.js (the inbox file: cap, atomic write, take), the
   manifest check that refuses a bad "share" at install
   (src/scriptmod-format.js) and the share handler's rules
   (src/share-handler-rules.js: the page, the request filter, posts, the
   run's timeout). Plain node, no Electron: the scheme registration, the
   questions, the handler's window and the broker's checks
   (share-receive.js, share-handler.js, mod-broker.js) are not covered here.
   uri.json itself: scripts/mod-index-tests.js. Run by scripts/check.js. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const share = require('../src/share-link.js');
const shareInbox = require('../src/share-inbox.js');
const format = require('../src/scriptmod-format.js');
const runtime = require('../src/scriptmod-runtime.js');
const rules = require('../src/share-handler-rules.js');

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; }
  catch (err) { failed++; failures.push(`${name}: ${err && err.stack || err}`); }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg || 'assertion failed'); };
function refused(fn, pattern) {
  try { fn(); } catch (err) {
    if (pattern) assert(pattern.test(err.message), `message "${err.message}" does not match ${pattern}`);
    return err;
  }
  throw new Error('was not refused');
}

const WAYPOINT = {
  noun: 'waypoint',
  button: 'Add waypoint',
  fields: [
    { key: 'name', label: 'Name', type: 'text', max: 40 },
    { key: 'x', label: 'X', type: 'int', min: -100000, max: 100000 },
    { key: 'note', label: 'Note', type: 'text', max: 120, optional: true },
  ],
};
const b64 = text => Buffer.from(text, 'utf8').toString('base64url');

async function run() {
  // ---------------------------------------------------------------- the declaration
  await test('share: the example declaration is accepted and cleaned', () => {
    const s = share.validateShare(WAYPOINT);
    assert(s.noun === 'waypoint' && s.button === 'Add waypoint' && s.fields.length === 3, JSON.stringify(s));
    assert(s.fields[0].optional === false && s.fields[2].optional === true && s.fields[1].min === -100000, JSON.stringify(s.fields));
    const t = share.validateShare({ noun: ' pin ', button: 'Add', fields: [{ key: 'a', label: 'A', type: 'text' }, { key: 'b', label: 'B', type: 'bool' }, { key: 'c', label: 'C', type: 'number' }] });
    assert(t.noun === 'pin' && t.fields[0].max === 200 && !('min' in t.fields[2]) && !('max' in t.fields[2]) && !('max' in t.fields[1]), JSON.stringify(t));
    // The clean copy checks again to itself.
    assert(JSON.stringify(share.validateShare(s)) === JSON.stringify(s), 'not stable');
  });
  await test('share: bad declarations are refused', () => {
    const f = (patch, i = 0) => ({ ...WAYPOINT, fields: WAYPOINT.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    const bad = [
      [null, /object/], [[], /object/], [{ ...WAYPOINT, extra: 1 }, /does not know/],
      [{ ...WAYPOINT, noun: '' }, /noun/], [{ ...WAYPOINT, noun: 'x'.repeat(25) }, /noun/], [{ ...WAYPOINT, button: 'x'.repeat(25) }, /button/],
      [{ ...WAYPOINT, button: 'Add\nwaypoint' }, /control/], [{ ...WAYPOINT, noun: 5 }, /noun/],
      [{ ...WAYPOINT, fields: [] }, /fields/], [{ ...WAYPOINT, fields: 'x' }, /fields/],
      [{ ...WAYPOINT, fields: Array.from({ length: 13 }, (_, i) => ({ key: 'k' + i, label: 'K', type: 'bool' })) }, /fields/],
      [f({ key: 'Name' }), /key/], [f({ key: '1a' }), /key/], [f({ key: 'a'.repeat(25) }), /key/], [f({ key: 'a_b' }), /key/],
      [f({ key: 'x' }), /twice/], [f({ type: 'string' }), /type/], [f({ label: '' }), /label/], [f({ label: 'x'.repeat(33) }), /label/],
      [f({ max: 201 }), /max/], [f({ max: 0 }), /max/], [f({ max: 1.5 }), /max/], [f({ min: 1 }), /no "min"/],
      [f({ optional: 'yes' }), /optional/], [f({ colour: 'red' }), /does not know/],
      [f({ min: 1.5 }, 1), /whole number/], [f({ min: 10, max: 5 }, 1), /more than/], [f({ max: '5' }, 1), /whole number/],
      [{ ...WAYPOINT, fields: [{ key: 'b', label: 'B', type: 'bool', max: 1 }] }, /bool/],
      [{ ...WAYPOINT, fields: [{ key: 'n', label: 'N', type: 'number', min: Infinity }] }, /number/],
      [{ ...WAYPOINT, fields: [{ key: 'n', label: 'N\u202e', type: 'number' }] }, /control/],
    ];
    for (const [value, pattern] of bad) refused(() => share.validateShare(value), pattern);
  });

  // ---------------------------------------------------------------- the data
  const S = share.validateShare(WAYPOINT);
  await test('share: an optional map names the fields that place the item', () => {
    const F = [{ key: 'name', label: 'Name', type: 'text', max: 40 }, { key: 'q', label: 'Q', type: 'int' }, { key: 'r', label: 'R', type: 'int' },
      { key: 'x', label: 'X', type: 'number' }, { key: 'y', label: 'Y', type: 'int' }, { key: 'n', label: 'N', type: 'int', optional: true }];
    const m = share.validateShare({ noun: 'pin', button: 'Add', fields: F, map: { q: 'q', r: 'r', x: 'x', y: 'y' } });
    assert(JSON.stringify(m.map) === '{"q":"q","r":"r","x":"x","y":"y"}', JSON.stringify(m.map));
    assert(JSON.stringify(share.validateShare(m)) === JSON.stringify(m), 'not stable');
    const bad = [
      [{ q: 'q', r: 'r', x: 'x' }, /must name/], [{ q: 'q', r: 'r', x: 'x', y: 'y', z: 'x' }, /must name/], [{ q: 'q', r: 'r', x: 'x', y: 'y', realm: 'q' }, /a text/], ['q', /object/],
      [{ q: 'nope', r: 'r', x: 'x', y: 'y' }, /key of one/], [{ q: 'x', r: 'r', x: 'x', y: 'y' }, /an int/],
      [{ q: 'q', r: 'r', x: 'name', y: 'y' }, /a number/], [{ q: 'q', r: 'r', x: 'n', y: 'y' }, /optional/],
    ];
    for (const [map, pattern] of bad) refused(() => share.validateShare({ noun: 'pin', button: 'Add', fields: F, map }), pattern);
  });

  await test('share: a map realm must be one of the game\'s realms', () => {
    const F = [{ key: 'q', label: 'Q', type: 'int' }, { key: 'r', label: 'R', type: 'int' }, { key: 'x', label: 'X', type: 'int' },
      { key: 'y', label: 'Y', type: 'int' }, { key: 'realm', label: 'Realm', type: 'text', max: 2 }];
    const S = share.validateShare({ noun: 'pin', button: 'Add', fields: F, map: { q: 'q', r: 'r', x: 'x', y: 'y', realm: 'realm' } });
    assert(S.map.realm === 'realm', JSON.stringify(S.map));
    for (const realm of ['eu', 'na', 'ap']) assert(share.validateData(S, { q: 1, r: 2, x: 3, y: 4, realm }).realm === realm, realm);
    for (const realm of ['EU', 'us', 'e']) refused(() => share.validateData(S, { q: 1, r: 2, x: 3, y: 4, realm }), /Realm must be/);
  });

  await test('share: a spot must be inside its region\'s hexagon', () => {
    const F = ['q', 'r'].map(k => ({ key: k, label: k, type: 'int' })).concat(['x', 'y'].map(k => ({ key: k, label: k, type: 'number' })));
    const S = share.validateShare({ noun: 'pin', button: 'Add', fields: F, map: { q: 'q', r: 'r', x: 'x', y: 'y' } });
    for (const [x, y] of [[0, 0], [736, 0], [-736, 424], [0, 849], [0, -849], [737, 0]]) assert(share.validateData(S, { q: 1, r: 2, x, y }), x + ',' + y);
    for (const [x, y] of [[738, 0], [-1024, 0], [0, 852], [0, -1024], [700, 700], [-736, 430], [1e9, 0]]) refused(() => share.validateData(S, { q: 1, r: 2, x, y }), /outside its region/);
  });
  await test('share: a text field with options takes only those', () => {
    const F = o => ({ noun: 'pin', button: 'Add', fields: [{ key: 'c', label: 'Colour', type: 'text', max: 8, optional: true, options: o }] });
    const S = share.validateShare(F(['red', 'blue']));
    assert(JSON.stringify(share.validateShare(S)) === JSON.stringify(S), 'not stable');
    assert(share.validateData(S, { c: 'red' }).c === 'red' && !('c' in share.validateData(S, {})), 'valid');
    for (const c of ['Red', 'green', 'red ', 'constructor']) refused(() => share.validateData(S, { c }), /longer|not one this mod has/);
    for (const o of [[], 'red', ['red', 'red'], [''], [1], ['far too long'], Array.from({ length: 33 }, (_, i) => 'c' + i)]) refused(() => share.validateShare(F(o)), /options/);
    refused(() => share.validateShare({ noun: 'pin', button: 'Add', fields: [{ key: 'n', label: 'N', type: 'int', options: ['1'] }] }), /only a text field/);
  });

  await test('data: fits the declaration; optional fields may be left out; keys come back in order', () => {
    const d = share.validateData(S, { x: -5, name: 'Old mill' });
    assert(JSON.stringify(d) === '{"name":"Old mill","x":-5}', JSON.stringify(d));
    assert(share.validateData(S, { name: 'a', x: 0, note: 'by the river' }).note === 'by the river', 'note');
    const all = share.validateShare({ noun: 'n', button: 'b', fields: [{ key: 'on', label: 'On', type: 'bool' }, { key: 'v', label: 'V', type: 'number', min: 0, max: 1 }] });
    assert(share.validateData(all, { on: false, v: 0.5 }).on === false, 'bool');
  });
  await test('data: unknown keys, missing ones, wrong types and limits are refused', () => {
    const bad = [
      [null, /object/], [[1], /object/], ['x', /object/],
      [{ name: 'a', x: 1, y: 2 }, /not something/], [{ x: 1 }, /Name is missing/], [{ name: 'a' }, /X is missing/],
      [{ name: '', x: 1 }, /text/], [{ name: 5, x: 1 }, /text/], [{ name: 'x'.repeat(41), x: 1 }, /longer than 40/],
      [{ name: 'a\nb', x: 1 }, /can't be shown/], [{ name: 'a\u0000', x: 1 }, /can't be shown/], [{ name: 'evil\u202etxt', x: 1 }, /can't be shown/], [{ name: 'a\u2028', x: 1 }, /can't be shown/],
      [{ name: 'a\u200bb', x: 1 }, /can't be shown/], [{ name: '\u3164', x: 1 }, /empty|can't be shown/], [{ name: 'a' + '\u0301'.repeat(4), x: 1 }, /can't be shown/], [{ name: '\ud800', x: 1 }, /empty|can't be shown/], [{ name: '\u0301', x: 1 }, /empty/],
      [{ name: 'a', x: 1.5 }, /whole number/], [{ name: 'a', x: '1' }, /whole number/], [{ name: 'a', x: 100001 }, /more than/], [{ name: 'a', x: -100001 }, /less than/],
      [{ name: 'a', x: 1, note: null }, /text/], [{ name: 'a', x: 2 ** 60 }, /whole number/],
    ];
    for (const [value, pattern] of bad) refused(() => share.validateData(S, value), pattern);
    const bools = share.validateShare({ noun: 'n', button: 'b', fields: [{ key: 'on', label: 'On', type: 'bool' }, { key: 'v', label: 'V', type: 'number' }] });
    refused(() => share.validateData(bools, { on: 1, v: 1 }), /true or false/);
    refused(() => share.validateData(bools, { on: true, v: NaN }), /a number/);
    refused(() => share.validateData(S, JSON.parse('{"name":"a","x":1,"__proto__":{"y":1}}')), /not something/);
  });

  // ---------------------------------------------------------------- encoding
  await test('encoding: base64url JSON { v: 1, from?, d } round trips; from is optional', () => {
    const data = share.encodeData({ from: 'Ash_Wood-7', d: { name: 'Old mill', x: 3 } });
    assert(/^[A-Za-z0-9_-]+$/.test(data) && !data.includes('='), data);
    assert(Buffer.from(data, 'base64url').toString('utf8') === '{"v":1,"from":"Ash_Wood-7","d":{"name":"Old mill","x":3}}', 'json');
    const back = share.decodeData(data);
    assert(back.from === 'Ash_Wood-7' && back.d.x === 3, JSON.stringify(back));
    const anon = share.decodeData(share.encodeData({ d: { name: 'ü', x: 1 } }));
    assert(anon.from === null && anon.d.name === 'ü', JSON.stringify(anon));
    assert(share.decodeData(b64('{"v":1,"from":"Some One","d":{}}')).from === 'Some One', 'space');
  });
  await test('encoding: damaged, too long, newer or odd data is refused', () => {
    const bad = [
      '', 'abc=', 'a+b', 'a/b', 'a b', 'x'.repeat(1501),
      b64('{"v":2,"d":{}}'), b64('{"v":1,"d":{},"x":1}'), b64('{"v":1}'), b64('{"v":1,"d":[]}'), b64('[1]'), b64('"x"'), b64('nope'),
      b64('{"v":1,"from":"","d":{}}'), b64('{"v":1,"from":"   ","d":{}}'), b64('{"v":1,"from":"a<b","d":{}}'), b64('{"v":1,"from":"' + 'a'.repeat(33) + '","d":{}}'),
      b64('{"v":1,"from":5,"d":{}}'), Buffer.from([0x7b, 0xff, 0x7d]).toString('base64url'),
    ];
    for (const d of bad) refused(() => share.decodeData(d));
    // A non-canonical spelling (stray bits in the last character) is refused too.
    const good = b64('{"v":1,"d":{}}');            // 20 bytes: its last character carries 2 spare bits
    const last = good.slice(-1);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const twin = good.slice(0, -1) + alphabet[alphabet.indexOf(last) + 1];
    assert(Buffer.from(twin, 'base64url').equals(Buffer.from(good, 'base64url')), 'the twin does not decode the same (test setup)');
    refused(() => share.decodeData(twin), /damaged/);
    refused(() => share.encodeData({ from: 'a<b', d: {} }), /from/);
    // The game's names: accented Latin letters fit, look-alikes from other scripts and loose marks do not.
    assert(share.isFrom('Zoë Ðahl') && !share.isFrom('Аsh') && !share.isFrom('Zoe\u0308') && !share.isFrom('A\u200bsh') && !share.isFrom('a'.repeat(33)), 'names');
    refused(() => share.encodeData({ d: { t: 'x'.repeat(1200) } }), /too long/);
  });

  // ---------------------------------------------------------------- addresses
  await test('addresses: only asciiwraps://uri/<route>/<data> is read, strictly', () => {
    const data = share.encodeData({ d: { name: 'a', x: 1 } });
    const ok = share.parseAppUrl('asciiwraps://uri/way-points/' + data);
    assert(ok && ok.route === 'way-points' && ok.data === data && !('modId' in ok), JSON.stringify(ok));
    assert(share.parseAppUrl('asciiwraps://uri/' + 'a'.repeat(32) + '/' + data), 'a 32-character route');
    assert(share.parseAppUrl('asciiwraps://uri/7/' + data).route === '7', 'a one-character route');
    assert(share.parseAppUrl('ASCIIWRAPS://URI/way-points/' + data), 'scheme and host in upper case');
    assert(share.parseAppUrl('asciiwraps://uri/way-points/' + data + '/'), 'one trailing slash');
    const bad = [
      'asciiwraps://other/way-points/' + data, 'asciiwraps://uri/way-points', 'asciiwraps://uri/way-points/', 'asciiwraps://uri/way-points/' + data + '/x',
      'asciiwraps://uri/way-points/' + data + '//', 'asciiwraps://uri/way-points/' + data + '?a=1', 'asciiwraps://uri/way-points/' + data + '#x',
      'asciiwraps://uri/Way-points/' + data, 'asciiwraps://uri/way_points/' + data, 'asciiwraps://uri/-way/' + data, 'asciiwraps://uri/' + 'a'.repeat(33) + '/' + data,
      'asciiwraps://uri//' + data, 'asciiwraps:uri/way-points/' + data, 'asciiwraps:///uri/way-points/' + data, 'asciiwraps://user@uri/way-points/' + data,
      'asciiwraps://uri:80/way-points/' + data, 'asciiwraps://uri/way-points/' + data + ' --inspect', '--asciiwraps://uri/way-points/' + data,
      'asciiwraps://uri/way-points/a=b', 'asciiwraps://uri/way-points/%41', 'asciiwraps://uri/way-points/' + 'A'.repeat(1501),
      'https://asciiwraps.com/uri/way-points/#' + data, '', null, 5, ['asciiwraps://uri/way-points/' + data],
    ];
    for (const u of bad) assert(share.parseAppUrl(u) === null, 'read ' + String(u).slice(0, 80));
    assert(share.looksLikeAppUrl('AsciiWraps://x') && share.looksLikeAppUrl('asciiwraps:x'), 'looksLike');
    for (const a of ['--user-data-dir=x', 'C:\\app', '.', '--asciiwraps-x', 'asciiwrapsx://', null]) assert(!share.looksLikeAppUrl(a), 'looksLike ' + a);
  });
  await test('waypoint-notebook: its link carries the place, fits with the longest name, and is shown readably', () => {
    const m = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'builtin-mods', 'waypoint-notebook', 'manifest.json'), 'utf8'));
    const S2 = share.validateShare(m.share);
    const d = { name: 'Old mill', q: 20, r: -11, x: -264, y: -183, realm: 'eu', color: 'red', icon: 'star' };
    const link = share.makeLink('waypoints', S2, d);
    assert(link.web === 'https://asciiwraps.com/uri/waypoints/eu/20_-11/#' + link.data, link.web);
    assert(link.app === 'asciiwraps://uri/waypoints/' + link.data, link.app);
    assert(share.describe(S2, d).map(r => r.label + '=' + r.value).join('|')
      === "Name=Old mill|Colour=red|Icon=star|Region=20, -11|Spot=x -264, y -183 (metres from the region's centre)|Realm=Europe", JSON.stringify(share.describe(S2, d)));
    refused(() => share.makeLink('waypoints', S2, { ...d, realm: 'xx' }), /Realm must be/);
    refused(() => share.makeLink('waypoints', S2, { ...d, x: 5000 }), /more than/);
    assert(share.makeLink('waypoints', S2, { ...d, name: '\u6f22'.repeat(60), q: -200, r: -200, x: -700, y: -400 }).data.length < 600, 'too long');
  });
  await test('links: a mod\'s own link goes under its route, is checked against its declaration, read back the same', () => {
    const link = share.makeLink('pins', S, { name: 'Old mill', x: 12 });
    assert(link.web === 'https://asciiwraps.com/uri/pins/#' + link.data, link.web);
    assert(link.app === 'asciiwraps://uri/pins/' + link.data, link.app);
    const parsed = share.parseAppUrl(link.app);
    const id = share.resolveRoute({ pins: 'way-points' }, parsed.route);
    const read = share.readLink(id, parsed.data, S);
    assert(read.modId === 'way-points' && read.from === null && read.d.name === 'Old mill' && read.d.x === 12, JSON.stringify(read));
    refused(() => share.makeLink('pins', S, { name: 'a', x: 1, y: 2 }), /not something/);
    for (const route of ['way_points', '', null, 'a'.repeat(33), 'Pins', '-pins']) refused(() => share.makeLink(route, S, { name: 'a', x: 1 }), /no link name/);
    const big = share.validateShare({ noun: 'n', button: 'b', fields: Array.from({ length: 12 }, (_, i) => ({ key: 'k' + i, label: 'K', type: 'text', max: 200 })) });
    refused(() => share.makeLink('m', big, Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['k' + i, 'x'.repeat(200)]))), /too long/);
    // A received link that does not fit the installed declaration.
    refused(() => share.readLink('way-points', share.encodeData({ d: { name: 'a' } }), S), /X is missing/);
    assert(share.showValue({ type: 'bool' }, true) === 'Yes' && share.showValue({ type: 'int' }, -3) === '-3', 'showValue');
  });

  await test('routes: a route resolves to its mod id, and a mod id to its route; nothing else does', () => {
    const routes = { pins: 'way-points', 'old-maps': 'map-notes' };
    assert(share.resolveRoute(routes, 'pins') === 'way-points' && share.resolveRoute(routes, 'old-maps') === 'map-notes', 'resolve');
    for (const r of ['nope', 'way-points', 'Pins', 'toString', '__proto__', 'constructor', '', null, 5]) assert(share.resolveRoute(routes, r) === null, 'resolved ' + r);
    assert(share.resolveRoute(null, 'pins') === null && share.resolveRoute({ pins: 'Bad Id' }, 'pins') === null, 'null routes / bad id');
    assert(share.routeOf(routes, 'way-points') === 'pins' && share.routeOf(routes, 'map-notes') === 'old-maps', 'routeOf');
    assert(share.routeOf(routes, 'other') === null && share.routeOf(null, 'way-points') === null && share.routeOf(routes, 'pins') === null, 'routeOf others');
    for (const r of ['a', 'a-b', '0', 'a'.repeat(32)]) assert(share.isRoute(r), 'route ' + r);
    for (const r of ['', '-a', 'A', 'a_b', 'a.b', 'a'.repeat(33), 'ä']) assert(!share.isRoute(r), 'not a route ' + r);
  });

  // ---------------------------------------------------------------- the manifest
  const manifest = extra => ({ format: 2, id: 'way-points', name: 'Waypoints', version: '1.0.0', author: 'me', type: 'Utility', main: 'mod.js', share: WAYPOINT, ...extra });
  await test('manifest: "share" is checked at install (both formats); bad ones are refused', () => {
    assert(format.validateManifest(manifest()).share.fields.length === 3, 'format 2');
    const { type, ...v1 } = manifest();
    assert(type && format.validateManifest({ ...v1, format: 1 }).share.noun === 'waypoint', 'format 1');
    assert(format.validateManifest(manifest({ share: undefined })).share === null, 'no share');
    refused(() => format.validateManifest(manifest({ share: { ...WAYPOINT, fields: [] } })), /^manifest\.json: "share\.fields"/);
    refused(() => format.validateManifest(manifest({ share: { ...WAYPOINT, colour: 1 } })), /does not know/);
    refused(() => format.validateManifest(manifest({ id: 'way_points' })), /share links cannot carry "_"/);
    refused(() => format.validateManifest(manifest({ main: undefined, page: 'page.js' })), /"share" needs a "main"/);
  });
  await test('manifest: "share.handler" names a .js file of its own, which the mod must hold', () => {
    const m = format.validateManifest(manifest({ share: { ...WAYPOINT, handler: 'on-share.js' } }));
    assert(m.share.handler === 'on-share.js' && format.fileNames(m).join() === 'mod.js,on-share.js', format.fileNames(m).join());
    for (const handler of ['../x.js', 'x.mjs', 'x', 'sub/x.js', '.js', 'con.js', 'x y.js', 5, '']) {
      refused(() => format.validateManifest(manifest({ share: { ...WAYPOINT, handler } })), /share\.handler/);
    }
    refused(() => format.validateManifest(manifest({ share: { ...WAYPOINT, handler: 'mod.js' } })), /file of its own/);
    refused(() => format.validateManifest(manifest({ share: { ...WAYPOINT, handler: 'Mod.js' } })), /file of its own/);
    refused(() => format.validateManifest(manifest({ worker: 'w.js', share: { ...WAYPOINT, handler: 'w.js' } })), /file of its own/);
  });
  await test('manifest: the handler is read and signed with the mod; a mod folder without it is refused', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pem = publicKey.export({ type: 'spki', format: 'pem' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-share-handler-'));
    try {
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest({ share: { ...WAYPOINT, handler: 'on-share.js' } })));
      fs.writeFileSync(path.join(dir, 'mod.js'), 'asciiwraps.share.onMessage(() => {});');
      fs.writeFileSync(path.join(dir, 'on-share.js'), 'asciiwraps.share.onSignal(async s => { await asciiwraps.storage.set("last", s.data); });');
      const unsigned = format.readFolder(dir, [pem], { withoutSignature: true });
      assert(unsigned.scripts['on-share.js'] && /on-share\.js\t/.test(unsigned.message.toString('utf8')), 'the handler is not in the signed message');
      fs.writeFileSync(path.join(dir, 'signature.txt'), format.sign(unsigned.message, privateKey) + '\n');
      assert(format.readFolder(dir, [pem]).verified, 'not verified');
      fs.writeFileSync(path.join(dir, 'on-share.js'), 'asciiwraps.share.onSignal(() => {}); // changed');
      assert(!format.readFolder(dir, [pem]).verified, 'a changed handler still verifies');
      fs.rmSync(path.join(dir, 'on-share.js'));
      refused(() => format.readFolder(dir, [pem]));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('manifest: "share" is covered by the signature', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pem = publicKey.export({ type: 'spki', format: 'pem' });
    const scripts = { 'mod.js': Buffer.from('asciiwraps.share.onReceive(() => {});') };
    const raw = manifest();
    const sig = format.sign(format.signedMessage(raw, scripts), privateKey);
    const info = format.describe(raw, scripts, sig, [pem]);
    assert(info.verified && info.signer === 'official' && info.manifest.share.noun === 'waypoint', 'not verified');
    const changed = manifest({ share: { ...WAYPOINT, button: 'Take it' } });
    assert(!format.describe(changed, scripts, sig, [pem]).verified, 'a changed "share" still verifies');
  });
  await test('runtime: the prelude is told whether asciiwraps.share works', () => {
    const [on] = runtime.build({ id: 'way-points', name: 'W', signed: true, share: true, main: '' });
    const [off] = runtime.build({ id: 'way-points', name: 'W', signed: true, main: '' });
    assert(on.includes('"share":true') && off.includes('"share":false'), 'config');
    assert(/share: freeze\(|share,\n/.test(on), 'no share object');
    assert(on.includes('onMessage(fn)') && on.includes('onShareMessage'), 'no share.onMessage');
  });

  // ---------------------------------------------------------------- the share handler's rules
  await test('handler page: a data: page whose policy allows nothing; only data: requests pass', () => {
    assert(rules.PAGE_URL.startsWith('data:text/html'), rules.PAGE_URL);
    const page = decodeURIComponent(rules.PAGE_URL.slice(rules.PAGE_URL.indexOf(',') + 1));
    assert(page.includes(`content="${rules.CSP}"`) && /default-src 'none'/.test(rules.CSP) && !/script-src|unsafe/.test(rules.CSP), page);
    assert(!/<script/i.test(page), 'the page has a script of its own');
    assert(rules.allowRequest(rules.PAGE_URL) && rules.allowRequest('DATA:text/plain,x'), 'the page itself is refused');
    for (const u of ['https://example.com/', 'http://127.0.0.1/', 'file:///C:/Windows/win.ini', 'ws://x/', 'wss://x/', 'blob:null/1', 'chrome://gpu', 'devtools://x', 'asciiwraps://uri/a/b', '', null]) {
      assert(!rules.allowRequest(u), 'allowed ' + u);
    }
    assert(/RTCPeerConnection/.test(rules.BOOT) && /WebTransport/.test(rules.BOOT) && /fetch/.test(rules.BOOT), 'BOOT');
    new Function(rules.BOOT);      // it parses
    const wrapped = rules.wrapSource('let a = 1 // no newline', 'asciimod-x/on-share.js');
    new Function(wrapped);
    assert(wrapped.endsWith('//# sourceURL=asciimod-x/on-share.js\n') && wrapped.includes('\n;void 0;'), wrapped);
  });
  await test('handler posts: JSON text only, at most 64 KB and 32 per run', () => {
    assert(rules.checkPost('{"a":1}').ok && rules.checkPost('"x"').ok && rules.checkPost('null').ok, 'good ones');
    for (const bad of ['', '{a:1}', undefined, null, 5, {}, '{"a":']) assert(!rules.checkPost(bad).ok, 'accepted ' + String(bad));
    const big = JSON.stringify('x'.repeat(rules.LIMITS.post));
    assert(/larger/.test(rules.checkPost(big).error), 'too large');
    assert(rules.checkPost(JSON.stringify('x'.repeat(rules.LIMITS.post - 2))).ok, 'exactly the limit');
    assert(/larger/.test(rules.checkPost(JSON.stringify('é'.repeat(rules.LIMITS.post / 2))).error), 'bytes, not characters');
    assert(rules.checkPost('1', rules.LIMITS.posts - 1).ok && /at most/.test(rules.checkPost('1', rules.LIMITS.posts).error), 'count');
  });
  await test('handler runs: settle once; the timeout fails it; a failure leaves the item to the inbox', async () => {
    let fire = null;
    let cleared = 0;
    const fake = { setTimer: (fn, ms) => { fire = fn; assert(ms === 5000, 'timeout ' + ms); return 1; }, clearTimer: () => { cleared++; } };
    const a = rules.createJob(fake);
    assert(!a.settled && a.ok() && a.settled && !a.fail('late') && cleared === 1, 'ok then fail');
    assert((await a.promise).ok === true, 'ok');
    const b = rules.createJob(fake);
    fire();
    const rb = await b.promise;
    assert(rb.ok === false && rb.timedOut === true && /5 s/.test(rb.error) && !b.ok(), JSON.stringify(rb));
    const c = rules.createJob(fake);
    c.fail('Boom\nwith a line ' + 'x'.repeat(400));
    const rc = await c.promise;
    assert(rc.ok === false && !rc.timedOut && !rc.error.includes('\n') && rc.error.length <= rules.LIMITS.error, JSON.stringify(rc));
    const d = rules.createJob(fake);
    d.fail(undefined);
    assert((await d.promise).error === 'the handler failed', 'empty error');
    // A real timer, short.
    const e = rules.createJob({ timeoutMs: 20 });
    assert((await e.promise).timedOut, 'real timeout');
    assert(rules.afterRun({ ok: true }).inbox === false, 'ok -> no inbox');
    for (const r of [{ ok: false, error: 'x' }, { ok: false, timedOut: true }, null, undefined]) assert(rules.afterRun(r).inbox === true, 'failure -> inbox');
  });
  await test('handler page argument: the mod id and whether the game is open, read back as the preload reads it', () => {
    const arg = rules.handlerArg({ id: 'way-points', gameOpen: true });
    assert(arg.startsWith(rules.ARG) && !/[\s"]/.test(arg), arg);
    const back = JSON.parse(decodeURIComponent(arg.slice(rules.ARG.length)));
    assert(back.id === 'way-points' && back.gameOpen === true, JSON.stringify(back));
    assert(JSON.parse(decodeURIComponent(rules.handlerArg({ id: 'x', gameOpen: 'yes' }).slice(rules.ARG.length))).gameOpen === false, 'gameOpen not strict');
    const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'share-handler-preload.js'), 'utf8');
    assert(preload.includes(`const ARG = '${rules.ARG}';`), 'the preload reads another argument');
  });

  // ---------------------------------------------------------------- the inbox
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-share-test-'));
  try {
    await test('inbox: add, count, take (oldest first, then gone), kept on disk across a restart', () => {
      const file = path.join(scratch, 'a', 'share-inbox.json');
      const box = shareInbox.create({ file });
      assert(box.add('way-points', { from: 'Ash', d: { name: 'one', x: 1 } }).ok, 'add 1');
      assert(box.add('way-points', { from: null, d: { name: 'two', x: 2 } }).ok, 'add 2');
      assert(box.add('other', { d: { a: 1 } }).ok, 'add other');
      assert(box.count('way-points') === 2 && box.ids().sort().join() === 'other,way-points', 'count');
      const again = shareInbox.create({ file });
      assert(again.count('way-points') === 2, 'not kept on disk');
      const items = again.take('way-points');
      assert(items.length === 2 && items[0].from === 'Ash' && items[0].d.name === 'one' && items[1].from === null, JSON.stringify(items));
      assert(again.take('way-points').length === 0 && shareInbox.create({ file }).count('way-points') === 0, 'taken items came back');
      assert(shareInbox.create({ file }).count('other') === 1, 'another mod\'s items went too');
      assert(!fs.readdirSync(path.dirname(file)).some(n => n.endsWith('.tmp')), 'a temporary file was left');
      again.removeMod('other');
      assert(shareInbox.create({ file }).ids().length === 0, 'removeMod');
    });
    await test('inbox: at most cap per mod; one more is refused, nothing is dropped', () => {
      const file = path.join(scratch, 'b', 'share-inbox.json');
      const box = shareInbox.create({ file, cap: 3 });
      for (let i = 0; i < 3; i++) assert(box.add('m1', { d: { i } }).ok, 'add ' + i);
      const r = box.add('m1', { d: { i: 3 } });
      assert(!r.ok && r.full, JSON.stringify(r));
      assert(box.add('m2', { d: { i: 0 } }).ok, 'another mod is not full');
      assert(box.take('m1').map(x => x.d.i).join() === '0,1,2', 'the oldest were dropped');
      assert(shareInbox.CAP === 50, 'default cap');
    });
    await test('inbox: a damaged or odd file is read as far as it makes sense', () => {
      const file = path.join(scratch, 'c', 'share-inbox.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{ not json');
      const logs = [];
      assert(shareInbox.create({ file, log: t => logs.push(t) }).ids().length === 0 && logs.length === 1, 'damaged');
      fs.writeFileSync(file, JSON.stringify({ format: 1, mods: { 'Bad Id': [{ d: {} }], ok: [{ d: { a: 1 } }, { d: [] }, null, { from: '<x>', d: {} }, { from: 'Al', d: { b: 2 } }] } }));
      const box = shareInbox.create({ file });
      const items = box.take('ok');
      assert(box.ids().length === 0 && items.length === 2 && items[1].from === 'Al', JSON.stringify(items));
      assert(!box.add('Bad Id', { d: {} }).ok, 'a bad id was added');
    });
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }

  for (const f of failures) console.log('FAIL share links: ' + f);
  return { passed, failed };
}

module.exports = { run };
if (require.main === module) run().then(r => { console.log(`share link tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
