'use strict';
/* The uninstaller's plan: what it may delete, the safety check every path
   must pass (checkTarget), the confirm text and the .bat that finishes the
   job after the app has quit. No Electron here: uninstall.js gathers the
   real paths and the file system answers, and scripts/uninstall-tests.js
   drives this with fake ones.

   A path may be deleted only when it is
     - absolute (C:\... or \\server\share\...), already normalized, with no
       "." or ".." parts, and none of  " % ! ^ & | < > * ?  or control
       characters (the .bat quotes every path, so these could break out)
     - not a drive root or a network share root
     - not one of, and not a folder that holds one of, the protected
       folders: the home folder and its Desktop, Documents, Downloads (and
       the like), AppData, %APPDATA%, %LOCALAPPDATA%, %TEMP%, %SystemRoot%,
       Program Files, ProgramData, Public
     - one of the known locations:
         userData   its last folder is "Asciilands Desktop", or it is
                    exactly the folder given with --user-data-dir
         exe        the running exe (zip build) or PORTABLE_EXECUTABLE_FILE
                    (single exe): ends in .exe and is a file
         shipped    an entry of resources\shipped-files.json, a relative
                    path that stays inside the exe's folder
         extra      another Electron folder (crashDumps, logs...) outside
                    userData whose last folder is "Asciilands Desktop";
                    never when --user-data-dir was given
   Anything else is dropped (and logged by the caller). If userData or, in a
   packaged app, the exe fails, nothing is deleted at all.

   An installed copy (the Setup exe: its uninstaller sits beside the exe) is
   removed by that uninstaller, which also takes the shortcuts and the
   Settings > Apps entry, and deletes the whole install folder; so the folder
   must pass too, or nothing is deleted. */
const path = require('path').win32;
const { DISPLAY_NAME } = require('./app-name.js');

