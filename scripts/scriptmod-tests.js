'use strict';
/* Tests for script mods: the .asciimod format and its signature
   (src/scriptmod-format.js), format 2 (type, patches.json, page, css and the
   trust rule), the mods folder's seeding of bundled mods and the move of the
   old scriptmods folder (src/mod-folder.js), the broker's address policy and
   the backstop's list (src/mod-policy.js), and the leak check's private-key
   rule. Plain node, no Electron. Run by scripts/check.js (npm run check).

   Every key here is made fresh for the run (crypto.generateKeyPairSync);
   the real signing key is never read. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const format = require('../src/scriptmod-format.js');
const policy = require('../src/mod-policy.js');
const modFolder = require('../src/mod-folder.js');
const { zipEntries } = require('./zip.js');

const results = { passed: 0, failed: 0 };
async function test(name, fn) {
  try { await fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }
async function refused(fn, pattern) {
  try { await fn(); } catch (err) {
    assert(err instanceof format.ModError, 'not a ModError: ' + (err && err.stack || err));
    if (pattern) assert(pattern.test(err.message), `message "${err.message}" does not match ${pattern}`);
    return err.message;
  }
  throw new Error('was not refused');
}

const keyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKey };
};

const MANIFEST = {
  format: 1, id: 'test-mod', name: 'Test Mod', version: '1.0.0', author: 'tester',
  description: 'A test.', main: 'mod.js', worker: 'worker.js', network: ['https://example.com', 'wss://ws.example.com'],
};
const SCRIPTS = { 'mod.js': Buffer.from('asciiwraps.state.get();\n'), 'worker.js': Buffer.from('self.onmessage = () => {};\n') };

let scratch;
let counter = 0;
function writeMod(entries) {
  const file = path.join(scratch, `mod-${++counter}.asciimod`);
  zipEntries(entries, file);
  return file;
}
function signedEntries(manifest, scripts, privateKey, extra = []) {
  const message = format.signedMessage(manifest, scripts);
  return [
    { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
    ...Object.entries(scripts).map(([name, data]) => ({ name, data })),
    ...(privateKey ? [{ name: 'signature.txt', data: format.sign(message, privateKey) + '\n' }] : []),
    ...extra,
  ];
}

async function run() {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-scriptmod-test-'));
  try { await tests(); }
  finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  return results;
}

async function tests() {
  const key = keyPair();
  const other = keyPair();
  const keys = [key.publicPem];

  // ---------------------------------------------------------------- signatures
  await test('a signed mod verifies', async () => {
    const info = await format.readPackage(writeMod(signedEntries(MANIFEST, SCRIPTS, key.privateKey)), keys);
    assert(info.signed && info.verified, 'not verified');
    assert(info.hash === format.messageHash(format.signedMessage(MANIFEST, SCRIPTS)), 'hash differs');
    assert(info.manifest.network.join() === 'https://example.com,wss://ws.example.com', 'network: ' + info.manifest.network);
  });

  await test('the message is "asciimod-v1", the manifest hash, then name<TAB>hash per script, sorted', () => {
    const text = format.signedMessage(MANIFEST, { 'worker.js': SCRIPTS['worker.js'], 'mod.js': SCRIPTS['mod.js'] }).toString();
    const lines = text.split('\n');
    assert(lines[0] === 'asciimod-v1', lines[0]);
    assert(lines[1] === format.sha256(format.canonicalJson(MANIFEST)), 'manifest hash');
    assert(lines[2] === 'mod.js\t' + format.sha256(SCRIPTS['mod.js']), lines[2]);
    assert(lines[3] === 'worker.js\t' + format.sha256(SCRIPTS['worker.js']), lines[3]);
    assert(lines[4] === '' && lines.length === 5, 'ends with one newline');
  });

  await test('canonical JSON: keys sorted at every level, no whitespace; key order does not change the hash', () => {
    assert(format.canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } }) === '{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
    const reordered = Object.fromEntries(Object.entries(MANIFEST).reverse());
    assert(format.messageHash(format.signedMessage(reordered, SCRIPTS)) === format.messageHash(format.signedMessage(MANIFEST, SCRIPTS)));
  });

  // Signed for MANIFEST/SCRIPTS, then something changed in the file.
  const tampered = async (manifest, scripts) => {
    const message = format.signedMessage(MANIFEST, SCRIPTS);
    const entries = [
      { name: 'manifest.json', data: JSON.stringify(manifest) },
      ...Object.entries(scripts).map(([name, data]) => ({ name, data })),
      { name: 'signature.txt', data: format.sign(message, key.privateKey) },
    ];
    return format.readPackage(writeMod(entries), keys);
  };
  await test('tampering with the network list breaks the signature', async () => {
    const info = await tampered({ ...MANIFEST, network: [...MANIFEST.network, 'https://evil.example.net'] }, SCRIPTS);
    assert(info.signed && !info.verified, 'still verified');
  });
  await test('tampering with a manifest field breaks the signature', async () => {
    const info = await tampered({ ...MANIFEST, name: 'Test Mod!' }, SCRIPTS);
    assert(info.signed && !info.verified, 'still verified');
  });
  await test('tampering with the main script breaks the signature', async () => {
    const info = await tampered(MANIFEST, { ...SCRIPTS, 'mod.js': Buffer.from('fetch("https://evil.example.net");\n') });
    assert(info.signed && !info.verified, 'still verified');
  });
  await test('tampering with the worker breaks the signature', async () => {
    const info = await tampered(MANIFEST, { ...SCRIPTS, 'worker.js': Buffer.from('// changed\n') });
    assert(info.signed && !info.verified, 'still verified');
  });
  await test('a signature by another key does not verify', async () => {
    const info = await format.readPackage(writeMod(signedEntries(MANIFEST, SCRIPTS, other.privateKey)), keys);
    assert(info.signed && !info.verified, 'verified with the wrong key');
  });
  await test('a malformed signature does not verify', async () => {
    const entries = signedEntries(MANIFEST, SCRIPTS, null, [{ name: 'signature.txt', data: 'not base64 at all' }]);
    const info = await format.readPackage(writeMod(entries), keys);
    assert(info.signed && !info.verified);
    assert(!format.verifySignature(info.message, 'A'.repeat(86) + '==', keys));
  });
  await test('a mod without signature.txt is unsigned', async () => {
    const info = await format.readPackage(writeMod(signedEntries(MANIFEST, SCRIPTS, null)), keys);
    assert(!info.signed && !info.verified && info.signature === null, JSON.stringify({ signed: info.signed, verified: info.verified }));
    assert(info.manifest.network.length === 2, 'the network list is still read (and shown as ignored)');
  });
  await test('an installed folder verifies the same way (readFolder)', async () => {
    const dir = path.join(scratch, 'installed');
    fs.mkdirSync(dir);
    for (const e of signedEntries(MANIFEST, SCRIPTS, key.privateKey)) fs.writeFileSync(path.join(dir, e.name), e.data);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
    const info = format.readFolder(dir, keys);
    assert(info.verified, 'not verified');
    fs.appendFileSync(path.join(dir, 'mod.js'), '// edited after install\n');
    assert(!format.readFolder(dir, keys).verified, 'still verified after an edit');
  });

  // ---------------------------------------------------------------- manifest and contents
  const unsigned = (manifest, scripts = SCRIPTS, extra = []) => format.readPackage(writeMod(signedEntries(manifest, scripts, null, extra)), keys);
  await test('a bad id is refused', async () => {
    for (const id of ['Test', 'a', '-x', 'x/y', 'x.y', 'con', '', 'a'.repeat(49), 5]) {
      await refused(() => unsigned({ ...MANIFEST, id }), /"id"/);
    }
  });
  await test('a script the manifest does not name is refused', async () => {
    await refused(() => unsigned(MANIFEST, SCRIPTS, [{ name: 'extra.js', data: '1' }]), /does not name/);
  });
  await test('an extra file that is not a script is refused', async () => {
    await refused(() => unsigned(MANIFEST, SCRIPTS, [{ name: 'readme.txt', data: 'hi' }]), /not allowed/);
    await refused(() => unsigned(MANIFEST, SCRIPTS, [{ name: 'page.html', data: '<p>' }]), /not allowed/);
  });
  await test('files in folders are refused', async () => {
    await refused(() => unsigned(MANIFEST, SCRIPTS, [{ name: 'lib/x.js', data: '1' }]), /folder/);
  });
  await test('a named script that is missing is refused', async () => {
    await refused(() => unsigned(MANIFEST, { 'mod.js': SCRIPTS['mod.js'] }), /worker\.js, which is not in it/);
  });
  await test('main and worker must be plain .js names at the top', async () => {
    await refused(() => unsigned({ ...MANIFEST, main: 'mod.mjs' }), /"main"/);
    await refused(() => unsigned({ ...MANIFEST, main: '../mod.js' }), /"main"/);
    await refused(() => unsigned({ ...MANIFEST, worker: 'mod.js' }), /different/);
  });
  await test('format, unknown fields and missing fields are refused', async () => {
    await refused(() => unsigned({ ...MANIFEST, format: 3 }), /format/);
    await refused(() => unsigned({ ...MANIFEST, format: '1' }), /format/);
    await refused(() => unsigned({ ...MANIFEST, permissions: ['all'] }), /does not know/);
    const { name, ...noName } = MANIFEST;
    await refused(() => unsigned(noName), /"name"/);
  });
  await test('network entries must be exact https:/wss: origins, never the game or a local address', async () => {
    for (const entry of ['http://example.com', 'ws://example.com', 'https://example.com/api', 'https://Example.com',
      'https://asciilands.io', 'https://api.asciilands.io', 'https://api-na.asciilands.io', 'https://api-ap.asciilands.io', 'wss://api.asciilands.io', 'https://wiki.asciilands.io', 'https://asciilands.com', 'https://localhost', 'https://127.0.0.1',
      'https://10.0.0.1', 'https://[::1]', 'ftp://example.com', 'https://user:pw@example.com', 42]) {
      await refused(() => unsigned({ ...MANIFEST, network: [entry] }), /network/);
    }
    const info = await unsigned({ ...MANIFEST, network: ['https://example.com/', 'https://example.com:8443'] });
    assert(info.manifest.network.join() === 'https://example.com,https://example.com:8443', info.manifest.network.join());
  });
  await test('a manifest that is not JSON is refused', async () => {
    const file = writeMod([{ name: 'manifest.json', data: '{ nope' }, { name: 'mod.js', data: '1' }]);
    await refused(() => format.readPackage(file, keys), /not valid/);
  });
  await test('a file that is not a zip is refused', async () => {
    const file = path.join(scratch, 'plain.asciimod');
    fs.writeFileSync(file, 'just text, not a zip at all');
    await refused(() => format.readPackage(file, keys), /zip/);
  });

  await formatTwo(key, other, keys);
  await seeding(key, other);

  // ---------------------------------------------------------------- URL policy
  const declared = ['https://example.com', 'wss://ws.example.com'];
  const ok = (url, kind = 'fetch', list = declared) => policy.checkRequest(url, kind, list).ok;
  await test('policy: the exact declared origin is allowed', () => {
    assert(ok('https://example.com/'), 'https://example.com/');
    assert(ok('https://example.com/a/b?c=d#e'), 'with path');
    assert(ok('https://EXAMPLE.com:443/x'), 'default port written out');
    assert(ok('wss://ws.example.com/socket', 'socket'), 'wss');
  });
  await test('policy: other origins are refused', () => {
    assert(!ok('https://example.org/'), 'example.org');
    assert(!ok('https://sub.example.com/'), 'subdomain');
    assert(!ok('https://example.com.evil.net/'), 'suffix');
    assert(!ok('https://example.com:8443/'), 'other port');
    assert(!ok('wss://example.com/', 'socket'), 'wss to an https-only origin');
  });
  await test('policy: http and ws are refused, and each kind takes only its scheme', () => {
    assert(!ok('http://example.com/', 'fetch', ['https://example.com', 'http://example.com']), 'http');
    assert(!ok('ws://ws.example.com/', 'socket'), 'ws');
    assert(!ok('wss://ws.example.com/', 'fetch'), 'wss through fetch');
    assert(!ok('https://example.com/', 'socket'), 'https through socket');
  });
  await test('policy: the game\'s own hosts are refused even when declared', () => {
    for (const url of ['https://asciilands.io/', 'https://sub.asciilands.io/', 'https://api.asciilands.io/x', 'https://asciilands.com/', 'https://www.asciilands.com/', 'https://asciilands.io./']) {
      assert(!ok(url, 'fetch', [new URL(url).origin, url]), url);
    }
  });
  await test('policy: the public API hosts are never reachable through a manifest entry (only through the public API route)', () => {
    for (const host of ['api.asciilands.io', 'api-na.asciilands.io', 'api-ap.asciilands.io']) {
      assert(!ok('https://' + host + '/v1/public/towns', 'fetch', ['https://' + host]), host);
      assert(!ok('wss://' + host + '/ws', 'socket', ['wss://' + host]), 'socket ' + host);
      assert(/needs no network entry/.test(policy.checkDeclaredOrigin('https://' + host).error), 'message ' + host);
    }
    assert(/own servers/.test(policy.checkDeclaredOrigin('https://wiki.asciilands.io').error), 'wiki');
    assert(/own servers/.test(policy.checkDeclaredOrigin('https://api-eu.asciilands.io').error), 'api-eu');
  });
  await test('policy: local and private addresses are refused even when declared', () => {
    for (const url of ['https://localhost/', 'https://foo.localhost/', 'https://127.0.0.1/', 'https://127.1.2.3/', 'https://10.1.2.3/',
      'https://192.168.1.1/', 'https://172.16.0.1/', 'https://169.254.169.254/', 'https://[::1]/', 'https://[fc00::1]/',
      'https://[fe80::1]/', 'https://[::ffff:127.0.0.1]/', 'https://0.0.0.0/', 'https://2130706433/', 'https://router/', 'https://nas.local/']) {
      let origin;
      try { origin = new URL(url).origin; } catch { origin = url; }
      assert(!ok(url, 'fetch', [origin]), url);
    }
  });
  await test('policy: URLs with credentials or that do not parse are refused', () => {
    assert(!ok('https://user:pw@example.com/'), 'credentials');
    assert(!ok('not a url'), 'garbage');
    assert(!ok(42), 'not text');
  });
  await test('policy: after DNS, private answers are refused', () => {
    assert(policy.checkResolved([{ address: '93.184.215.14' }, { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c' }]) === null, 'public');
    assert(policy.checkResolved([{ address: '93.184.215.14' }, { address: '10.0.0.5' }]), 'one private answer');
    assert(policy.checkResolved(['::1']), '::1');
    assert(policy.checkResolved(['fc00::']), 'fc00::');
    assert(policy.checkResolved([]), 'no answers');
    for (const ip of ['192.168.0.1', '169.254.0.1', '100.64.0.1', '127.0.0.1', '0.0.0.0', '224.0.0.1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::1']) {
      assert(policy.isPrivateAddress(ip), ip);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert(!policy.isPrivateAddress(ip), ip);
  });
  await test('policy: cookies and network-owned headers are dropped, Authorization is kept', () => {
    const { headers, dropped } = policy.cleanHeaders({ Cookie: 'a=b', Authorization: 'Bearer x', 'X-Thing': '1', Host: 'evil', 'Sec-Fetch-Mode': 'x', 'X-Bad': 'a\r\nb' });
    assert(headers.Authorization === 'Bearer x' && headers['X-Thing'] === '1', JSON.stringify(headers));
    assert(!('Cookie' in headers) && !('Host' in headers) && !('Sec-Fetch-Mode' in headers) && !('X-Bad' in headers), JSON.stringify(headers));
    assert(dropped.length === 4, dropped.join());
  });
  await test('backstop list: the game, its insights and Discord sign-in only', () => {
    const allows = (url, type = 'image', method = 'GET') => policy.backstopAllows(url, type, method);
    assert(allows('https://asciilands.io/play/x.png') && allows('wss://api-na.asciilands.io/ws', 'webSocket') && allows('https://api.asciilands.io/x', 'xhr', 'POST'));
    assert(allows('https://static.cloudflareinsights.com/beacon.min.js', 'script') && allows('https://cloudflareinsights.com/cdn-cgi/rum', 'ping', 'POST'));
    assert(allows('https://discord.com/oauth2/authorize?x', 'mainFrame', 'GET'), 'sign-in navigation');
    assert(!allows('https://discord.com/api/webhooks/1/x', 'subFrame', 'POST'), 'form post in a frame');
    assert(!allows('https://discord.com/api/webhooks/1/x', 'mainFrame', 'POST'), 'top-level form post');
    assert(!allows('https://discord.com/x.png'), 'image');
    assert(!allows('https://example.org/x.png') && !allows('http://asciilands.io/') && !allows('https://1234.discordsays.com/'), 'others');
    assert(allows('data:image/png;base64,AA') && allows('blob:https://asciilands.io/1') && allows('asciiwraps-theme://pack/a.ogg'), 'local schemes');
  });

  // ---------------------------------------------------------------- leak check
  await test('leak check: a shipped file holding a private key fails, whatever its type', () => {
    const leak = require('./leak-check.js');
    const app = path.join(scratch, 'app');
    fs.mkdirSync(path.join(app, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(app, 'resources', 'fine.txt'), 'nothing here');
    assert(!leak.report(leak.check(app)).failed, 'clean folder failed');
    fs.writeFileSync(path.join(app, 'resources', 'key.bin'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(key.privateKey.export({ type: 'pkcs8', format: 'pem' }))]));
    assert(leak.report(leak.check(app)).failed, 'a private key was not found');
  });
}

// ---------------------------------------------------------------- format 2
const PATCHES = [
  { id: 'one', file: 'game_web_app.js', edits: [{ find: 'var a = 1;', replace: 'var a = 2;' }] },
  { id: 'two', file: 'browserlands/ui-game.js', edits: [{ find: 'x()', replace: 'y()' }, { find: 'z', replace: '' }], append: '\n;window.__t = 1;' },
];
const V2 = {
  format: 2, id: 'opt-mod', name: 'Opt Mod', version: '1.0.0', author: 'tester', type: 'Game Optimization',
  description: 'A test.', details: 'Longer\ntext.', defaultEnabled: true, offKey: 'optMod',
  patches: 'patches.json', page: 'page.js', pageOff: 'window.__optOff = true;', css: 'style.css',
};
const V2_FILES = {
  'patches.json': Buffer.from(JSON.stringify(PATCHES, null, 2)),
  'page.js': Buffer.from('window.__opt = 1;\n'),
  'style.css': Buffer.from('#x { contain: strict; }\n'),
};

async function formatTwo(key, other, keys) {
  const pkg = (manifest, files, privateKey, extra = []) => format.readPackage(writeMod(signedEntries(manifest, files, privateKey, extra)), keys);

  await test('v2: a signed optimization mod verifies, with its type, details and patches read', async () => {
    const info = await pkg(V2, V2_FILES, key.privateKey);
    assert(info.verified, 'not verified');
    const m = info.manifest;
    assert(m.type === 'Game Optimization' && m.details === 'Longer\ntext.' && m.defaultEnabled === true && m.experimental === false, JSON.stringify(m));
    assert(m.offKey === 'optMod' && m.main === null && m.changesGameCode === true && m.pageOff === 'window.__optOff = true;', JSON.stringify(m));
    assert(info.patches.length === 2 && info.patches[1].append === '\n;window.__t = 1;' && info.patches[1].edits[1].replace === '', JSON.stringify(info.patches));
    assert(!format.gameCodeProblem(info), 'a verified mod may change the game code');
  });
  await test('v2: the message is "asciimod-v2", the manifest hash, then every named file, sorted', () => {
    const lines = format.signedMessage(V2, V2_FILES).toString().split('\n');
    assert(lines[0] === 'asciimod-v2', lines[0]);
    assert(lines[1] === format.sha256(format.canonicalJson(V2)), 'manifest hash');
    assert(lines[2] === 'page.js\t' + format.sha256(V2_FILES['page.js']), lines[2]);
    assert(lines[3] === 'patches.json\t' + format.sha256(V2_FILES['patches.json']), lines[3]);
    assert(lines[4] === 'style.css\t' + format.sha256(V2_FILES['style.css']), lines[4]);
    assert(lines[5] === '' && lines.length === 6, 'ends with one newline');
    assert(format.signedMessage(MANIFEST, SCRIPTS).toString().startsWith('asciimod-v1\n'), 'v1 keeps its prefix');
  });
  await test('v2: type is required and must be one of the four', async () => {
    const { type, ...noType } = V2;
    await refused(() => pkg(noType, V2_FILES, key.privateKey), /"type"/);
    await refused(() => pkg({ ...V2, type: 'Cheats' }, V2_FILES, key.privateKey), /"type"/);
    for (const t of format.TYPES) assert((await pkg({ ...V2, type: t }, V2_FILES, key.privateKey)).manifest.type === t, t);
  });
  await test('v1: no type reads as "Other"; the v2 fields are unknown in v1', async () => {
    const info = await format.readPackage(writeMod(signedEntries(MANIFEST, SCRIPTS, key.privateKey)), keys);
    assert(info.manifest.type === 'Other' && info.verified && !info.manifest.changesGameCode, JSON.stringify(info.manifest));
    for (const field of ['type', 'details', 'patches', 'offKey']) await refused(() => pkg({ ...MANIFEST, [field]: 'x' }, SCRIPTS, null), /does not know/);
  });
  const tamper = async name => {
    const message = format.signedMessage(V2, V2_FILES);
    const files = { ...V2_FILES, [name]: Buffer.concat([V2_FILES[name], Buffer.from(name === 'patches.json' ? ' ' : '\n/* changed */\n')]) };
    const entries = [
      { name: 'manifest.json', data: JSON.stringify(V2) },
      ...Object.entries(files).map(([n, data]) => ({ name: n, data })),
      { name: 'signature.txt', data: format.sign(message, key.privateKey) },
    ];
    return format.readPackage(writeMod(entries), keys);
  };
  for (const name of Object.keys(V2_FILES)) {
    await test(`v2: tampering with ${name} breaks the signature, and its game code may not run`, async () => {
      const info = await tamper(name);
      assert(info.signed && !info.verified, 'still verified');
      assert(/Only Verified mods may change the game's code/.test(format.gameCodeProblem(info) || ''), 'no game-code problem');
    });
  }
  await test('v2: an installed folder signs over every named file (readFolder)', async () => {
    const dir = path.join(scratch, 'installed-v2');
    fs.mkdirSync(dir);
    for (const e of signedEntries(V2, V2_FILES, key.privateKey)) fs.writeFileSync(path.join(dir, e.name), e.data);
    fs.writeFileSync(path.join(dir, 'patches.src.js'), 'module.exports = [];');   // not named: ignored
    assert(format.readFolder(dir, keys).verified, 'not verified');
    fs.appendFileSync(path.join(dir, 'page.js'), '// edited\n');
    assert(!format.readFolder(dir, keys).verified, 'still verified after editing page.js');
  });
  await test('v2 data folder: signed file by file in a folder, refused in a zip and without game code', async () => {
    const DATA = { ...V2, data: 'tiles' };
    const tiles = { 'a.bin': Buffer.from([1, 2, 3]), 'index.json': Buffer.from('{}') };
    const dir = path.join(scratch, 'installed-data');
    fs.mkdirSync(path.join(dir, 'tiles'), { recursive: true });
    for (const [name, data] of Object.entries(tiles)) fs.writeFileSync(path.join(dir, 'tiles', name), data);
    // The signed message names each data file as "tiles/<name>".
    const message = format.signedMessage(DATA, { ...V2_FILES, 'tiles/a.bin': tiles['a.bin'], 'tiles/index.json': tiles['index.json'] });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(DATA));
    for (const [name, data] of Object.entries(V2_FILES)) fs.writeFileSync(path.join(dir, name), data);
    fs.writeFileSync(path.join(dir, 'signature.txt'), format.sign(message, key.privateKey));
    const info = format.readFolder(dir, keys);
    assert(info.verified, 'not verified');
    assert(info.data && info.data['a.bin'].equals(tiles['a.bin']) && Object.keys(info.data).length === 2, 'data not read');
    fs.writeFileSync(path.join(dir, 'tiles', 'a.bin'), Buffer.from([9]));
    assert(!format.readFolder(dir, keys).verified, 'still verified after changing a data file');
    fs.writeFileSync(path.join(dir, 'tiles', 'a.bin'), tiles['a.bin']);
    fs.writeFileSync(path.join(dir, 'tiles', 'b.bin'), Buffer.from([4]));
    assert(!format.readFolder(dir, keys).verified, 'still verified with a data file added');
    fs.unlinkSync(path.join(dir, 'tiles', 'b.bin'));
    fs.mkdirSync(path.join(dir, 'tiles', 'sub'));
    await refused(() => format.readFolder(dir, keys), /only files/);
    await refused(() => pkg(DATA, V2_FILES, key.privateKey), /installed as a folder/);
    const { patches, page, pageOff, css, ...bare } = DATA;
    await refused(() => pkg(bare, {}, key.privateKey), /"data" needs/);
    await refused(() => pkg({ ...DATA, data: '../x' }, V2_FILES, key.privateKey), /"data"/);
  });
  await test('trust rule: an unsigned or untrusted mod with patches, page or css is refused', async () => {
    const msg = /Only Verified mods may change the game's code/;
    assert(msg.test(format.gameCodeProblem(await pkg(V2, V2_FILES, null))), 'unsigned');
    assert(msg.test(format.gameCodeProblem(await pkg(V2, V2_FILES, other.privateKey))), 'another key');
    for (const kind of ['patches', 'page', 'css']) {
      const only = { format: 2, id: 'one-part', name: 'One', version: '1', author: 'a', type: 'Other', [kind]: V2[kind] };
      const info = await pkg(only, { [V2[kind]]: V2_FILES[V2[kind]] }, null);
      assert(msg.test(format.gameCodeProblem(info) || ''), kind + ' alone');
    }
    const script = { format: 2, id: 'script-only', name: 'S', version: '1', author: 'a', type: 'Interface', main: 'mod.js' };
    assert(format.gameCodeProblem(await pkg(script, { 'mod.js': SCRIPTS['mod.js'] }, null)) === null, 'an unsigned script-only v2 mod is not a game-code mod');
  });
  await test('v2: file names, offKey, pageOff and the parts a mod needs', async () => {
    await refused(() => pkg({ ...V2, patches: 'patches.js' }, V2_FILES, null), /"patches"/);
    await refused(() => pkg({ ...V2, css: '../style.css' }, V2_FILES, null), /"css"/);
    await refused(() => pkg({ ...V2, page: 'page.JS' }, V2_FILES, null), /"page"/);
    for (const offKey of ['Opt', 'opt-mod', 'all', '', 5, 'a'.repeat(42), [], ['a', 'a'], ['a', 'B'], Array.from({ length: 9 }, (_, i) => 'k' + i)]) {
      await refused(() => pkg({ ...V2, offKey }, V2_FILES, null), /"offKey"/);
    }
    const two = (await pkg({ ...V2, offKey: ['menuClose', 'timers'] }, V2_FILES, key.privateKey)).manifest;
    assert(two.offKeys.join() === 'menuClose,timers' && two.offKey === 'menuClose', JSON.stringify(two.offKeys));
    assert((await pkg(V2, V2_FILES, key.privateKey)).manifest.offKeys.join() === 'optMod', 'one name: a list of one');
    const { page, ...noPage } = V2;
    await refused(() => pkg(noPage, { 'patches.json': V2_FILES['patches.json'], 'style.css': V2_FILES['style.css'] }, null), /"pageOff" needs a "page"/);
    await refused(() => pkg({ ...V2, pageOff: 'x'.repeat(format.LIMITS.pageOff + 1) }, V2_FILES, null), /"pageOff"/);
    await refused(() => pkg({ ...V2, defaultEnabled: 'yes' }, V2_FILES, null), /"defaultEnabled"/);
    await refused(() => pkg({ ...V2, details: 'x'.repeat(format.LIMITS.details + 1) }, V2_FILES, null), /"details"/);
    const bare = { format: 2, id: 'bare', name: 'B', version: '1', author: 'a', type: 'Other' };
    await refused(() => pkg(bare, {}, null), /at least one/);
    await refused(() => pkg({ ...bare, worker: 'w.js' , css: 'style.css' }, { 'w.js': Buffer.from('1'), 'style.css': V2_FILES['style.css'] }, null), /"worker" needs a "main"/);
    await refused(() => pkg({ ...bare, main: 'page.js', page: 'page.js' }, { 'page.js': V2_FILES['page.js'] }, null), /same file twice/);
    await refused(() => pkg(V2, V2_FILES, null, [{ name: 'extra.css', data: 'x' }]), /not allowed/);
  });
  await test('patches.json: checked strictly', async () => {
    const bad = [
      [{}, /must be a list/], [[], /no patches/],
      [[{ ...PATCHES[0], id: 'Bad_Id' }], /"id"/], [[{ ...PATCHES[0], id: '' }], /"id"/],
      [[PATCHES[0], { ...PATCHES[1], id: 'one' }], /twice/],
      [[{ ...PATCHES[0], file: '../game_web_app.js' }], /"file"/], [[{ ...PATCHES[0], file: 'browserlands/a/b.js' }], /"file"/],
      [[{ ...PATCHES[0], file: 'other.js' }], /"file"/], [[{ ...PATCHES[0], file: 'browserlands/x.json' }], /"file"/],
      [[{ ...PATCHES[0], file: 'browserlands/.js' }], /"file"/],
      [[{ ...PATCHES[0], edits: [] }], /"edits"/], [[{ ...PATCHES[0], edits: 'x' }], /"edits"/],
      [[{ ...PATCHES[0], edits: [{ find: '', replace: 'x' }] }], /"find"/],
      [[{ ...PATCHES[0], edits: [{ find: 'x' }] }], /"replace"/],
      [[{ ...PATCHES[0], edits: [{ find: 'x', replace: 'y', flags: 'g' }] }], /does not know/],
      [[{ ...PATCHES[0], match: '.*' }], /does not know/],
      [[{ ...PATCHES[0], append: 5 }], /"append"/],
      [[{ ...PATCHES[0], edits: [{ find: 'x'.repeat(format.LIMITS.find + 1), replace: '' }] }], /"find" is longer/],
      [Array.from({ length: format.LIMITS.patches + 1 }, (_, i) => ({ ...PATCHES[0], id: 'p' + i })), /more than/],
    ];
    for (const [value, pattern] of bad) await refused(() => format.validatePatches(value), pattern);
    assert(JSON.stringify(format.validatePatches(PATCHES)) === JSON.stringify(PATCHES), 'a good list changes');
    await refused(() => pkg(V2, { ...V2_FILES, 'patches.json': Buffer.from('[{ nope') }, key.privateKey), /not valid/);
    await refused(() => pkg(V2, { ...V2_FILES, 'patches.json': Buffer.from(JSON.stringify([{ ...PATCHES[0], file: 'x.js' }])) }, key.privateKey), /"file"/);
  });
}

