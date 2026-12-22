'use strict';
/* The launcher's Uninstall button.

   1. Works out what to delete (uninstall-plan.js: every path is checked,
      anything doubtful is dropped, and if the data folder or the program
      fails the check nothing is deleted at all).
   2. Asks, listing exactly that. Cancel is the default; nothing happens
      without "Uninstall".
      An installed copy (the Setup exe) is removed by its own NSIS
      uninstaller, which the .bat runs.
   3. Writes %TEMP%\asciiwraps-uninstall-<random>.bat and starts it in a
      visible console. It waits for this app to exit, deletes the program
      (the single exe, or exactly the files the zip shipped, then their
      folders and the app folder only if they are empty) and the data
      folder, and deletes itself last.
   4. Removes the asciiwraps: link handler (share-receive.js) if it points
      at this copy, closes the other windows, clears the browser storage, deletes the
      app's own files in the data folder (whatever Chromium still holds is
      left for the .bat) and quits.

   ASCIIWRAPS_UNINSTALL_DRY_RUN=1 stops after writing the .bat: it is not
   started and nothing is deleted. The .bat's path is shown, to read it. */
const { app, dialog, session, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { planUninstall, confirmText, buildBat, basicProblem, isInside, APP_NAME } = require('./uninstall-plan.js');
const { DISPLAY_NAME } = require('./app-name.js');
const testBuild = require('./test-build.js');

// The app's own files and folders in userData (see paths.js, main.js,
// migrate.js, scriptmods.js, mods.js). Mods and mods.json are in mods\;
// scriptmods\ and scriptmods.json are where older versions kept them (left
// only if moving them failed).
const OWN_DATA = ['themes', 'mods', 'sounds', 'scriptmods', 'recolor-cache',
  'settings.json', 'scriptmods.json', 'migration.json', 'share-inbox.json'];

const log = (...a) => console.log('uninstall:', ...a);

function box(parent, options) {
  const answer = testBuild.boxAnswer(testBuild.current(), options);
  if (answer) { log('test build: box', JSON.stringify(options.message), 'answered', answer.response); return Promise.resolve(answer); }
  return parent && !parent.isDestroyed() ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
}
const errorBox = (parent, message, detail) => box(parent, {
  type: 'error', title: DISPLAY_NAME, message, detail, buttons: ['OK'], noLink: true,
});

function userDataFlag() {
  const arg = process.argv.find(a => a.startsWith('--user-data-dir='));
  return arg ? path.resolve(arg.slice('--user-data-dir='.length)) : null;
}

function makePlan() {
  const extraPaths = [];
  for (const name of ['crashDumps', 'logs', 'sessionData']) {
    try { extraPaths.push(app.getPath(name)); } catch {}
  }
  const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  return planUninstall({
    env: process.env,
    homedir: os.homedir(),
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    portableExe: process.env.PORTABLE_EXECUTABLE_FILE || null,
    resourcesPath: process.resourcesPath,
    userData: app.getPath('userData'),
    userDataFlag: userDataFlag(),
    extraPaths,
    appName: APP_NAME,
    isFile,
    isDir,
    readText: p => fs.readFileSync(p, 'utf8'),
    realpath: p => fs.realpathSync.native(p),
  });
}

const withTimeout = (promise, ms) => Promise.race([
  Promise.resolve(promise).catch(err => log('step failed:', err && err.message)),
  new Promise(resolve => setTimeout(resolve, ms)),
]);

function writeBat(text, dry) {
  const dir = os.tmpdir();
  const name = 'asciiwraps-uninstall-' + (dry ? 'dryrun-' : '') + crypto.randomBytes(8).toString('hex') + '.bat';
  const file = path.join(dir, name);
  // The .bat's own path is never deleted by name (it uses %~f0), but it is
  // put on a command line, so it must be quotable.
  const problem = basicProblem(file, { protected: [] });
  if (problem) throw new Error('the temporary folder (' + dir + ') cannot be used: ' + problem);
  fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' });
  return file;
}

// Starts the .bat in its own visible console window. Quoted by hand
// (windowsVerbatimArguments): start's first quoted argument is the
// window title, and cmd /c ""<bat>"" keeps a path with spaces whole.
function startBat(file) {
  const line = `/d /c start "${DISPLAY_NAME} uninstall" cmd.exe /d /c ""${file}""`;
  const child = spawn('cmd.exe', [line], {
    detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true,
  });
  child.on('error', err => log('could not start the .bat:', err.message));
  child.unref();
}

async function removeOwnData(userData) {
  for (const name of OWN_DATA) {
    const target = path.join(userData, name);
    if (!isInside(userData, target)) continue;
    try { await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }); }
    catch (err) { log('left for the .bat:', target, '(' + err.code + ')'); }
  }
}