const APP_NAME = 'Asciilands Desktop';      // the internal name: the folders and files it may delete
const UNINSTALLER_NAME = `Uninstall ${APP_NAME}.exe`;
const BAD_CHARS = /["%!^&|<>*?\u0000-\u001f\u007f\u2028\u2029]/;

const lower = p => p.toLowerCase();
const trimSep = p => (/^[A-Za-z]:\\$/.test(p) ? p : p.replace(/\\+$/, ''));
const same = (a, b) => lower(trimSep(a)) === lower(trimSep(b));
// child is strictly inside parent.
function isInside(parent, child) {
  const p = lower(trimSep(parent));
  const c = lower(trimSep(child));
  const prefix = p.endsWith('\\') ? p : p + '\\';
  return c.length > prefix.length && c.startsWith(prefix);
}
const lastSegment = p => trimSep(p).split('\\').pop();

// The protected folders, from the environment and the home folder.
// realpath (optional) adds each one's real form too (8.3 names, links).
function protectedFolders({ env = {}, homedir = '', realpath = null } = {}) {
  const out = [];
  const add = p => {
    if (typeof p !== 'string' || !p.trim()) return;
    if (!path.isAbsolute(p)) return;
    const n = trimSep(path.normalize(p));
    if (!out.some(q => same(q, n))) out.push(n);
    if (realpath) {
      try {
        const r = realpath(n);
        if (r && path.isAbsolute(r) && !out.some(q => same(q, r))) out.push(trimSep(path.normalize(r)));
      } catch {}
    }
  };
  const get = name => {
    const key = Object.keys(env).find(k => k.toLowerCase() === name.toLowerCase());
    return key ? env[key] : undefined;
  };
  const homes = [homedir, get('USERPROFILE')];
  const hd = get('HOMEDRIVE'); const hp = get('HOMEPATH');
  if (hd && hp) homes.push(hd + hp);
  for (const h of homes) {
    add(h);
    if (typeof h === 'string' && path.isAbsolute(h)) {
      for (const sub of ['Desktop', 'Documents', 'Downloads', 'Music', 'Pictures', 'Videos',
        'Saved Games', 'OneDrive', 'Favorites', 'Links', 'Contacts', 'Searches',
        'AppData', 'AppData\\Roaming', 'AppData\\Local', 'AppData\\LocalLow', 'AppData\\Local\\Temp']) {
        add(path.join(h, sub));
      }
    }
  }
  for (const name of ['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'windir',
    'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles',
    'CommonProgramFiles(x86)', 'ProgramData', 'ALLUSERSPROFILE', 'PUBLIC', 'OneDrive',
    'OneDriveConsumer', 'OneDriveCommercial', 'SystemDrive']) {
    add(get(name));
  }
  const sd = get('SystemDrive');
  if (sd && /^[A-Za-z]:$/.test(sd)) {
    for (const sub of ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', 'Users']) add(sd + '\\' + sub);
  }
  return out;
}

// The rules every path must pass, whatever it is. Returns a reason, or null.
function basicProblem(p, ctx) {
  if (typeof p !== 'string' || !p) return 'not a path';
  if (p.length > 1000) return 'path too long';
  if (BAD_CHARS.test(p)) return 'has a character the .bat cannot quote safely';
  if (p.startsWith('\\\\?\\') || p.startsWith('\\\\.\\') || p.startsWith('//')) return 'device or long-path prefix';
  if (p.includes('/')) return 'not normalized (forward slash)';
  const drive = /^[A-Za-z]:\\/.test(p);
  const unc = /^\\\\[^\\]+\\[^\\]+/.test(p);
  if (!drive && !unc) return 'not absolute';
  // A colon anywhere but the drive letter: an alternate data stream.
  if (p.slice(drive ? 2 : 0).includes(':')) return 'has a colon';
  const parts = p.slice(drive ? 3 : 2).split('\\');
  if (parts.some(s => s === '.' || s === '..')) return 'has . or .. in it';
  if (parts.slice(0, -1).some(s => s === '')) return 'not normalized (empty part)';
  if (parts.some(s => /[ .]$/.test(s) && s !== '')) return 'a part ends in a space or a dot';
  if (path.normalize(p) !== p && path.normalize(p) !== p + '\\') return 'not normalized';
  if (/^[A-Za-z]:\\?$/.test(p)) return 'is a drive root';
  if (unc && /^\\\\[^\\]+\\[^\\]+\\?$/.test(p)) return 'is a network share root';
  for (const f of (ctx && ctx.protected) || []) {
    if (same(f, p)) return 'is a protected folder (' + f + ')';
    if (isInside(p, f)) return 'holds a protected folder (' + f + ')';
  }
  return null;
}

/* checkTarget(p, kind, ctx): { ok: true, path } or { ok: false, path, reason }.
   kind: 'userData' | 'exe' | 'shipped' | 'appDir' | 'extra'.
   ctx: { protected: [...], appName, userDataFlag, userData, appDir, isFile, isDir } */
function checkTarget(p, kind, ctx = {}) {
  const fail = reason => ({ ok: false, path: p, kind, reason });
  const basic = basicProblem(p, ctx);
  if (basic) return fail(basic);
  const p2 = trimSep(p);
  const appName = ctx.appName || APP_NAME;
  switch (kind) {
    case 'userData': {
      const named = lower(lastSegment(p2)) === lower(appName);
      const flagged = typeof ctx.userDataFlag === 'string' && ctx.userDataFlag && same(ctx.userDataFlag, p2);
      if (!named && !flagged) return fail('the data folder is not named "' + appName + '" and was not given with --user-data-dir');
      if (ctx.appDir && (same(p2, ctx.appDir) || isInside(p2, ctx.appDir))) return fail('the data folder holds the program folder');
      if (ctx.exe && isInside(p2, ctx.exe)) return fail('the data folder holds the program');
      return { ok: true, path: p2, kind };
    }
    case 'exe':
      if (!/\.exe$/i.test(p2)) return fail('not an .exe');
      if (ctx.isFile && !ctx.isFile(p2)) return fail('no such file');
      return { ok: true, path: p2, kind };
    case 'appDir':
      if (ctx.isDir && !ctx.isDir(p2)) return fail('no such folder');
      return { ok: true, path: p2, kind };
    case 'shipped':
      if (!ctx.appDir || !isInside(ctx.appDir, p2)) return fail('outside the program folder');
      return { ok: true, path: p2, kind };
    case 'extra':
      if (ctx.userDataFlag) return fail('not with --user-data-dir');
      if (lower(lastSegment(p2)) !== lower(appName)) return fail('not named "' + appName + '"');
      if (ctx.userData && (same(ctx.userData, p2) || isInside(ctx.userData, p2) || isInside(p2, ctx.userData))) return fail('inside, or holding, the data folder');
      if (ctx.appDir && (same(p2, ctx.appDir) || isInside(p2, ctx.appDir) || isInside(ctx.appDir, p2))) return fail('inside, or holding, the program folder');
      if (ctx.isDir && !ctx.isDir(p2)) return fail('no such folder');
      return { ok: true, path: p2, kind };
    default:
      return fail('unknown kind');
  }
}

// A shipped-files.json entry: relative, "/"-separated, no "." or "..".
function shippedEntryProblem(rel) {
  if (typeof rel !== 'string' || !rel) return 'not a string';
  if (rel.includes('\\')) return 'has a backslash';
  if (rel.includes(':')) return 'has a colon';
  if (rel.startsWith('/')) return 'absolute';
  const parts = rel.split('/');
  if (parts.some(s => s === '' || s === '.' || s === '..')) return 'has an empty, . or .. part';
  return null;
}

// Reads shipped-files.json's text. Returns { files, dirs, dropped } with
// absolute, checked paths, or { error }.
function readShipped(text, appDir, ctx) {
  let list;
  try { list = JSON.parse(text); } catch { return { error: 'shipped-files.json is not valid JSON' }; }
  if (!list || typeof list !== 'object' || list.version !== 1) return { error: 'shipped-files.json has an unknown version' };
  if (list.app !== (ctx.appName || APP_NAME)) return { error: 'shipped-files.json belongs to another app' };
  if (!Array.isArray(list.files) || !Array.isArray(list.dirs)) return { error: 'shipped-files.json has no file list' };
  const dropped = [];
  const take = arr => {
    const out = [];
    for (const rel of arr) {
      const problem = shippedEntryProblem(rel);
      if (problem) { dropped.push({ path: String(rel), kind: 'shipped', reason: problem }); continue; }
      const full = path.join(appDir, ...rel.split('/'));
      const r = checkTarget(full, 'shipped', { ...ctx, appDir });
      if (!r.ok) { dropped.push(r); continue; }
      if (!out.some(q => same(q, r.path))) out.push(r.path);
    }
    return out;
  };
  const files = take(list.files);
  const depth = p => p.split('\\').length;
  // Deepest first, whatever order the file gave.
  const dirs = take(list.dirs).sort((a, b) => depth(b) - depth(a));
  return { files, dirs, dropped };
}

/* planUninstall(input) -> { ok, plan, dropped, error }
   input: {
     env, homedir, isPackaged, execPath, portableExe (PORTABLE_EXECUTABLE_FILE),
     resourcesPath, userData, userDataFlag, extraPaths: [paths],
     appName, isFile(p), isDir(p), readText(p), realpath(p) (all optional but isFile/isDir/readText)
   }
   plan: { mode: 'exe' | 'installer' | 'zip' | 'source', userData, exe, appDir, files, dirs, extraDirs,
           uninstaller (installer mode) } */
function planUninstall(input) {
  const appName = input.appName || APP_NAME;
  const realpath = input.realpath || null;
  const ctx = {
    appName,
    protected: protectedFolders({ env: input.env || {}, homedir: input.homedir || '', realpath }),
    userDataFlag: input.userDataFlag ? trimSep(path.normalize(input.userDataFlag)) : null,
    isFile: input.isFile,
    isDir: input.isDir,
  };
  const dropped = [];
  const abort = error => ({ ok: false, error, dropped });
  // A path that is (or runs through) a link or an 8.3 name must match its real form.
  const realMatches = p => {
    if (!realpath) return true;
    try { return same(realpath(p), p); } catch { return true; }
  };

  // The program.
  let mode = 'source';
  let exe = null, appDir = null, files = [], dirs = [], uninstaller = null, programDir = null;
  if (input.isPackaged && input.portableExe) {
    mode = 'exe';
    const r = checkTarget(input.portableExe, 'exe', ctx);
    if (!r.ok) return abort('The program (' + input.portableExe + ') cannot be uninstalled safely: ' + r.reason + '.');
    if (!realMatches(r.path)) return abort('The program (' + r.path + ') is reached through a link.');
    exe = r.path;
  } else if (input.isPackaged) {
    mode = 'zip';
    const r = checkTarget(input.execPath, 'exe', ctx);
    if (!r.ok) return abort('The program (' + input.execPath + ') cannot be uninstalled safely: ' + r.reason + '.');
    if (!realMatches(r.path)) return abort('The program (' + r.path + ') is reached through a link.');
    exe = r.path;
    const dir = programDir = path.dirname(exe);
    // The folder itself must pass the basic rules to be named in the .bat at
    // all; the files are checked one by one inside it.
    const basic = basicProblem(dir, { protected: [] });
    if (basic) return abort('The program folder (' + dir + ') cannot be uninstalled safely: ' + basic + '.');
    if (!realMatches(dir)) return abort('The program folder (' + dir + ') is reached through a link.');
    const res = input.resourcesPath;
    if (typeof res !== 'string' || !isInside(dir, res)) return abort('The resources folder is not inside the program folder.');
    let text;
    try { text = input.readText(path.join(res, 'shipped-files.json')); } catch { text = null; }
    if (typeof text !== 'string') return abort('The list of the program\'s files (resources\\shipped-files.json) is missing.');
    const shipped = readShipped(text, dir, ctx);
    if (shipped.error) return abort(shipped.error + '.');
    dropped.push(...shipped.dropped);
    if (!shipped.files.some(f => same(f, exe))) return abort('shipped-files.json does not list the running program.');
    files = shipped.files;
    dirs = shipped.dirs;
    // The folder: removed at the end only if it is empty, and never a
    // protected one.
    const d = checkTarget(dir, 'appDir', ctx);
    if (d.ok) appDir = d.path; else dropped.push(d);
    const own = path.join(dir, UNINSTALLER_NAME);
    if (input.isFile(own)) {
      mode = 'installer';
      // Its uninstaller deletes the folder whole, so a doubtful one stops here.
      if (!d.ok) return abort('The install folder (' + dir + ') cannot be uninstalled safely: ' + d.reason + '.');
      const u = checkTarget(own, 'shipped', { ...ctx, appDir: dir });
      if (!u.ok || !realMatches(u.path)) return abort('The uninstaller (' + own + ') cannot be used safely.');
      uninstaller = u.path;
      files = [];
      dirs = [];
    }
  }

  // The data folder.
  const u = checkTarget(input.userData, 'userData', { ...ctx, appDir: programDir, exe });
  if (!u.ok) return abort('The data folder (' + input.userData + ') cannot be uninstalled safely: ' + u.reason + '.');
  if (!realMatches(u.path)) return abort('The data folder (' + u.path + ') is reached through a link.');
  const userData = u.path;

  // Other Electron folders, only when separate and named after the app.
  const extraDirs = [];
  for (const p of input.extraPaths || []) {
    if (!p) continue;
    // Electron's folders usually live inside userData: nothing to add.
    if (typeof p === 'string' && (same(p, userData) || isInside(userData, p))) continue;
    const r = checkTarget(p, 'extra', { ...ctx, userData, appDir: programDir });
    if (!r.ok) { dropped.push(r); continue; }
    if (!realMatches(r.path)) { dropped.push({ ...r, ok: false, reason: 'reached through a link' }); continue; }
    if (!extraDirs.some(q => same(q, r.path))) extraDirs.push(r.path);
  }

  return { ok: true, plan: { mode, userData, exe, appDir, files, dirs, extraDirs, ...(uninstaller ? { uninstaller } : {}) }, dropped };
}

// The confirm dialog's text.
function confirmText(plan) {
  const lines = [
    'This deletes:',
    '',
    '- The data folder:',
    '   ' + plan.userData,
    '   (installed themes, mods, sound packs, script mods, settings, logins and caches)',
  ];
  for (const d of plan.extraDirs || []) lines.push('', '- Another folder of the app:', '   ' + d);
  lines.push('');
  if (plan.mode === 'exe') {
    lines.push('- The program:', '   ' + plan.exe);
  } else if (plan.mode === 'installer') {
    lines.push('- The program folder, with everything in it:', '   ' + plan.appDir,
      '- Its shortcuts, its entry in Settings > Apps and the asciiwraps: links');
  } else if (plan.mode === 'zip') {
    const folder = path.dirname(plan.exe);
    lines.push('- The program: ' + plan.files.length + ' files the app shipped in', '   ' + folder,
      '   (other files in that folder are kept)');
  } else {
    lines.push("The program itself isn't deleted when run from source.");
  }
  lines.push('', "This can't be undone.");
  return { message: 'Uninstall ' + DISPLAY_NAME + '?', detail: lines.join('\n') };
}

const q = p => '"' + p + '"';

/* The .bat text (CRLF). Every path in it has passed checkTarget; it is
   checked once more here, and a bad one throws. */
function buildBat(plan, pid) {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('bad pid');
  const all = [plan.userData, ...(plan.extraDirs || []), ...(plan.files || []), ...(plan.dirs || [])];
  if (plan.exe) all.push(plan.exe);
  if (plan.appDir) all.push(plan.appDir);
  if (plan.uninstaller) all.push(plan.uninstaller);
  for (const p of all) {
    const problem = basicProblem(p, { protected: [] });
    if (problem) throw new Error('refusing to write ' + p + ' into the .bat: ' + problem);
  }
  const L = [];
  L.push('@echo off');
  // Windows' own tools by full path: a PATH with other tools of the same
  // name first (Git's find.exe, say) must not change what the .bat does.
  L.push('set "SYS=%SystemRoot%\\System32"');
  L.push('%SYS%\\chcp.com 65001 >nul');
  L.push('title ' + DISPLAY_NAME + ' uninstall');
  L.push('echo Uninstalling... Please wait.');
  // Wait for the app (pid) to exit, up to 60 s.
  L.push('set /a waited=0');
  L.push(':wait');
  L.push(`%SYS%\\tasklist.exe /FI "PID eq ${pid}" /NH | %SYS%\\find.exe " ${pid} " >nul`);
  L.push('if errorlevel 1 goto gone');
  L.push('set /a waited+=1');
  L.push('if %waited% geq 60 goto still');
  L.push('%SYS%\\timeout.exe /t 1 /nobreak >nul 2>nul || %SYS%\\PING.EXE -n 2 127.0.0.1 >nul');
  L.push('goto wait');
  L.push(':still');
  L.push('echo.');
  L.push(`echo ${DISPLAY_NAME} is still running, so nothing was uninstalled.`);
  L.push('echo Close it and choose Uninstall again.');
  L.push('%SYS%\\timeout.exe /t 5 /nobreak >nul 2>nul || %SYS%\\PING.EXE -n 6 127.0.0.1 >nul');
  L.push('(goto) 2>nul & del "%~f0"');
  L.push(':gone');
  // An installed copy: its own uninstaller first (the shortcuts, the Apps
  // entry, the program). _?= (last, never quoted) makes it run here, so this
  // waits for it; it cannot delete itself then, so that is done below.
  if (plan.mode === 'installer') {
    L.push(`${q(plan.uninstaller)} /S /currentuser _?=${plan.appDir}`);
    L.push('if not errorlevel 1 goto uninstalled');
    L.push(`echo The uninstaller did not finish, so nothing else was removed. Uninstall ${DISPLAY_NAME} from Windows Settings, Apps.`);
    L.push('%SYS%\\timeout.exe /t 8 /nobreak >nul 2>nul || %SYS%\\PING.EXE -n 9 127.0.0.1 >nul');
    L.push('(goto) 2>nul & del "%~f0"');
    L.push(':uninstalled');
  }
  // Delete, and try again for a few seconds while helper processes let go.
  L.push('set /a tries=0');
  L.push(':remove');
  if (plan.mode === 'exe') {
    L.push('del /f /q ' + q(plan.exe) + ' 2>nul');
  } else if (plan.mode === 'zip') {
    for (const f of plan.files) L.push('del /f /q ' + q(f) + ' 2>nul');
    for (const d of plan.dirs) L.push('rd ' + q(d) + ' 2>nul');
    if (plan.appDir) L.push('rd ' + q(plan.appDir) + ' 2>nul');
  } else if (plan.mode === 'installer') {
    L.push('del /f /q ' + q(plan.uninstaller) + ' 2>nul');
    L.push('rd ' + q(plan.appDir) + ' 2>nul');
  }
  for (const d of [plan.userData, ...(plan.extraDirs || [])]) L.push('if exist ' + q(d) + ' rd /s /q ' + q(d) + ' 2>nul');
  const left = [];
  if (plan.exe && plan.mode !== 'source') left.push(plan.exe);
  left.push(plan.userData, ...(plan.extraDirs || []));
  L.push('set leftover=0');
  for (const p of left) L.push('if exist ' + q(p) + ' set leftover=1');
  L.push('if %leftover%==0 goto done');
  L.push('set /a tries+=1');
  L.push('if %tries% geq 15 goto done');
  L.push('%SYS%\\timeout.exe /t 1 /nobreak >nul 2>nul || %SYS%\\PING.EXE -n 2 127.0.0.1 >nul');
  L.push('goto remove');
  L.push(':done');
  L.push('if %leftover%==1 echo Some files could not be removed.');
  L.push('if %leftover%==1 %SYS%\\timeout.exe /t 5 /nobreak >nul 2>nul');
  L.push('echo Done.');
  // Deletes itself last.
  L.push('(goto) 2>nul & del "%~f0"');
  return L.join('\r\n') + '\r\n';
}

module.exports = {
  APP_NAME, UNINSTALLER_NAME, checkTarget, basicProblem, protectedFolders, readShipped, shippedEntryProblem,
  planUninstall, confirmText, buildBat, isInside, same,
};