// ---------------------------------------------------------------- the mods folder
async function seeding(key, other) {
  const keys = [key.publicPem];
  const root = path.join(scratch, 'seed');
  const bundledDir = path.join(root, 'bundled');
  const modsDir = path.join(root, 'mods');
  const writeBundled = (id, version, { defaultEnabled = true, page = 'window.__x = 1;\n', signWith = key.privateKey } = {}) => {
    const manifest = { format: 2, id, name: id, version, author: 'tester', type: 'Game Optimization', defaultEnabled, offKey: 'k' + id.replace(/[^a-z]/g, ''), page: 'page.js', patches: 'patches.json' };
    const files = { 'page.js': Buffer.from(page), 'patches.json': Buffer.from(JSON.stringify(PATCHES)) };
    const dir = path.join(bundledDir, id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const e of signedEntries(manifest, files, signWith)) fs.writeFileSync(path.join(dir, e.name), e.data);
    fs.writeFileSync(path.join(dir, 'patches.src.js'), '// source, not copied');
  };
  const state = { mods: {}, builtins: {} };
  const run = (legacyOff = () => false) => {
    const bundled = modFolder.listBundled(bundledDir, keys);
    const out = modFolder.seed({ bundled, modsDir, keys, state, legacyOff });
    return Object.fromEntries(out.map(a => [a.id, a.action]));
  };

  await test('seeding: missing bundled mods are copied in, on as defaultEnabled says (and old settings turn them off)', () => {
    writeBundled('alpha', '1.0.0');
    writeBundled('beta', '1.0.0', { defaultEnabled: false });
    writeBundled('gamma', '1.0.0');
    writeBundled('themes', '1.0.0');            // a reserved name: never a mod
    const actions = run(id => id === 'gamma');
    assert(actions.alpha === 'added' && actions.beta === 'added' && actions.gamma === 'added' && !actions.themes, JSON.stringify(actions));
    assert(state.mods.alpha.enabled === true && state.mods.beta.enabled === false && state.mods.gamma.enabled === false, JSON.stringify(state.mods));
    const info = format.readFolder(path.join(modsDir, 'alpha'), keys);
    assert(info.verified && state.mods.alpha.approvedHash === info.hash && state.mods.alpha.approvedSigned, 'approved as shipped');
    assert(!fs.existsSync(path.join(modsDir, 'alpha', 'patches.src.js')), 'the source was copied');
    assert(!fs.existsSync(path.join(modsDir, 'themes')), 'a reserved name was used');
  });
  await test('seeding: an unchanged copy stays; the player\'s on/off stays', () => {
    state.mods.alpha.enabled = false;
    const actions = run();
    assert(actions.alpha === 'current' && actions.beta === 'current', JSON.stringify(actions));
    assert(state.mods.alpha.enabled === false, 'switched back on');
  });
  await test('seeding: an older, unchanged copy is updated in place, keeping on/off', () => {
    writeBundled('alpha', '1.1.0', { page: 'window.__x = 2;\n' });
    const actions = run();
    assert(actions.alpha === 'updated', JSON.stringify(actions));
    const info = format.readFolder(path.join(modsDir, 'alpha'), keys);
    assert(info.manifest.version === '1.1.0' && info.verified, 'not updated');
    assert(state.mods.alpha.enabled === false && state.mods.alpha.approvedHash === info.hash, JSON.stringify(state.mods.alpha));
    assert(!fs.readdirSync(modsDir).some(n => n.startsWith('.')), 'temporary folders left: ' + fs.readdirSync(modsDir).join());
  });
  await test('seeding: a copy the player changed is left alone and noted', () => {
    fs.appendFileSync(path.join(modsDir, 'beta', 'page.js'), '// mine\n');
    writeBundled('beta', '1.1.0', { defaultEnabled: false, page: 'window.__y = 1;\n' });
    const actions = run();
    assert(actions.beta === 'modified' && state.builtins.beta.modified === true, JSON.stringify(actions));
    assert(fs.readFileSync(path.join(modsDir, 'beta', 'page.js'), 'utf8').includes('// mine'), 'overwritten');
    assert(run().beta === 'modified', 'not modified the second time');
  });
  await test('seeding: a bundled mod the player deleted is not put back', () => {
    fs.rmSync(path.join(modsDir, 'gamma'), { recursive: true });
    assert(run().gamma === 'deleted' && state.builtins.gamma.deleted, 'not recorded');
    assert(!fs.existsSync(path.join(modsDir, 'gamma')), 'put back');
    writeBundled('gamma', '2.0.0');
    assert(run().gamma === 'deleted' && !fs.existsSync(path.join(modsDir, 'gamma')), 'put back by an update');
  });
  await test('seeding: a signature-only change (signed later) updates an unchanged copy', () => {
    writeBundled('delta', '1.0.0', { signWith: null });
    assert(run().delta === 'added', 'not added');
    assert(!format.readFolder(path.join(modsDir, 'delta'), keys).verified, 'verified unsigned');
    writeBundled('delta', '1.0.0');
    assert(run().delta === 'updated', 'not updated');
    const info = format.readFolder(path.join(modsDir, 'delta'), keys);
    assert(info.verified && state.mods.delta.approvedSigned, 'not verified after the update');
  });
  await test('moving the old scriptmods folder: everything copied, then the old folder removed', () => {
    const oldDir = path.join(root, 'scriptmods');
    const newDir = path.join(root, 'mods-2');
    assert(modFolder.moveOldMods(oldDir, newDir) === null, 'no old folder: nothing to do');
    for (const id of ['one-mod', 'two-mod']) {
      fs.mkdirSync(path.join(oldDir, id, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(oldDir, id, 'manifest.json'), '{}');
      fs.writeFileSync(path.join(oldDir, id, 'sub', 'x.txt'), id);
    }
    fs.mkdirSync(path.join(oldDir, '.installing-x-1'));
    const r = modFolder.moveOldMods(oldDir, newDir);
    assert(r.moved.sort().join() === 'one-mod,two-mod' && r.removed && !r.errors.length, JSON.stringify(r));
    assert(fs.readFileSync(path.join(newDir, 'two-mod', 'sub', 'x.txt'), 'utf8') === 'two-mod', 'not copied');
    assert(!fs.existsSync(oldDir), 'old folder kept');
  });
  await test('moving the old scriptmods folder: a clash keeps the old folder', () => {
    const oldDir = path.join(root, 'scriptmods-b');
    const newDir = path.join(root, 'mods-3');
    for (const id of ['one-mod', 'two-mod', 'themes']) { fs.mkdirSync(path.join(oldDir, id), { recursive: true }); fs.writeFileSync(path.join(oldDir, id, 'manifest.json'), id); }
    fs.mkdirSync(path.join(newDir, 'two-mod'), { recursive: true });
    const r = modFolder.moveOldMods(oldDir, newDir);
    assert(r.moved.join() === 'one-mod' && r.kept.sort().join() === 'themes,two-mod' && !r.removed, JSON.stringify(r));
    assert(fs.existsSync(path.join(oldDir, 'two-mod', 'manifest.json')) && fs.existsSync(path.join(oldDir, 'one-mod')), 'old folder touched');
  });
}

module.exports = { run };

if (require.main === module) {
  run().then(r => {
    console.log(`script mod tests: ${r.passed} passed, ${r.failed} failed`);
    process.exit(r.failed ? 1 : 0);
  });
}
