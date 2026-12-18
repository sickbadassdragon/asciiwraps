'use strict';
/* The app's entry point (package.json "main"). It decides which code runs:
   the code this copy was installed with (the "shipped" code: this file's
   own app.asar), or a newer code update stored in the player's profile
   (userData\update\code\, put there by the updater: update.js, "code
   updates"; docs/updates.md). Then it loads src/main.js from there.

   A code update runs only when update.codeForStart says so: the signed
   list kept with it still verifies with the key this shipped copy trusts,
   it names exactly that file (size, sha256, checked again now) and exactly
   this Electron, its version is higher than the shipped one, and the start
   guard has not disabled it. Anything else (no update, a file changed by
   another program, a broken record, garbage) runs the shipped code. Nothing
   here may throw: every step falls back to the shipped code.

   The start guard, while a code update starts (until main.js calls
   global.asciiwrapsBoot.loaded(), once its game window has loaded):
   - an uncaught exception, or no window at all a minute after the app is
     ready: that version is disabled at once and the app starts again with
     the shipped code;
   - a clean quit before the window loaded (the player closed it early) takes
     this start back, so it is never counted as a failed one;
   - a start that never finished (killed, or a native crash) stays counted;
     at GUARD_LIMIT (2) in a row, the next start disables that version.
   A disabled version never runs and is not offered as a code update again.

   main.js reads global.asciiwrapsBoot: { shippedVersion, version, code,
   reason, stale, identity (identity.js apply(): the profile folder),
   loaded() }. Run from source, no code update is checked (the profile
   folder is still this app's own). */
const path = require('path');

const WATCHDOG_MS = 60 * 1000;

