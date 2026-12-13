'use strict';
/* The loader update's swap (loader-update.js; docs/loader-updates.md).

     <staged new exe> loader-update-helper.js <job.json>
     (with ELECTRON_RUN_AS_NODE=1 and ELECTRON_NO_ASAR=1: the new exe runs
      this as plain Node, from the staging folder in userData)

   main.js writes this file and the job into userData\loader-update\, starts
   it detached and quits. Windows cannot replace a running exe, so the swap
   happens here, after the app has gone. It needs nothing but Node's own
   modules (it is copied out of the app, which is about to be moved away).

     1. Waits for the old app (job.pid) to exit, at most job.waitMs; if it
        does not, nothing is changed.
     2. Reads both file lists (resources\shipped-files.json of the old app and
        of the staged new one). A new file whose place is taken by a file the
        old list does not name stops the update before anything is changed:
        files that are not the app's own are never moved, replaced or deleted.
     3. Moves the old app's own files (old list only) into
        <app>\_update-backup-<token>\ (same drive: a rename), with retries
        while Windows lets go of them, then removes the old list's folders
        that are left empty.
     4. Copies the new files in (copied, not moved: the staged exe is running
        this). Never over an existing file.
     5. Starts the new exe (job.startArgs: --asciiwraps-updated=<token>) and
        waits, at most job.startMs, for it to write job.markerFile (main.js
        does once it is up). If it exits first, or will not start, that is a
        failure. Still running at the time limit without the marker counts
        as started; the backup is then left for its next start to delete.
     6. Success: the backup is deleted. Failure after step 3 began: the new
        files it copied are deleted, the backup is moved back, and the old exe
        is started (job.restoreArgs: --asciiwraps-update-failed=<token>);
        the backup is never deleted unless every file went back.
   Everything is logged to job.logFile; the outcome goes to job.resultFile
   ({ ok, version, error?, restored? }) for the app to show. */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// The new exe runs this as Node with asar support off; just in case.
process.noAsar = true;

const TOKEN = /^[0-9a-f]{16}$/;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function makeLog(file) {
  return (...parts) => {
    const line = `${new Date().toISOString()} ${parts.join(' ')}\n`;
    try { fs.appendFileSync(file, line); } catch {}
  };
}

// A shipped-files.json entry: relative, "/", no empty, "." or ".." parts,
// nothing Windows would read differently.
function entryProblem(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 400) return 'not a name';
  if (/[\\:\x00-\x1f<>"|?*]/.test(rel) || rel.startsWith('/')) return 'not a plain relative name';
  if (rel.split('/').some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p))) return 'not a plain relative name';
  return null;
}
function readList(file, appName) {
  const list = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  if (!list || list.version !== 1 || list.app !== appName || !Array.isArray(list.files) || !Array.isArray(list.dirs)) throw new Error(`${file} is not ${appName}'s file list`);
  for (const rel of [...list.files, ...list.dirs]) {
    const why = entryProblem(rel);
    if (why) throw new Error(`${file} lists "${String(rel).slice(0, 80)}": ${why}`);
    if (rel.split('/')[0].toLowerCase().startsWith('_update-backup-')) throw new Error(`${file} lists "${rel}", a name the updater keeps for itself`);
  }
  const depth = r => r.split('/').length;
  return { files: [...new Set(list.files)], dirs: [...new Set(list.dirs)].sort((a, b) => depth(b) - depth(a)) };
}
const at = (root, rel) => path.join(root, ...rel.split('/'));
const exists = p => { try { fs.lstatSync(p); return true; } catch { return false; } };
const isFile = p => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };

