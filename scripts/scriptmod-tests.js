'use strict';
/* Tests for script mods: the .asciimod format and its signature
   (src/scriptmod-format.js), the broker's address policy and the backstop's
   list (src/mod-policy.js), and the leak check's private-key rule. Plain
   node, no Electron. Run by scripts/check.js (npm run check).

   Every key here is made fresh for the run (crypto.generateKeyPairSync);
   the real signing key is never read. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const format = require('../src/scriptmod-format.js');
const policy = require('../src/mod-policy.js');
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
    await refused(() => unsigned({ ...MANIFEST, format: 2 }), /format/);
    await refused(() => unsigned({ ...MANIFEST, permissions: ['all'] }), /does not know/);
    const { name, ...noName } = MANIFEST;
    await refused(() => unsigned(noName), /"name"/);
  });
  await test('network entries must be exact https:/wss: origins, never the game or a local address', async () => {
    for (const entry of ['http://example.com', 'ws://example.com', 'https://example.com/api', 'https://Example.com',
      'https://asciilands.io', 'https://api.asciilands.io', 'https://asciilands.com', 'https://localhost', 'https://127.0.0.1',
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

module.exports = { run };

if (require.main === module) {
  run().then(r => {
    console.log(`script mod tests: ${r.passed} passed, ${r.failed} failed`);
    process.exit(r.failed ? 1 : 0);
  });
}