let running = false;

// beforeWipe: run before this profile's logins are cleared (main.js).
async function start(parent, { beforeWipe = null } = {}) {
  if (running) return;
  running = true;
  try { await run(parent, beforeWipe); } finally { running = false; }
}

async function run(parent, beforeWipe) {
  if (process.platform !== 'win32') {
    await errorBox(parent, 'Uninstall works on Windows only.', '');
    return;
  }
  const result = makePlan();
  for (const d of result.dropped) log('skipped', d.path, '-', d.reason);
  if (!result.ok) {
    log('refused:', result.error);
    await errorBox(parent, DISPLAY_NAME + " can't be uninstalled automatically.",
      result.error + '\n\nNothing was deleted.');
    return;
  }
  const plan = result.plan;
  const dry = process.env.ASCIIWRAPS_UNINSTALL_DRY_RUN === '1';
  const text = confirmText(plan);
  const { response } = await box(parent, {
    type: 'warning',
    title: DISPLAY_NAME,
    message: text.message,
    detail: text.detail + (dry ? '\n\n(Dry run: the .bat is written but not started, and nothing is deleted.)' : ''),
    buttons: ['Uninstall', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) { log('cancelled'); return; }

  let bat;
  try {
    bat = writeBat(buildBat(plan, process.pid), dry);
  } catch (err) {
    await errorBox(parent, 'Could not start the uninstall.', String(err && err.message || err) + '\n\nNothing was deleted.');
    return;
  }
  log('wrote', bat);
  if (dry) {
    await box(parent, { type: 'info', title: DISPLAY_NAME, message: 'Dry run: nothing was deleted.', detail: 'The .bat is here:\n' + bat, buttons: ['OK'], noLink: true });
    return;
  }

  // The .bat waits for this process to exit before it deletes anything.
  try {
    // A test build does not start it (its console could show outside the test's hidden desktop): the test runs it.
    if (testBuild.current()) log('test build: the .bat is not started:', bat);
    else startBat(bat);
  } catch (err) {
    try { fs.unlinkSync(bat); } catch {}
    await errorBox(parent, 'Could not start the uninstall.', String(err && err.message || err) + '\n\nNothing was deleted.');
    return;
  }

  // Share links (asciiwraps://) no longer open this app.
  try { if (require('./share-receive.js').unregisterProtocol()) log('removed the asciiwraps: link handler'); }
  catch (err) { log('could not remove the asciiwraps: link handler:', err.message); }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win !== parent && !win.isDestroyed()) win.destroy();
  }
  const ses = session.defaultSession;
  if (beforeWipe) await withTimeout(Promise.resolve().then(beforeWipe).catch(err => log('before the wipe:', err.message)), 10000);
  await withTimeout(ses.clearStorageData(), 10000);
  await withTimeout(ses.clearCache(), 10000);
  await withTimeout(removeOwnData(plan.userData), 15000);
  log('quitting; the .bat finishes the rest');
  app.exit(0);
}

module.exports = { start };