// fn(), again while Windows still holds the file (an exiting process, a
// virus scanner): about 30 s in all.
async function retry(fn, what, log, tries = 60) {
  for (let i = 1; ; i++) {
    try { return fn(); } catch (err) {
      if (i >= tries || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'EMFILE'].includes(err.code)) throw err;
      if (i === 1 || i % 10 === 0) log(`  ${what}: ${err.code}, trying again`);
      await sleep(500);
    }
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

async function run(job) {
  const log = makeLog(job.logFile);
  const result = { ok: false, version: job.version, from: job.from };
  const finish = extra => {
    Object.assign(result, extra);
    try { fs.writeFileSync(job.resultFile, JSON.stringify(result, null, 2)); } catch {}
    log(result.ok ? 'done' : `not updated: ${result.error}`);
    return result;
  };
  log(`update ${job.from} -> ${job.version}: helper pid ${process.pid}, waiting for the app (pid ${job.pid})`);

  // The job must name what it is about to touch exactly.
  if (!TOKEN.test(job.token) || !path.isAbsolute(job.appDir) || !path.isAbsolute(job.stageDir)
    || path.dirname(job.backupDir) !== job.appDir || path.basename(job.backupDir) !== '_update-backup-' + job.token
    || !job.exeName || job.exeName.includes('/') || job.exeName.includes('\\')) return finish({ error: 'the job file is not usable' });

  // 1. The old app must be gone.
  const until = Date.now() + (job.waitMs || 120000);
  while (alive(job.pid)) {
    if (Date.now() > until) return finish({ error: 'the app did not close, so nothing was changed' });
    await sleep(250);
  }
  await sleep(job.settleMs === undefined ? 1500 : job.settleMs);   // its child processes go with it
  log('the app has closed');

  // 2. Both lists, and nothing of anyone else's in the way.
  let oldList, newList;
  try {
    oldList = readList(at(job.appDir, 'resources/shipped-files.json'), job.appName);
    newList = readList(at(job.stageDir, 'resources/shipped-files.json'), job.appName);
  } catch (err) { return finish({ error: `the file lists could not be read (${err.message}); nothing was changed` }); }
  if (!newList.files.includes(job.exeName)) return finish({ error: 'the new version has no exe; nothing was changed' });
  const oldFiles = new Set(oldList.files.map(f => f.toLowerCase()));
  const oldDirs = new Set(oldList.dirs.map(f => f.toLowerCase()));
  for (const rel of newList.files) {
    if (!isFile(at(job.stageDir, rel))) return finish({ error: `the new version's ${rel} is missing; nothing was changed` });
    if (!oldFiles.has(rel.toLowerCase()) && exists(at(job.appDir, rel))) return finish({ error: `${rel} is in the app's folder but is not one of its files; nothing was changed` });
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      const p = at(job.appDir, d);
      if (exists(p) && !fs.lstatSync(p).isDirectory() && !oldFiles.has(d.toLowerCase())) return finish({ error: `${d} is in the app's folder but is not one of its files; nothing was changed` });
    }
  }
  if (exists(job.backupDir)) return finish({ error: 'a backup folder of this update is there already; nothing was changed' });

  const moved = [];          // old files now in the backup
  const copied = [];         // new files copied in
  const madeDirs = [];       // folders made for them
  let child = null;
  try {
    // 3. The old files into the backup.
    fs.mkdirSync(job.backupDir);
    for (const rel of oldList.files) {
      const from = at(job.appDir, rel);
      if (!isFile(from)) continue;
      const to = at(job.backupDir, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      await retry(() => fs.renameSync(from, to), 'moving ' + rel, log);
      moved.push(rel);
    }
    log(`moved ${moved.length} old files to ${job.backupDir}`);
    for (const rel of oldList.dirs) {
      try { fs.rmdirSync(at(job.appDir, rel)); } catch {}   // only when empty
    }

    // 4. The new files in.
    for (const rel of [...newList.dirs].reverse()) {
      const p = at(job.appDir, rel);
      if (!exists(p)) { fs.mkdirSync(p, { recursive: true }); madeDirs.push(rel); }
    }
    for (const rel of newList.files) {
      const to = at(job.appDir, rel);
      const parent = path.dirname(to);
      if (!exists(parent)) {
        fs.mkdirSync(parent, { recursive: true });
        madeDirs.push(path.relative(job.appDir, parent).split(path.sep).join('/'));
      }
      await retry(() => fs.copyFileSync(at(job.stageDir, rel), to, fs.constants.COPYFILE_EXCL), 'copying ' + rel, log);
      copied.push(rel);
      if (fs.statSync(to).size !== fs.statSync(at(job.stageDir, rel)).size) throw new Error(`${rel} was not copied whole`);
    }
    log(`copied ${copied.length} new files`);

    // 5. The new version must start.
    try { fs.rmSync(job.markerFile, { force: true }); } catch {}
    const exe = at(job.appDir, job.exeName);
    const [command, args] = job.launcher ? [job.launcher, [exe, ...(job.startArgs || [])]] : [exe, job.startArgs || []];
    let exited = null;
    child = spawn(command, args, { cwd: job.appDir, detached: true, stdio: 'ignore', env: cleanEnv() });
    child.on('exit', code => { exited = code === null ? 'was stopped' : `exited with code ${code}`; });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    log(`started the new version (pid ${child.pid})`);
    const deadline = Date.now() + (job.startMs || 90000);
    for (;;) {
      if (exists(job.markerFile)) { log('the new version says it has started'); break; }
      if (exited) throw new Error(`the new version ${exited} before it had started`);
      if (Date.now() > deadline) { log('the new version is still running but has not said it started; leaving it running, the backup is kept'); result.keptBackup = true; break; }
      await sleep(250);
    }
    child.unref();
  } catch (err) {
    log(`FAILED: ${err && err.stack || err}`);
    log('putting the old version back');
    if (child && child.exitCode === null) { try { child.kill(); } catch {} await sleep(1500); }
    let restored = true;
    for (const rel of copied.reverse()) {
      try { await retry(() => fs.rmSync(at(job.appDir, rel), { force: true }), 'removing ' + rel, log); }
      catch (e) { restored = false; log(`  could not remove the new ${rel}: ${e.message}`); }
    }
    for (const rel of madeDirs.reverse()) { try { fs.rmdirSync(at(job.appDir, rel)); } catch {} }
    for (const rel of [...oldList.dirs].reverse()) { try { fs.mkdirSync(at(job.appDir, rel), { recursive: true }); } catch {} }
    for (const rel of moved) {
      const to = at(job.appDir, rel);
      try {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        await retry(() => fs.renameSync(at(job.backupDir, rel), to), 'moving back ' + rel, log);
      } catch (e) { restored = false; log(`  could not move back ${rel}: ${e.message}`); }
    }
    if (restored) {
      try { fs.rmSync(job.backupDir, { recursive: true, force: true }); } catch {}
      log('the old version is back');
    } else log(`SOME FILES COULD NOT BE PUT BACK: they are still in ${job.backupDir}`);
    try {
      const exe = at(job.appDir, job.exeName);
      const [command, args] = job.launcher ? [job.launcher, [exe, ...(job.restoreArgs || [])]] : [exe, job.restoreArgs || []];
      const old = spawn(command, args, { cwd: job.appDir, detached: true, stdio: 'ignore', env: cleanEnv() });
      old.on('error', e => log(`could not start the old version: ${e.message}`));
      old.unref();
      log('started the old version');
    } catch (e) { log(`could not start the old version: ${e.message}`); }
    return finish({ error: String(err && err.message || err).slice(0, 300), restored });
  }

  // 6. Done: the backup goes (or waits for the next start).
  if (!result.keptBackup) {
    try { await retry(() => fs.rmSync(job.backupDir, { recursive: true, force: true }), 'deleting the backup', log, 20); log('deleted the backup'); }
    catch (err) { log(`the backup could not be deleted now (${err.message}); the app deletes it at its next start`); }
  }
  return finish({ ok: true });
}

// The app is started without the helper's own Node switches.
function cleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ASAR;
  return env;
}

if (require.main === module) {
  let job;
  try { job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); }
  catch { process.exit(2); }
  run(job).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1));
}

module.exports = { run, readList, entryProblem };
