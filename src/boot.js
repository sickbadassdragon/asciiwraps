'use strict';
/* The app's entry point (package.json "main"). It decides which code runs:
   the code this copy was installed with (the "shipped" code: this file's
   own app.asar), or a newer code update stored in the player's profile
   (userData\loader-update\code\, put there by the updater: loader-update.js,
   "code updates"; docs/app/updates.md). Then it loads src/main.js from there.

   A code update runs only when loader-update.codeForStart says so: the
   signed list kept with it still verifies with the key this shipped copy
   trusts, it names exactly that file (size, sha256, checked again now) and
   exactly this Electron, its version is higher than the shipped one, and the
   start guard has not disabled it. Anything else (no update, a file changed
   by another program, a broken record, garbage) runs the shipped code.
   Nothing here may throw: every step falls back to the shipped code.

   The start guard, while a code update starts (until main.js calls
   global.asciiwrapsBoot.loaded(), once the launcher is up and has read the
   app's state):
   - an uncaught exception, or no window at all a minute after the app is
     ready: that version is disabled at once and the app starts again with
     the shipped code;
   - a clean quit before that (the player closed it early, or a second start
     handed over to the running app), or a start by a share link alone
     (main.js calls skip(): it opens no window), takes this start back, so it
     is never counted as a failed one;
   - a start that never finished (killed, or a native crash) stays counted;
     at GUARD_LIMIT (2) in a row, the next start disables that version.
   A disabled version never runs and is not offered as a code update again.

   main.js reads global.asciiwrapsBoot: { shippedVersion, version, code,
   reason, stale, loaded(), skip() }. A code update replaces none of this
   file, so what main.js may ask of it can only be added to by a full update.
   Run from source, no code update is checked. */
const path = require('path');

const WATCHDOG_MS = 60 * 1000;

// deps (injected so scripts/loader-update-tests.js can run this with plain
// node): app, BrowserWindow, electronVersion, argv, proc (process), pkg (the
// shipped package.json), shippedRoot (the shipped app folder), load(file)
// (require), update (loader-update.js), publicKeyPem (the official key),
// timers ({ setTimeout, clearTimeout }), now () -> Date, env, ppid, spawn
// (starting a portable copy again)
function start(deps) {
  const { app, pkg, shippedRoot, load } = deps;
  const boot = {
    shippedVersion: pkg && pkg.version, version: pkg && pkg.version,
    code: null, reason: '', stale: false, loaded() {}, skip() {},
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

  try {
    if (app.isPackaged) {
      // A test build (the shipped package.json only): its own profile and
      // test key. Settings that are there but not usable stop it right here.
      const test = require('./test-build.js').read(pkg);
      if (test) app.setPath('userData', test.userData);
      try {
        up = deps.update || require('./loader-update.js');
        const arg = (deps.argv || []).find(a => typeof a === 'string' && a.startsWith('--user-data-dir='));
        const userData = test ? test.userData : arg ? path.resolve(arg.slice('--user-data-dir='.length)) : app.getPath('userData');
        dir = up.codeDirOf(userData);
        logFile = path.join(userData, 'loader-update', 'update.log');
        const keys = test ? [test.publicKeyPem] : [deps.publicKeyPem || require('./mod-signing-key.js').PUBLIC_KEY_PEM];
        decision = up.codeForStart({
          dir, shippedVersion: pkg.version, channel: up.channelOf(pkg), electron: deps.electronVersion, keys, shippedTest: !!test,
        });
      } catch (err) {
        decision = { use: false, reason: `the check failed (${err && err.message || err})`, stale: false };
      }
    }
  } catch (err) {
    if (pkg && pkg.asciiwrapsUpdateTest !== undefined) throw err;
    decision = { use: false, reason: `the check failed (${err && err.message || err})`, stale: false };
  }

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
  // It failed before it was up: disabled, and the app starts again with the
  // shipped code.
  const fail = why => {
    if (settled) return;
    disarm();
    try { up.disableCode(dir, version, why); } catch {}
    log(`${version} failed to start and is disabled: ${why}; starting again with the shipped ${boot.shippedVersion}`);
    const gaveUp = err => log(`could not start again by itself (${err && err.message || err}); the next start runs the shipped code`);
    const exit = () => { try { app.exit(1); } catch {} };
    const args = (deps.argv || []).slice(1);
    // A portable copy starts its saved exe again (a waiter), never app.relaunch() from the unpacked folder.
    let portable = null;
    try { portable = up.portableFileOf(deps.env || process.env); } catch {}
    if (portable) {
      up.relaunchApp({ app, portable, env: deps.env || process.env, ppid: deps.ppid, args, spawn: deps.spawn, log }).catch(gaveUp).finally(exit);
      return;
    }
    try { app.relaunch({ args }); } catch (err) { gaveUp(err); }
    exit();
  };
  function onUncaught(err) { fail(`an uncaught error before it was up: ${String(err && err.stack || err).split('\n').slice(0, 3).join(' | ')}`); }
  function onExit() {
    if (settled) return;
    settled = true;
    try { up.codeStartAbandoned(dir, version); } catch {}
  }
  boot.loaded = () => {
    if (settled) return;
    disarm();
    try { up.codeStartFinished(dir, version); } catch {}
    log(`${version} started fine (the launcher is up)`);
  };
  boot.skip = () => {
    if (settled) return;
    onExit();
    disarm();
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
  log(`running ${version} from ${path.basename(file)} (shipped ${boot.shippedVersion}, Electron ${deps.electronVersion}, pid ${proc.pid})`);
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
    argv: process.argv, proc: process,
    pkg: require('../package.json'), shippedRoot: path.join(__dirname, '..'), load: file => require(file),
  });
}
