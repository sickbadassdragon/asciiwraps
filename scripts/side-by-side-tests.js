'use strict';
/* Tests for running this app beside the modloader build (docs/side-by-side.md):
   src/identity.js (its own profile folder, the one-time copy of the old
   shared folder, the AppUserModelID; boot.js looking for code updates in
   the new folder only) and src/shared-account.js (the shared game account:
   which cookies, the store's format, taking and writing it at start and
   while running, sign-out, and every kind of bad store never stopping the
   app). Plain node, no Electron: Electron's app and cookie jar are faked,
   every folder is a temporary one, and DPAPI is faked with AES-GCM (one
   test, on Windows, uses the real DPAPI through PowerShell). Run by
   scripts/check.js. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const identity = require('../src/identity.js');
const sa = require('../src/shared-account.js');

const results = { passed: 0, failed: 0, skipped: [] };
async function test(name, fn) {
  try { await fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-sbs-'));
let n = 0;
const fresh = name => { const d = path.join(scratch, `${name}-${++n}`); fs.mkdirSync(d, { recursive: true }); return d; };
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
// Every file under dir: relative name -> sha256.
function tree(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(full, r);
      else out[r] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}

// A fake DPAPI: AES-256-GCM with one key per "Windows user". Counts its calls.
function fakeDpapi(key = crypto.randomBytes(32)) {
  const d = async (mode, bytes) => {
    d.calls++;
    if (mode === 'protect') {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([c.update(bytes), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    }
    const b = Buffer.from(bytes);
    if (b.length < 28) throw new sa.SharedAccountError('DPAPI unprotect failed');
    const c = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    c.setAuthTag(b.subarray(12, 28));
    try { return Buffer.concat([c.update(b.subarray(28)), c.final()]); }
    catch { throw new sa.SharedAccountError('DPAPI unprotect failed'); }
  };
  d.calls = 0;
  return d;
}
// A fake cookie jar (Electron's cookie objects).
function fakeJar(cookies = []) {
  const all = cookies.map(c => ({ ...c }));
  const key = c => `${String(c.domain || c.host).replace(/^\./, '')}|${c.path || '/'}|${c.name}`;
  return {
    all,
    list: async () => all.filter(sa.isAccountCookie).map(sa.toShared),
    set: async c => {
      const e = { domain: c.hostOnly ? c.host : '.' + c.host, hostOnly: c.hostOnly, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, ...(c.expires ? { expirationDate: c.expires } : {}) };
      const i = all.findIndex(x => key(x) === key(e));
      if (i >= 0) all[i] = e; else all.push(e);
    },
    remove: async c => { const i = all.findIndex(x => key(x) === `${c.host}|${c.path}|${c.name}`); if (i >= 0) all.splice(i, 1); },
    flush: async () => {},
  };
}
const TOKEN = 'tok-' + crypto.randomBytes(24).toString('hex');
const later = () => Math.floor(Date.now() / 1000) + 30 * 86400;
const sessionCookie = (value = TOKEN, more = {}) => ({ domain: 'api.asciilands.io', hostOnly: true, name: 'browserlands_session', value, path: '/', secure: true, httpOnly: true, sameSite: 'lax', expirationDate: later(), ...more });
const others = () => [
  { domain: 'asciilands.io', hostOnly: true, name: 'pref', value: 'x', path: '/', secure: true, httpOnly: false, sameSite: 'lax' },
  { domain: 'api.asciilands.io', hostOnly: true, name: 'browserlands_oauth_12ab', value: 'state', path: '/', secure: true, httpOnly: true, sameSite: 'lax' },
  { domain: 'api.asciilands.io', hostOnly: true, name: '__cf_bm', value: 'cf', path: '/', secure: true, httpOnly: true, sameSite: 'no_restriction' },
  { domain: '.discord.com', hostOnly: false, name: 'session', value: 'discord', path: '/', secure: true, httpOnly: true, sameSite: 'lax' },
];
function syncer({ dir, userData = fresh('profile'), jar, dpapi, clock = null, writer = 'test-app 1.0', logs = [] }) {
  let t = Date.now();
  const now = clock || (() => (t += 1000));
  return { userData, jar, logs, s: sa.create({ dir, userData, jar, dpapi, writer, now, log: x => logs.push(x), debounceMs: 10 }) };
}
const storeFile = dir => path.join(dir, sa.FILE_NAME);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  // ------------------------------------------------------------ identity: the profile folder
  await test('identity: the default profile folder is its own; --user-data-dir and a test build keep theirs', () => {
    const appData = 'C:\\Users\\x\\AppData\\Roaming';
    const d = identity.choose({ appData, argv: ['exe'] });
    assert(d.userData === path.join(appData, 'Asciilands Desktop Stable') && d.reason === 'default', JSON.stringify(d));
    assert(d.legacy === path.join(appData, 'Asciilands Desktop'), 'the old folder');
    assert(path.basename(d.userData) !== 'Asciilands Desktop', 'the modloader build deletes a userData folder named "Asciilands Desktop" when it uninstalls');
    const a = identity.choose({ appData, argv: ['exe', '--user-data-dir=C:\\p\\one'] });
    assert(a.userData === path.resolve('C:\\p\\one') && a.reason === 'argument' && !a.legacy, JSON.stringify(a));
    const t = identity.choose({ appData, argv: ['exe', '--user-data-dir=C:\\p\\one'], testUserData: 'C:\\t\\profile' });
    assert(t.userData === 'C:\\t\\profile' && t.reason === 'test' && !t.legacy, JSON.stringify(t));
    assert(identity.APP_ID === require('../package.json').build.appId, 'the AppUserModelID is the appId (the installer gives its shortcuts that one)');
  });

  // The old shared folder as both apps left it.
  function legacyFolder() {
    const root = fresh('roaming');
    const old = path.join(root, 'Asciilands Desktop');
    write(path.join(old, 'Local State'), '{"os_crypt":{"encrypted_key":"x"}}');
    write(path.join(old, 'Network', 'Cookies'), 'sqlite cookies');
    write(path.join(old, 'Local Storage', 'leveldb', '000003.log'), 'game local storage (guest character)');
    write(path.join(old, 'Local Storage', 'leveldb', 'LOCK'), '');
    write(path.join(old, 'IndexedDB', 'https_asciilands.io_0.indexeddb.leveldb', 'CURRENT'), 'MANIFEST-1');
    write(path.join(old, 'Preferences'), '{}');
    write(path.join(old, 'settings.json'), '{"frameCap":"60","themeOnly":"modloader setting"}');
    write(path.join(old, 'extras', 'note.txt'), 'extras');
    // left out:
    write(path.join(old, 'Cache', 'Cache_Data', 'data_0'), 'cache');
    write(path.join(old, 'Code Cache', 'js', 'index'), 'cache');
    write(path.join(old, 'GPUCache', 'data_1'), 'cache');
    write(path.join(old, 'Crashpad', 'settings.dat'), 'crash');
    write(path.join(old, 'SingletonLock'), 'lock');
    write(path.join(old, 'update', 'code', 'app-9.9.9-0123456789abcdef.asar'), 'an old code update');
    write(path.join(old, 'update', 'update.log'), 'log');
    write(path.join(old, 'themes', 'a', 'theme.json'), '{}');
    write(path.join(old, 'mods', 'mods.json'), '{}');
    write(path.join(old, 'sounds', 'p', 'pack.json'), '{}');
    write(path.join(old, 'loader-update', 'state.json'), '{}');
    write(path.join(old, 'mod-index', 'index.json'), '{}');
    write(path.join(old, 'far-buildings', 'x.bin'), 'x');
    write(path.join(old, 'device-signing-key.json'), '{"secret":"modloader device key"}');
    write(path.join(old, 'share-inbox.json'), '{}');
    return { root, old, to: path.join(root, 'Asciilands Desktop Stable') };
  }

  await test('identity: the first start copies the old folder once (profile, logins, game storage, settings), never changing it', () => {
    const { old, to } = legacyFolder();
    const before = tree(old);
    const r = identity.migrate({ from: old, to, version: '2.2.1' });
    assert(r.done && r.failed === 0, JSON.stringify(r));
    const got = tree(to);
    for (const f of ['Local State', 'Network/Cookies', 'Local Storage/leveldb/000003.log', 'Local Storage/leveldb/LOCK', 'IndexedDB/https_asciilands.io_0.indexeddb.leveldb/CURRENT', 'Preferences', 'settings.json', 'extras/note.txt']) {
      assert(got[f] && got[f] === before[f], `${f} was not copied`);
    }
    for (const f of Object.keys(got)) {
      assert(!/^(Cache|Code Cache|GPUCache|Crashpad|SingletonLock|update|themes|mods|sounds|loader-update|mod-index|far-buildings|device-signing-key\.json|share-inbox\.json)(\/|$)/.test(f), `${f} was copied`);
    }
    const rec = JSON.parse(fs.readFileSync(path.join(to, identity.MIGRATED_FILE), 'utf8'));
    assert(rec.from === old && rec.version === '2.2.1' && rec.files === 8, JSON.stringify(rec));
    assert(JSON.stringify(tree(old)) === JSON.stringify(before), 'the old folder changed');
    assert(!fs.readdirSync(path.dirname(to)).some(x => x.includes('.migrating-')), 'a temporary folder was left');
    // Once only: a second start (or a profile the player already has) is left as it is.
    write(path.join(to, 'settings.json'), '{"frameCap":"120"}');
    const again = identity.migrate({ from: old, to });
    assert(!again.done && again.why === 'already there', JSON.stringify(again));
    assert(fs.readFileSync(path.join(to, 'settings.json'), 'utf8') === '{"frameCap":"120"}', 'the new folder was overwritten');
    const none = identity.migrate({ from: path.join(path.dirname(to), 'missing'), to: path.join(path.dirname(to), 'new') });
    assert(!none.done && none.why === 'nothing to copy' && !fs.existsSync(path.join(path.dirname(to), 'new')), JSON.stringify(none));
  });

  await test('identity: a file the other app holds is left out; a copy cut off leaves nothing behind and is tried again', () => {
    const { old, to } = legacyFolder();
    const held = path.join(old, 'Local Storage', 'leveldb', 'LOCK');
    const fsys = { ...fs, copyFileSync: (s, d) => { if (s === held) { const e = new Error('busy'); e.code = 'EBUSY'; throw e; } return fs.copyFileSync(s, d); } };
    const r = identity.migrate({ from: old, to, fsys });
    assert(r.done && r.failed === 1 && fs.existsSync(path.join(to, 'Network', 'Cookies')) && !fs.existsSync(path.join(to, 'Local Storage', 'leveldb', 'LOCK')), JSON.stringify(r));
    const b = legacyFolder();
    const broken = { ...fs, renameSync: () => { const e = new Error('cut off'); e.code = 'EIO'; throw e; } };
    const cut = identity.migrate({ from: b.old, to: b.to, fsys: broken });
    assert(!cut.done && /copy failed/.test(cut.why) && !fs.existsSync(b.to), JSON.stringify(cut));
    assert(!fs.readdirSync(b.root).some(x => x.includes('.migrating-')), 'the half copy was left');
    assert(identity.migrate({ from: b.old, to: b.to }).done, 'not tried again');
  });

  function fakeApp(appData) {
    const calls = { setPath: [], aumid: [] };
    const paths = { appData, userData: path.join(appData, 'Asciilands Desktop') };
    return {
      calls,
      isPackaged: true,
      getPath: name => paths[name] || path.join(appData, 'other-' + name),
      setPath: (name, value) => { calls.setPath.push([name, value]); paths[name] = value; },
      setAppUserModelId: id => calls.aumid.push(id),
      setVersion() {}, setAppPath() {}, relaunch() {}, exit() {}, once() {},
    };
  }
  await test('identity: apply() sets the profile folder (userData and sessionData) and the AppUserModelID; copies only for the default', () => {
    const { root, old, to } = legacyFolder();
    const app = fakeApp(root);
    const logs = [];
    const r = identity.apply({ app, argv: ['exe'], version: '2.2.1', log: t => logs.push(t) });
    assert(r.userData === to && r.reason === 'default' && r.migration.done, JSON.stringify(r));
    assert(app.calls.setPath.some(([k, v]) => k === 'userData' && v === to) && app.calls.setPath.some(([k, v]) => k === 'sessionData' && v === to), JSON.stringify(app.calls.setPath));
    assert(app.calls.aumid[0] === identity.APP_ID, 'AppUserModelID');
    assert(logs.some(l => /copied \d+ files .* the old folder is unchanged/.test(l)), logs.join('\n'));
    const second = identity.apply({ app: fakeApp(root), argv: ['exe'] });
    assert(second.userData === to && !second.migration.done, 'second start');
    const other = fresh('elsewhere');
    const withArg = identity.apply({ app: fakeApp(root), argv: ['exe', `--user-data-dir=${other}`] });
    assert(withArg.userData === other && withArg.migration === null && fs.readdirSync(other).length === 0, 'a --user-data-dir profile got a copy');
    assert(fs.existsSync(old), 'the old folder');
    // An updater test build with a scratch %APPDATA%: the default rules there.
    const scratchRoot = legacyFolder();
    const t = identity.apply({ app: fakeApp(fresh('real-appdata')), argv: ['exe'], testAppData: scratchRoot.root });
    assert(t.userData === scratchRoot.to && t.reason === 'default' && t.migration.done, JSON.stringify(t));
    // Nothing throws, whatever the app does.
    const bad = { getPath: () => { throw new Error('no'); }, setPath: () => { throw new Error('no'); } };
    const b = identity.apply({ app: bad, argv: ['exe'] });
    assert(b && b.reason === 'electron', JSON.stringify(b));
  });

  await test('identity: boot.js looks for code updates only in the new folder (never the old shared one)', () => {
    const { root, to } = legacyFolder();
    const app = fakeApp(root);
    const up = require('../src/update.js');
    const loaded = [];
    const boot = require('../src/boot.js').start({
      app, BrowserWindow: { getAllWindows: () => [] }, electronVersion: '45.5.0', argv: ['exe'], env: {}, ppid: 1,
      execPath: path.join(root, 'Asciilands Desktop.exe'), proc: new EventEmitter(), pkg: { version: '2.2.1', asciiwrapsChannel: 'stable' },
      shippedRoot: path.join(root, 'shipped'), load: f => loaded.push(f), update: up, publicKeyPem: crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }),
      timers: { setTimeout: () => ({}), clearTimeout() {} },
    });
    assert(boot.identity && boot.identity.userData === to, JSON.stringify(boot.identity));
    assert(loaded.length === 1 && loaded[0] === path.join(root, 'shipped', 'src', 'main.js') && !boot.code, JSON.stringify(loaded));
    assert(!fs.existsSync(path.join(to, 'update', 'code')), 'the old code update was copied');
    assert(/copied \d+ files/.test(fs.readFileSync(path.join(to, 'update', 'update.log'), 'utf8')), 'the copy was not logged');
    delete global.asciiwrapsBoot;
  });

  // ------------------------------------------------------------ shared account: which cookies
  await test('shared account: only the game account\'s cookies on its API hosts are shared', () => {
    const yes = [sessionCookie(), sessionCookie('v', { domain: 'api-na.asciilands.io' }), sessionCookie('v', { domain: '.api-ap.asciilands.io', hostOnly: false })];
    for (const c of yes) assert(sa.isAccountCookie(c), JSON.stringify(c));
    const no = [...others(), sessionCookie('v', { domain: 'asciilands.io' }), sessionCookie('v', { domain: 'api.asciilands.io.evil.com' }),
      sessionCookie('v', { domain: 'evilapi.asciilands.io' }), sessionCookie('v', { domain: 'api-other.asciilands.io' }), sessionCookie('v', { domain: 'api.asciilands.com' }),
      sessionCookie('v', { name: 'bad name' }), null, 'x'];
    for (const c of no) assert(!sa.isAccountCookie(c), JSON.stringify(c));
  });

  // ------------------------------------------------------------ shared account: start and running
  await test('shared account: a signed-in app writes the store at start; it is encrypted and never logged', async () => {
    const dir = fresh('shared');
    const dpapi = fakeDpapi();
    const a = syncer({ dir, jar: fakeJar([sessionCookie(), ...others()]), dpapi });
    const r = await a.s.start();
    assert(r.action === 'exported', JSON.stringify(r));
    const text = fs.readFileSync(storeFile(dir), 'utf8');
    const v = JSON.parse(text);
    assert(v.format === sa.FORMAT && v.version === 1 && v.state === 'signed-in' && v.writer === 'test-app 1.0' && Number.isSafeInteger(v.updatedAt) && typeof v.data === 'string', text);
    assert(Object.keys(v).sort().join() === 'data,format,state,updatedAt,version,writer', 'unexpected fields: ' + Object.keys(v));
    assert(!text.includes(TOKEN) && !Buffer.from(v.data, 'base64').toString('latin1').includes(TOKEN), 'the token is readable in the store');
    for (const bad of ['discord', 'state', '"cf"']) assert(!Buffer.from(await dpapi('unprotect', Buffer.from(v.data, 'base64'))).toString().includes(bad), `${bad} was shared`);
    const logText = a.logs.join('\n') + fs.readFileSync(path.join(a.userData, sa.LOG_FILE), 'utf8');
    assert(!logText.includes(TOKEN) && /wrote the store: signed-in, 1 cookie\(s\), set [0-9a-f]{8}/.test(logText), logText);
    assert(!fs.readdirSync(dir).some(f => f.endsWith('.tmp')), 'a temporary file was left');
  });

  await test('shared account: another app (or profile) takes it at start; its other cookies are not touched', async () => {
    const dir = fresh('shared');
    const dpapi = fakeDpapi();
    await syncer({ dir, jar: fakeJar([sessionCookie()]), dpapi }).s.start();
    const stale = sessionCookie('old-token', { name: 'browserlands_old' });
    const bJar = fakeJar([...others(), stale]);
    const b = syncer({ dir, jar: bJar, dpapi });
    const r = await b.s.start();
    assert(r.action === 'imported', JSON.stringify(r));
    const acct = bJar.all.filter(sa.isAccountCookie);
    assert(acct.length === 1 && acct[0].value === TOKEN && acct[0].httpOnly && acct[0].secure && acct[0].sameSite === 'lax' && acct[0].expirationDate > Date.now() / 1000, JSON.stringify(acct));
    assert(others().every(o => bJar.all.some(c => c.name === o.name && c.value === o.value)), 'other cookies changed');
    // In step now: the next start decrypts nothing (no PowerShell at start).
    const calls = dpapi.calls;
    const again = await syncer({ dir, userData: b.userData, jar: bJar, dpapi }).s.start();
    assert(again.action === 'none' && dpapi.calls === calls, `${JSON.stringify(again)} ${dpapi.calls - calls} DPAPI calls`);
  });

  await test('shared account: sign-in, a new session and sign-out while running go to the store; the other app follows at its start', async () => {
    const dir = fresh('shared');
    const dpapi = fakeDpapi();
    const aJar = fakeJar(others());
    const a = syncer({ dir, jar: aJar, dpapi });
    assert((await a.s.start()).action === 'none' && !fs.existsSync(storeFile(dir)), 'a guest wrote a store');
    // Signs in.
    aJar.all.push(sessionCookie());
    a.s.changed(); a.s.changed();
    assert(a.s.pending(), 'not waiting');
    await sleep(40); await a.s.flush();
    assert(JSON.parse(fs.readFileSync(storeFile(dir), 'utf8')).state === 'signed-in', 'sign-in not written');
    const bJar = fakeJar(others());
    const b = syncer({ dir, jar: bJar, dpapi });
    assert((await b.s.start()).action === 'imported' && bJar.all.some(c => c.value === TOKEN), 'B did not take the sign-in');
    // The server sets the same cookie again (a later expiry): nothing written.
    const at = JSON.parse(fs.readFileSync(storeFile(dir), 'utf8')).updatedAt;
    aJar.all.find(c => c.name === 'browserlands_session').expirationDate += 60;
    assert((await a.s.syncOut()).action === 'none' && JSON.parse(fs.readFileSync(storeFile(dir), 'utf8')).updatedAt === at, 'rewritten for nothing');
    // A new session value.
    aJar.all.find(c => c.name === 'browserlands_session').value = TOKEN + '-2';
    assert((await a.s.syncOut()).action === 'exported', 'new session not written');
    assert((await syncer({ dir, userData: b.userData, jar: bJar, dpapi }).s.start()).action === 'imported' && bJar.all.some(c => c.value === TOKEN + '-2'), 'B did not take the new session');
    // Signs out: the server clears the cookie.
    aJar.all.splice(aJar.all.findIndex(c => c.name === 'browserlands_session'), 1);
    a.s.changed();
    await a.s.flush();
    const out = JSON.parse(fs.readFileSync(storeFile(dir), 'utf8'));
    assert(out.state === 'signed-out' && out.data === undefined, JSON.stringify(out));
    const r = await syncer({ dir, userData: b.userData, jar: bJar, dpapi }).s.start();
    assert(r.action === 'signed-out' && !bJar.all.some(sa.isAccountCookie) && others().every(o => bJar.all.some(c => c.name === o.name)), JSON.stringify(r));
    // A's next start: nothing to do.
    assert((await syncer({ dir, userData: a.userData, jar: aJar, dpapi }).s.start()).action === 'none', 'A after sign-out');
  });

  await test('shared account: an app signed in before this version writes its sign-in once; one with a newer store takes that', async () => {
    const dir = fresh('shared');
    const dpapi = fakeDpapi();
    let t = 1000;
    const clock = () => (t += 1000);
    const aJar = fakeJar([sessionCookie('A-token')]);
    const a = syncer({ dir, jar: aJar, dpapi, clock });
    assert((await a.s.start()).action === 'exported', 'A');
    const bJar = fakeJar([sessionCookie('B-token')]);
    const b = syncer({ dir, jar: bJar, dpapi, clock });
    assert((await b.s.start()).action === 'imported' && bJar.all.find(sa.isAccountCookie).value === 'A-token', 'B: the newer store wins over its own older sign-in');
    // B signs in again (another account) while A is closed; A takes that at its start.
    bJar.all.find(sa.isAccountCookie).value = 'B2-token';
    await b.s.syncOut();
    assert((await syncer({ dir, userData: a.userData, jar: aJar, dpapi, clock }).s.start()).action === 'imported' && aJar.all.find(sa.isAccountCookie).value === 'B2-token', 'A');
  });

  await test('shared account: a missing, damaged, foreign, too large or tampered store never stops the app and is never taken', async () => {
    const dpapi = fakeDpapi();
    const cases = {
      damaged: '{"format":"asciiwraps-shared-account",',
      notJson: Buffer.from([0, 1, 2, 255]),
      foreign: JSON.stringify({ hello: 'world' }),
      array: '[]',
      noData: JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt: Date.now() + 1e9, state: 'signed-in', writer: 'x' }),
      badState: JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt: Date.now() + 1e9, state: 'maybe', writer: 'x' }),
      huge: JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt: Date.now() + 1e9, state: 'signed-out', pad: 'x'.repeat(70000) }),
      otherUser: JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt: Date.now() + 1e9, state: 'signed-in', writer: 'x', data: crypto.randomBytes(80).toString('base64') }),
    };
    for (const [name, content] of Object.entries(cases)) {
      const dir = fresh('shared');
      write(storeFile(dir), content);
      const jar = fakeJar([sessionCookie('mine')]);
      const r = await syncer({ dir, jar, dpapi }).s.start();
      assert(r.action === 'exported' && jar.all.find(sa.isAccountCookie).value === 'mine', `${name}: ${JSON.stringify(r)}`);
      assert(JSON.parse(fs.readFileSync(storeFile(dir), 'utf8')).state === 'signed-in', `${name}: not replaced by a good store`);
      // A guest app with the same bad store: nothing happens.
      write(storeFile(dir), content);
      const g = await syncer({ dir, jar: fakeJar(others()), dpapi }).s.start();
      assert(g.action === 'none', `${name} (guest): ${JSON.stringify(g)}`);
    }
    // A folder where the file should be, an unwritable store folder: no throw.
    const dir = fresh('shared');
    fs.mkdirSync(storeFile(dir));
    const r = await syncer({ dir, jar: fakeJar([sessionCookie()]), dpapi }).s.start();
    assert(r.action === 'error' || r.action === 'exported', JSON.stringify(r));
    // Tampered data (a byte changed): not taken.
    const d2 = fresh('shared');
    await syncer({ dir: d2, jar: fakeJar([sessionCookie()]), dpapi }).s.start();
    const v = JSON.parse(fs.readFileSync(storeFile(d2), 'utf8'));
    const b = Buffer.from(v.data, 'base64'); b[b.length - 1] ^= 1; v.data = b.toString('base64');
    write(storeFile(d2), JSON.stringify(v));
    const jar = fakeJar(others());
    const t = await syncer({ dir: d2, jar, dpapi }).s.start();
    assert(t.action === 'none' && !jar.all.some(sa.isAccountCookie), JSON.stringify(t));
    // The time outside changed (the data is for another time): not taken.
    const d3 = fresh('shared');
    await syncer({ dir: d3, jar: fakeJar([sessionCookie()]), dpapi }).s.start();
    const w = JSON.parse(fs.readFileSync(storeFile(d3), 'utf8')); w.updatedAt += 5; write(storeFile(d3), JSON.stringify(w));
    const jar3 = fakeJar(others());
    assert((await syncer({ dir: d3, jar: jar3, dpapi }).s.start()).action === 'none' && !jar3.all.some(sa.isAccountCookie), 'a moved time was taken');
  });

  await test('shared account: a store of a newer version is left alone (not taken, not overwritten)', async () => {
    const dir = fresh('shared');
    const newer = JSON.stringify({ format: sa.FORMAT, version: 2, updatedAt: 1, state: 'signed-in', data: 'AAAA' });
    write(storeFile(dir), newer);
    const jar = fakeJar([sessionCookie()]);
    const a = syncer({ dir, jar, dpapi: fakeDpapi() });
    assert((await a.s.start()).action === 'paused', 'start');
    jar.all[0].value = 'changed';
    assert((await a.s.syncOut()).action === 'paused', 'running');
    assert(fs.readFileSync(storeFile(dir), 'utf8') === newer, 'overwritten');
  });

  await test('shared account: cookies in the store for other hosts, with bad values or expired are never set', async () => {
    const dpapi = fakeDpapi();
    const bad = [
      { host: 'evil.com', hostOnly: true, name: 'a', value: 'b', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expires: null },
      { host: 'api.asciilands.io', hostOnly: true, name: 'a', value: 'b; Domain=evil.com', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expires: null },
      { host: 'api.asciilands.io', hostOnly: true, name: 'a', value: 'b', path: 'x', secure: true, httpOnly: true, sameSite: 'lax', expires: null },
      { host: 'api.asciilands.io', hostOnly: true, name: 'browserlands_oauth_1', value: 'b', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expires: null },
    ];
    for (const c of bad) {
      const dir = fresh('shared');
      const updatedAt = Date.now();
      const data = (await dpapi('protect', Buffer.from(JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt, cookies: [c] })))).toString('base64');
      write(storeFile(dir), JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt, state: 'signed-in', writer: 'x', data }));
      const jar = fakeJar(others());
      const r = await syncer({ dir, jar, dpapi }).s.start();
      assert(r.action === 'none' && jar.all.length === others().length, `${JSON.stringify(c)} -> ${JSON.stringify(r)}`);
    }
    const dir = fresh('shared');
    const expired = { host: 'api.asciilands.io', hostOnly: true, name: 'browserlands_session', value: 'old', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expires: Math.floor(Date.now() / 1000) - 10 };
    const updatedAt = Date.now();
    const data = (await dpapi('protect', Buffer.from(JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt, cookies: [expired] })))).toString('base64');
    write(storeFile(dir), JSON.stringify({ format: sa.FORMAT, version: 1, updatedAt, state: 'signed-in', writer: 'x', data }));
    const jar = fakeJar([]);
    await syncer({ dir, jar, dpapi }).s.start();
    assert(!jar.all.length, 'an expired cookie was set');
  });

  await test('shared account: two apps writing at once leave one whole store, no temporary files', async () => {
    const dir = fresh('shared');
    const dpapi = fakeDpapi();
    const apps = [0, 1, 2, 3].map(i => syncer({ dir, jar: fakeJar([sessionCookie('t' + i)]), dpapi }));
    await Promise.all(apps.map(a => a.s.start()));
    const v = JSON.parse(fs.readFileSync(storeFile(dir), 'utf8'));
    assert(v.state === 'signed-in', 'not whole');
    const jar = fakeJar([]);
    await syncer({ dir, jar, dpapi }).s.start();
    assert(/^t[0-3]$/.test(jar.all[0].value), 'not one of them');
    assert(fs.readdirSync(dir).join() === sa.FILE_NAME, fs.readdirSync(dir).join());
  });

  await test('shared account: --no-shared-account turns it off; --shared-account-dir moves it; the Electron jar sets host-only cookies', async () => {
    const session = { cookies: Object.assign(new EventEmitter(), { get: async () => [], set: async () => {}, remove: async () => {}, flushStore: async () => {} }) };
    assert(sa.attach({ session, appData: fresh('ad'), argv: ['exe', '--no-shared-account'], userData: fresh('p'), writer: 'w' }) === null, 'off');
    const set = [];
    // Like Electron: a domain filter leaves out host-only cookies of subdomains.
    const get = async (filter = {}) => [sessionCookie(), ...others()].filter(c => !filter.domain || String(c.domain).replace(/^\./, '') === filter.domain || (!c.hostOnly && String(c.domain).endsWith('.' + filter.domain)));
    const jar = sa.electronJar({ cookies: { get, set: async c => set.push(c), remove: async () => {}, flushStore: async () => {} } });
    const listed = await jar.list();
    assert(listed.length === 1 && listed[0].host === 'api.asciilands.io' && listed[0].hostOnly, JSON.stringify(listed));
    await jar.set(listed[0]);
    assert(set[0].url === 'https://api.asciilands.io/' && set[0].domain === undefined && set[0].httpOnly && set[0].expirationDate === listed[0].expires, JSON.stringify(set[0]));
    await jar.set({ ...listed[0], hostOnly: false, expires: null });
    assert(set[1].domain === '.api.asciilands.io' && set[1].expirationDate === undefined, JSON.stringify(set[1]));
  });

  await test('shared account: DPAPI through PowerShell gets the data on stdin only, never on its command line', async () => {
    const calls = [];
    const spawn = (exe, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      child.stdin = { on() {}, end: d => { calls.push({ exe, args, stdin: String(d) }); setImmediate(() => { child.stdout.emit('data', 'QUJD'); child.emit('exit', 0); }); } };
      child.kill = () => {};
      return child;
    };
    const d = sa.powershellDpapi({ env: { SystemRoot: 'C:\\Windows', ASCIIWRAPS_DPAPI_ANY_PLATFORM: '1' }, spawn });
    const out = await d('protect', Buffer.from(TOKEN));
    assert(out.toString() === 'ABC', 'output');
    assert(calls[0].exe === path.join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), calls[0].exe);
    assert(!calls[0].args.join(' ').includes(TOKEN) && !Buffer.from(calls[0].args[calls[0].args.length - 1], 'base64').toString('utf16le').includes(TOKEN), 'the data is on the command line');
    assert(calls[0].stdin === Buffer.from(TOKEN).toString('base64'), 'stdin');
    assert(/CurrentUser/.test(sa.DPAPI_SCRIPT('protect')) && sa.DPAPI_SCRIPT('protect').includes(sa.ENTROPY), 'scope and entropy');
  });

  if (process.platform === 'win32') {
    await test('shared account: the real DPAPI (this Windows user): written and read back by a second profile', async () => {
      const dir = fresh('shared');
      const dpapi = sa.powershellDpapi();
      const t0 = Date.now();
      await syncer({ dir, jar: fakeJar([sessionCookie()]), dpapi }).s.start();
      const jar = fakeJar([]);
      const r = await syncer({ dir, jar, dpapi }).s.start();
      assert(r.action === 'imported' && jar.all[0].value === TOKEN, JSON.stringify(r));
      assert(!fs.readFileSync(storeFile(dir), 'utf8').includes(TOKEN), 'readable');
      results.dpapiMs = Date.now() - t0;
    });
  } else results.skipped.push('the real DPAPI (Windows only)');

  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  return results;
}

module.exports = { run };
if (require.main === module) {
  run().then(r => {
    for (const s of r.skipped) console.log('skipped: ' + s);
    console.log(`side-by-side tests: ${r.passed} passed, ${r.failed} failed${r.dpapiMs ? ` (real DPAPI write + read: ${r.dpapiMs} ms)` : ''}`);
    process.exit(r.failed ? 1 : 0);
  });
}