// deps (injected so scripts/update-tests.js can run this with plain node):
//   app, BrowserWindow, electronVersion, argv, env, ppid, proc (process),
//   pkg (the shipped package.json), shippedRoot (the shipped app folder),
//   load(file) (require), update (update.js), publicKeyPem (the official key),
//   timers ({ setTimeout, clearTimeout }), now () -> Date, identity (identity.js)
function start(deps) {
  const { app, pkg, shippedRoot, load } = deps;
  const boot = {
    shippedVersion: pkg && pkg.version, version: pkg && pkg.version,
    code: null, reason: '', stale: false, identity: null, loaded() {},
  };
  global.asciiwrapsBoot = boot;
  const shippedMain = path.join(shippedRoot, 'src', 'main.js');
  let up = null;
  let dir = null;
  let logFile = null;
  let decision = { use: false, reason: 'none' };
  const log = text => {
    try {
      if (!logFile) return;
      const fs = require('fs');
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, `${(deps.now ? deps.now() : new Date()).toISOString()}  ${boot.version}  code: ${text}\n`);
    } catch {}
  };

  // An updater test build (the shipped package.json only, never the
  // environment or the command line): its profile, local server and test
  // key, the same rules as main.js.
  let test = null;
  try {
    if (app.isPackaged) {
      up = deps.update || require('./update.js');
      const t = pkg.asciiwrapsUpdateTest;
      if (t && typeof t === 'object') {
        const origin = up.originOf(t.baseUrl);
        if (up.isTestOrigin(origin) && typeof t.publicKeyPem === 'string' && typeof t.userData === 'string' && path.isAbsolute(t.userData)) test = { origin, publicKeyPem: t.publicKeyPem, userData: t.userData, appData: typeof t.appData === 'string' && path.isAbsolute(t.appData) ? t.appData : null };
      }
    }
  } catch {}
  // This app's own profile folder and AppUserModelID (identity.js: its own,
  // not the modloader build's; the first start copies the old shared
  // folder). Before anything else, so the code updates below are looked
  // for in this app's own profile. main.js keeps what was decided here.
  let identityLog = [];
  try {
    boot.identity = (deps.identity || require('./identity.js')).apply({
      app, argv: deps.argv || [], testUserData: test && !test.appData ? test.userData : null, testAppData: test ? test.appData : null,
      version: pkg && pkg.version, log: t => identityLog.push(t),
    });
  } catch (err) { identityLog.push(`identity: failed (${err && err.message || err})`); }

  try {
    if (app.isPackaged) {
      const arg = (deps.argv || []).find(a => typeof a === 'string' && a.startsWith('--user-data-dir='));
      const userData = (boot.identity && boot.identity.userData) || (test ? test.userData : arg ? path.resolve(arg.slice('--user-data-dir='.length)) : app.getPath('userData'));
      dir = up.codeDirOf(userData);
      logFile = path.join(userData, 'update', 'update.log');
      const keys = test ? [test.publicKeyPem] : [deps.publicKeyPem || require('./update-key.js').PUBLIC_KEY_PEM];
      decision = up.codeForStart({
        dir, shippedVersion: pkg.version, electron: deps.electronVersion, keys,
        testOrigin: test ? test.origin : null, shippedTest: !!test,
      });
    }
  } catch (err) {
    decision = { use: false, reason: `the check failed (${err && err.message || err})`, stale: false };
  }
  for (const line of identityLog) { log(line); if (!app.isPackaged) { try { console.log(line); } catch {} } }

  boot.reason = decision.reason || '';
  boot.stale = !!decision.stale;
  if (!decision.use) {
    if (decision.reason && decision.reason !== 'none') log(`running the shipped ${boot.shippedVersion}: the stored code update is not used: ${decision.reason}`);
    return runShipped();
  }

  // ---- the code update
  const { version, file } = decision;
  const proc = deps.proc || process;
  const timers = deps.timers || { setTimeout, clearTimeout };
  boot.code = { version, file };
  boot.version = version;
  let settled = false;
  let watchdog = null;
  const disarm = () => {
    settled = true;
    try { proc.removeListener('uncaughtException', onUncaught); } catch {}
    try { proc.removeListener('exit', onExit); } catch {}
    if (watchdog) { try { timers.clearTimeout(watchdog); } catch {} }
  };
  // It failed before its window loaded: disabled, and the app starts again
  // with the shipped code.
  const fail = why => {
    if (settled) return;
    disarm();
    try { up.disableCode(dir, version, why); } catch {}
    log(`${version} failed to start and is disabled: ${why}; starting again with the shipped ${boot.shippedVersion}`);
    let install = null;
    try { install = up.installKind({ isPackaged: true, execPath: deps.execPath || process.execPath, env: deps.env || process.env }); } catch {}
    Promise.resolve()
      .then(() => up.relaunchApp({ app, install, env: deps.env || process.env, ppid: deps.ppid, args: (deps.argv || []).slice(1), log }))
      .catch(err => log(`could not start again by itself (${err && err.message || err}); the next start runs the shipped code`))
      .finally(() => { try { app.exit(1); } catch {} });
  };
  function onUncaught(err) { fail(`an uncaught error before its window loaded: ${String(err && err.stack || err).split('\n').slice(0, 3).join(' | ')}`); }
  function onExit() {
    if (settled) return;
    settled = true;
    try { up.codeStartAbandoned(dir, version); } catch {}
  }
  boot.loaded = () => {
    if (settled) return;
    disarm();
    try { up.codeStartFinished(dir, version); } catch {}
    log(`${version} started fine (its window loaded)`);
  };
  try {
    proc.on('uncaughtException', onUncaught);
    proc.on('exit', onExit);
    app.once('ready', () => {
      if (settled) return;
      watchdog = timers.setTimeout(() => {
        let windows = 1;
        try { windows = deps.BrowserWindow ? deps.BrowserWindow.getAllWindows().length : 1; } catch {}
        if (!settled && windows === 0) fail(`no window ${Math.round(WATCHDOG_MS / 1000)} s after the app was ready`);
      }, WATCHDOG_MS);
      if (watchdog && watchdog.unref) watchdog.unref();
    });
  } catch {}
  log(`running ${version} from ${path.basename(file)} (shipped ${boot.shippedVersion}, Electron ${deps.electronVersion}, pid ${(deps.proc || process).pid})`);
  try { app.setVersion(version); } catch {}
  try { if (typeof app.setAppPath === 'function') app.setAppPath(file); } catch {}
  try {
    load(path.join(file, 'src', 'main.js'));
  } catch (err) {
    fail(`its code could not be loaded: ${String(err && err.stack || err).split('\n').slice(0, 3).join(' | ')}`);
  }
  return boot;

  function runShipped() {
    boot.code = null;
    boot.version = boot.shippedVersion;
    load(shippedMain);
    return boot;
  }
}

module.exports = { start, WATCHDOG_MS };

// Started as the app (packaged, or run from source with "electron .", where
// Electron's default app loads this file and require.main is not it). The
// tests require it with plain node, which has no Electron.
if (require.main === module || (process.versions.electron && process.type === 'browser')) {
  const electron = require('electron');
  start({
    app: electron.app, BrowserWindow: electron.BrowserWindow, electronVersion: process.versions.electron,
    argv: process.argv, env: process.env, ppid: process.ppid, execPath: process.execPath, proc: process,
    pkg: require('../package.json'), shippedRoot: path.join(__dirname, '..'), load: file => require(file),
  });
}
