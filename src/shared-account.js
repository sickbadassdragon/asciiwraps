'use strict';
/* The game account shared with the modloader build (and any other app that
   follows docs/side-by-side.md): sign in once, in either app, and the other
   is signed in too at its next start. Sign out, and the other is signed
   out at its next start.

   What the account is: the game signs in through its API host (the realm's:
   api.asciilands.io, api-na..., api-ap...), which keeps the session in
   HttpOnly cookies on that host (credentials: 'include'). Those cookies,
   and only those (ACCOUNT_HOST; the short-lived OAuth state and Cloudflare
   cookies are left out), are the shared account. Nothing else of the
   profile is shared: not the game's local storage, not settings.

   The store: %APPDATA%\Asciiwraps Shared\account.json (FOLDER_NAME,
   FILE_NAME), one small JSON file:
     { format: "asciiwraps-shared-account", version: 1, updatedAt: <ms>,
       state: "signed-in" | "signed-out", writer: "<app> <version>",
       data?: <base64> }
   data (signed-in only) is the cookies, encrypted for this Windows user
   with DPAPI (CurrentUser scope, the fixed entropy ENTROPY), so any app of
   the same user can read it and nobody else can; it decrypts to
     { format, version, updatedAt (the same as outside), cookies: [
       { host, hostOnly, name, value, path, secure, httpOnly, sameSite,
         expires: <unix seconds> | null } ] }
   DPAPI is reached through Windows PowerShell (always there, no native
   module); the data goes through its stdin and stdout, never its command
   line. Written atomically (a temporary file, then renamed over it).

   When (sync() / changed()):
   - at start, before the game loads: the store is newer than what this app
     last synced (userData\shared-account.json: { syncedAt, fingerprint }):
     it is taken (signed-in: those cookies replace this app's account
     cookies; signed-out: this app's are removed). Otherwise, when this app's account
     cookies are not what it last synced (signed in before this version,
     or the store is gone or unreadable): they are written to the store.
   - while it runs: whenever the account cookies change (sign-in, sign-out,
     a new session), a moment later, if they differ from the store's
     (fingerprint): written (signed-in, or signed-out when none are left).
   Last writer wins. A store that cannot be read (missing, damaged, not
   ours, encrypted for another user) is never taken and never stops the
   app; one of a newer version than this app knows is left alone (neither
   taken nor overwritten). Nothing here logs a cookie's value: only counts,
   times and the first 8 hex digits of the set's sha256. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORMAT = 'asciiwraps-shared-account';
const VERSION = 1;
const FOLDER_NAME = 'Asciiwraps Shared';
const FILE_NAME = 'account.json';
const SYNC_FILE = 'shared-account.json';
const LOG_FILE = 'shared-account.log';
const ENTROPY = 'asciiwraps-shared-account-v1';
const ACCOUNT_HOST = /^api(-[a-z]{2})?\.asciilands\.io$/;
const SKIP_NAME = /^(browserlands_oauth_|__cf|_cf|cf_)/i;
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,256}$/;
const SAME_SITE = new Set(['unspecified', 'no_restriction', 'lax', 'strict']);
const LIMITS = { file: 64 * 1024, cookies: 20, value: 4096, log: 64 * 1024 };
const DEBOUNCE_MS = 1500;

class SharedAccountError extends Error {}
const refuse = text => { throw new SharedAccountError(text); };

const defaultDir = appData => path.join(appData, FOLDER_NAME);
const hostOf = cookie => String(cookie && cookie.domain || '').replace(/^\./, '').toLowerCase();

// One of the game account's cookies (an Electron cookie, or a stored one)?
function isAccountCookie(cookie) {
  if (!cookie || typeof cookie !== 'object') return false;
  const host = typeof cookie.host === 'string' ? cookie.host : hostOf(cookie);
  return ACCOUNT_HOST.test(host) && typeof cookie.name === 'string' && COOKIE_NAME.test(cookie.name) && !SKIP_NAME.test(cookie.name);
}

// An Electron cookie -> the stored form.
function toShared(c) {
  const host = hostOf(c);
  return {
    host,
    hostOnly: c.hostOnly !== undefined ? !!c.hostOnly : !String(c.domain || '').startsWith('.'),
    name: String(c.name),
    value: String(c.value),
    path: typeof c.path === 'string' && c.path.startsWith('/') ? c.path : '/',
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
    sameSite: SAME_SITE.has(c.sameSite) ? c.sameSite : 'unspecified',
    expires: typeof c.expirationDate === 'number' && Number.isFinite(c.expirationDate) ? Math.floor(c.expirationDate) : null,
  };
}

// A stored cookie as it must be, else throws.
function checkCookie(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) refuse('a cookie is not an object');
  if (typeof x.host !== 'string' || !ACCOUNT_HOST.test(x.host)) refuse('a cookie is not for the game\'s account host');
  if (typeof x.name !== 'string' || !COOKIE_NAME.test(x.name) || SKIP_NAME.test(x.name)) refuse('a cookie has a bad name');
  if (typeof x.value !== 'string' || x.value.length > LIMITS.value || /[;\u0000-\u001f\u007f]/.test(x.value)) refuse('a cookie has a bad value');
  if (typeof x.path !== 'string' || !x.path.startsWith('/') || x.path.length > 256 || /[;\u0000-\u001f\u007f]/.test(x.path)) refuse('a cookie has a bad path');
  if (typeof x.hostOnly !== 'boolean' || typeof x.secure !== 'boolean' || typeof x.httpOnly !== 'boolean') refuse('a cookie has bad flags');
  if (!SAME_SITE.has(x.sameSite)) refuse('a cookie has a bad sameSite');
  if (x.expires !== null && !(Number.isSafeInteger(x.expires) && x.expires > 0)) refuse('a cookie has a bad expiry');
  return { host: x.host, hostOnly: x.hostOnly, name: x.name, value: x.value, path: x.path, secure: x.secure, httpOnly: x.httpOnly, sameSite: x.sameSite, expires: x.expires };
}

// The set's sha256 (host, name, path, value; any order): equal sets, equal fingerprints.
function fingerprint(cookies) {
  const rows = (cookies || []).map(c => [c.host, c.name, c.path, c.value]).sort((a, b) => (a.join('\u0000') < b.join('\u0000') ? -1 : 1));
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
const short = fp => (fp ? fp.slice(0, 8) : '-');

// ---------------------------------------------------------------- DPAPI
// Protect or unprotect bytes for this Windows user, through Windows
// PowerShell (System32's own, never one found on PATH). The script is fixed
// text; the bytes go in on stdin and come back on stdout, as base64.
const DPAPI_SCRIPT = mode => [
  '$ErrorActionPreference = "Stop"',
  'Add-Type -AssemblyName System.Security',
  '$in = [Console]::In.ReadToEnd().Trim()',
  '$data = [Convert]::FromBase64String($in)',
  `$entropy = [Text.Encoding]::UTF8.GetBytes("${ENTROPY}")`,
  `$out = [Security.Cryptography.ProtectedData]::${mode === 'protect' ? 'Protect' : 'Unprotect'}($data, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
  '[Console]::Out.Write([Convert]::ToBase64String($out))',
].join('; ');

function powershellDpapi({ env = process.env, spawn = require('child_process').spawn, timeoutMs = 20000 } = {}) {
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  const exe = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return (mode, bytes) => new Promise((resolve, reject) => {
    if (process.platform !== 'win32' && !env.ASCIIWRAPS_DPAPI_ANY_PLATFORM) return reject(new SharedAccountError('DPAPI is Windows only'));
    let child;
    try {
      child = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(DPAPI_SCRIPT(mode), 'utf16le').toString('base64')],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, cwd: path.join(root, 'System32') });
    } catch (err) { return reject(new SharedAccountError(`PowerShell could not be started: ${err.message}`)); }
    let out = '';
    let errText = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new SharedAccountError('PowerShell did not answer')); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { if (errText.length < 2000) errText += d; });
    child.once('error', err => { clearTimeout(timer); reject(new SharedAccountError(`PowerShell could not be started: ${err.message}`)); });
    child.once('exit', code => {
      clearTimeout(timer);
      const text = out.trim();
      if (code === 0 && /^[A-Za-z0-9+/]+=*$/.test(text)) resolve(Buffer.from(text, 'base64'));
      else reject(new SharedAccountError(`DPAPI ${mode} failed (exit code ${code}${errText ? ': ' + errText.split(/\r?\n/)[0].slice(0, 200) : ''})`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(bytes).toString('base64'));
  });
}

// ---------------------------------------------------------------- the store
function readJsonLimited(file, limit) {
  const st = fs.statSync(file);
  if (!st.isFile()) refuse('not a file');
  if (st.size > limit) refuse(`larger than ${limit} bytes`);
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

// The store's outside (nothing decrypted): { ok: true, head } |
// { ok: false, missing?, newer?, why }.
function readHead(dir) {
  const file = path.join(dir, FILE_NAME);
  if (!fs.existsSync(file)) return { ok: false, missing: true, why: 'no store yet' };
  let v;
  try { v = readJsonLimited(file, LIMITS.file); } catch (err) { return { ok: false, why: `unreadable (${err.message})` }; }
  if (!v || typeof v !== 'object' || Array.isArray(v) || v.format !== FORMAT) return { ok: false, why: 'not a shared account file' };
  if (!Number.isSafeInteger(v.version) || v.version < 1) return { ok: false, why: 'no version' };
  if (v.version > VERSION) return { ok: false, newer: true, why: `version ${v.version} (this app knows ${VERSION})` };
  if (!Number.isSafeInteger(v.updatedAt) || v.updatedAt <= 0) return { ok: false, why: 'no updatedAt' };
  if (v.state === 'signed-out') return { ok: true, head: { updatedAt: v.updatedAt, state: v.state, writer: String(v.writer || '').slice(0, 100) } };
  if (v.state !== 'signed-in' || typeof v.data !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(v.data)) return { ok: false, why: 'a bad state or data' };
  return { ok: true, head: { updatedAt: v.updatedAt, state: v.state, writer: String(v.writer || '').slice(0, 100), data: v.data } };
}

// A signed-in store's cookies, decrypted and checked (expired ones left out).
async function readCookies(head, dpapi, nowMs) {
  const plain = await dpapi('unprotect', Buffer.from(head.data, 'base64'));
  let v;
  try { v = JSON.parse(plain.toString('utf8')); } catch { refuse('its data is not JSON'); }
  if (!v || v.format !== FORMAT || v.version !== VERSION || v.updatedAt !== head.updatedAt) refuse('its data does not match the file');
  if (!Array.isArray(v.cookies) || v.cookies.length > LIMITS.cookies) refuse('bad cookies');
  return v.cookies.map(checkCookie).filter(c => c.expires === null || c.expires * 1000 > nowMs);
}

// Writes the store: atomically, retried a moment when the other app has it open.
async function writeStore(dir, { state, cookies = [], updatedAt, writer }, dpapi) {
  const outside = { format: FORMAT, version: VERSION, updatedAt, state, writer };
  if (state === 'signed-in') {
    const plain = Buffer.from(JSON.stringify({ format: FORMAT, version: VERSION, updatedAt, cookies: cookies.map(checkCookie) }));
    outside.data = (await dpapi('protect', plain)).toString('base64');
  }
  const text = JSON.stringify(outside, null, 2) + '\n';
  if (Buffer.byteLength(text) > LIMITS.file) refuse('too large');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE_NAME);
  const temp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, text, { flag: 'wx' });
    for (let i = 0; ; i++) {
      try { fs.renameSync(temp, file); break; }
      catch (err) {
        if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
        await new Promise(r => setTimeout(r, 50));
      }
    }
  } finally { try { fs.rmSync(temp, { force: true }); } catch {} }
}

// ---------------------------------------------------------------- syncing
// jar: { list() -> Promise<stored cookies of the account>, set(cookie), remove(cookie), flush?() }
// dir: the store's folder; userData: this app's profile (its sync record and log)
function create({ dir, userData, jar, dpapi, writer, now = () => Date.now(), log = () => {}, debounceMs = DEBOUNCE_MS }) {
  const syncFile = path.join(userData, SYNC_FILE);
  const logFile = path.join(userData, LOG_FILE);
  const say = text => {
    try { log(text); } catch {}
    try {
      fs.mkdirSync(userData, { recursive: true });
      try { if (fs.statSync(logFile).size > LIMITS.log) fs.renameSync(logFile, logFile + '.1'); } catch {}
      fs.appendFileSync(logFile, `${new Date(now()).toISOString()}  ${writer}  ${text}\n`);
    } catch {}
  };
  const readSync = () => {
    try {
      const v = readJsonLimited(syncFile, 4096);
      if (v && Number.isSafeInteger(v.syncedAt) && (v.fingerprint === null || /^[0-9a-f]{64}$/.test(v.fingerprint))) return { syncedAt: v.syncedAt, fingerprint: v.fingerprint };
    } catch {}
    return { syncedAt: 0, fingerprint: null };
  };
  const writeSync = rec => {
    try {
      fs.mkdirSync(userData, { recursive: true });
      const temp = `${syncFile}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(rec) + '\n');
      fs.renameSync(temp, syncFile);
    } catch (err) { say(`could not save ${SYNC_FILE}: ${err.code || err.message}`); }
  };
  // This app's account cookies, in the stored form (one that could not be
  // stored, such as a value with odd characters, is left out).
  const own = async () => {
    const out = [];
    for (const c of await jar.list()) {
      if (!isAccountCookie(c)) continue;
      try { out.push(checkCookie(c.host ? c : toShared(c))); } catch {}
    }
    return out.slice(0, LIMITS.cookies);
  };

  // Replaces this app's account cookies with these.
  async function adopt(cookies) {
    const keep = new Set(cookies.map(c => `${c.host}|${c.path}|${c.name}`));
    for (const c of await own()) if (!keep.has(`${c.host}|${c.path}|${c.name}`)) await jar.remove(c);
    for (const c of cookies) await jar.set(c);
    if (jar.flush) { try { await jar.flush(); } catch {} }
  }
  async function write(state, cookies) {
    const updatedAt = Math.max(now(), readSync().syncedAt + 1);
    await writeStore(dir, { state, cookies, updatedAt, writer }, dpapi);
    const fp = fingerprint(state === 'signed-in' ? cookies : []);
    writeSync({ syncedAt: updatedAt, fingerprint: fp });
    say(`wrote the store: ${state}${state === 'signed-in' ? `, ${cookies.length} cookie(s), set ${short(fp)}` : ''}`);
    return fp;
  }

  // At start (before the game loads).
  async function start() {
    const sync = readSync();
    const r = readHead(dir);
    const mine = await own();
    const mineFp = fingerprint(mine);
    if (!r.ok && r.newer) { say(`the store is ${r.why}: left alone, not shared`); return { action: 'paused' }; }
    if (!r.ok && !r.missing) say(`the store is not used: ${r.why}`);
    if (r.ok && r.head.updatedAt > sync.syncedAt) {
      const at = new Date(r.head.updatedAt).toISOString();
      if (r.head.state === 'signed-out') {
        if (mine.length) await adopt([]);
        writeSync({ syncedAt: r.head.updatedAt, fingerprint: fingerprint([]) });
        say(`the store says signed out (${at}, ${r.head.writer || 'unknown'}): ${mine.length ? `removed ${mine.length} account cookie(s)` : 'nothing to remove'}`);
        return { action: mine.length ? 'signed-out' : 'none' };
      }
      let cookies = null;
      try { cookies = await readCookies(r.head, dpapi, now()); }
      catch (err) { say(`the store could not be read: ${err.message}`); }
      if (cookies) {
        const fp = fingerprint(cookies);
        if (!cookies.length) {
          say(`the store's cookies have all expired (${at}); not taken`);
        } else {
          if (fp !== mineFp) await adopt(cookies);
          writeSync({ syncedAt: r.head.updatedAt, fingerprint: fp });
          say(`${fp === mineFp ? 'already had' : 'took'} the store's account (${at}, ${r.head.writer || 'unknown'}): ${cookies.length} cookie(s), set ${short(fp)}`);
          return { action: fp === mineFp ? 'none' : 'imported', fingerprint: fp };
        }
      }
    }
    if (mine.length && (mineFp !== sync.fingerprint || !r.ok)) {
      const fp = await write('signed-in', mine);
      return { action: 'exported', fingerprint: fp };
    }
    return { action: 'none' };
  }

  // While running: the account cookies changed.
  async function syncOut() {
    const sync = readSync();
    const r = readHead(dir);
    if (!r.ok && r.newer) return { action: 'paused' };
    const mine = await own();
    const fp = fingerprint(mine);
    if (fp === sync.fingerprint && r.ok) return { action: 'none' };
    if (!mine.length && (!r.ok || r.head.state === 'signed-out')) { writeSync({ syncedAt: r.ok ? r.head.updatedAt : sync.syncedAt, fingerprint: fp }); return { action: 'none' }; }
    if (mine.length) return { action: 'exported', fingerprint: await write('signed-in', mine) };
    await write('signed-out', []);
    return { action: 'signed-out' };
  }

  // Everything runs one at a time.
  let chain = Promise.resolve();
  const queue = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  let timer = null;
  const api = {
    start: () => queue(() => start().catch(err => { say(`start failed: ${err.message}`); return { action: 'error', error: err.message }; })),
    syncOut: () => queue(() => syncOut().catch(err => { say(`could not write the store: ${err.message}`); return { action: 'error', error: err.message }; })),
    // A change seen in the cookie jar: synced a moment later (a sign-in sets several).
    changed() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; api.syncOut(); }, debounceMs);
      if (timer.unref) timer.unref();
    },
    pending: () => !!timer,
    // Before quitting: a change still waiting is written now.
    flush() {
      if (!timer) return chain;
      clearTimeout(timer); timer = null;
      return api.syncOut();
    },
    logFile, syncFile,
  };
  return api;
}

// ---------------------------------------------------------------- Electron
// The account cookies of an Electron session, as a jar. Every cookie is
// read and filtered here: Electron's get({ domain: 'asciilands.io' }) leaves
// out host-only cookies of its subdomains, which is what the API host sets
// (found in the end-to-end test).
function electronJar(session) {
  const urlOf = c => `https://${c.host}${c.path || '/'}`;
  return {
    list: async () => (await session.cookies.get({})).filter(isAccountCookie).map(toShared),
    set: c => session.cookies.set({
      url: urlOf(c), name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite,
      ...(c.hostOnly ? {} : { domain: '.' + c.host }),
      ...(c.expires ? { expirationDate: c.expires } : {}),
    }),
    remove: c => session.cookies.remove(urlOf(c), c.name),
    flush: () => session.cookies.flushStore(),
  };
}

// main.js: sets it up on the default session. Returns { ready (the start's
// sync, never rejects), flush() } or null when sharing is off.
function attach({ session, appData, argv = process.argv, userData, writer, log = () => {}, testDir = null }) {
  if ((argv || []).includes('--no-shared-account')) { log('shared account: off (--no-shared-account)'); return null; }
  const arg = (argv || []).find(a => typeof a === 'string' && a.startsWith('--shared-account-dir='));
  const dir = testDir || (arg ? path.resolve(arg.slice('--shared-account-dir='.length)) : defaultDir(appData));
  const sync = create({ dir, userData, jar: electronJar(session), dpapi: powershellDpapi(), writer, log: t => log('shared account: ' + t) });
  const ready = sync.start();
  session.cookies.on('changed', (_event, cookie) => { if (isAccountCookie(cookie)) sync.changed(); });
  return { ready, flush: () => sync.flush(), pending: () => sync.pending(), dir };
}

module.exports = {
  FORMAT, VERSION, FOLDER_NAME, FILE_NAME, SYNC_FILE, LOG_FILE, ENTROPY, ACCOUNT_HOST, LIMITS, DPAPI_SCRIPT,
  SharedAccountError, defaultDir, isAccountCookie, toShared, checkCookie, fingerprint,
  powershellDpapi, readHead, readCookies, writeStore, create, electronJar, attach,
};
