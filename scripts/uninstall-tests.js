'use strict';
/* Tests for the uninstaller's plan (src/uninstall-plan.js): checkTarget's
   refusals, shipped-files.json, the single exe / zip / source modes and the
   .bat text. Plain node with a fake environment and file system: nothing
   is read from or written to disk. Run by scripts/check.js. */
const U = require('../src/uninstall-plan.js');

const results = { passed: 0, failed: 0 };
function test(name, fn) {
  try { fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }

const HOME = 'C:\\Users\\Tester';
const ENV = {
  USERPROFILE: HOME,
  APPDATA: HOME + '\\AppData\\Roaming',
  LOCALAPPDATA: HOME + '\\AppData\\Local',
  TEMP: HOME + '\\AppData\\Local\\Temp',
  TMP: HOME + '\\AppData\\Local\\Temp',
  SystemRoot: 'C:\\Windows',
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  ProgramData: 'C:\\ProgramData',
  SystemDrive: 'C:',
};
const ctx = (extra = {}) => ({ protected: U.protectedFolders({ env: ENV, homedir: HOME }), ...extra });
const USERDATA = ENV.APPDATA + '\\Asciilands Desktop';
const APPDIR = 'D:\\Games\\Asciilands Desktop';
const EXE = APPDIR + '\\Asciilands Desktop.exe';
const RES = APPDIR + '\\resources';

const refused = (p, kind, c = ctx()) => {
  const r = U.checkTarget(p, kind, c);
  assert(!r.ok, `${kind} ${JSON.stringify(p)} should be refused`);
  return r;
};
const accepted = (p, kind, c = ctx()) => {
  const r = U.checkTarget(p, kind, c);
  assert(r.ok, `${kind} ${JSON.stringify(p)} should be accepted: ${r.reason}`);
  return r;
};

const SHIPPED = {
  version: 1,
  app: 'Asciilands Desktop',
  files: ['Asciilands Desktop.exe', 'LICENSE.electron.txt', 'locales/en-US.pak', 'resources/app.asar',
    'resources/shipped-files.json', 'resources/themes/x/theme.json'],
  dirs: ['resources/themes/x', 'locales', 'resources', 'resources/themes'],
};

// A fake file system: the zip build in D:\Games, the data folder in AppData.
function fakeInput(over = {}) {
  const files = new Set([EXE, APPDIR + '\\LICENSE.electron.txt'].map(s => s.toLowerCase()));
  const dirs = new Set([APPDIR, USERDATA, 'E:\\Test profile Ü'].map(s => s.toLowerCase()));
  return {
    env: ENV, homedir: HOME, isPackaged: true, execPath: EXE, portableExe: null, resourcesPath: RES,
    userData: USERDATA, userDataFlag: null, extraPaths: [USERDATA + '\\Crashpad'],
    isFile: p => files.has(p.toLowerCase()) || /\\Portable\\.*\.exe$/i.test(p),
    isDir: p => dirs.has(p.toLowerCase()),
    readText: p => {
      if (p.toLowerCase() !== (RES + '\\shipped-files.json').toLowerCase()) throw new Error('ENOENT');
      return JSON.stringify(over.shipped || SHIPPED);
    },
    ...over,
  };
}

function run() {
  // ------------------------------------------------------------ refusals
  test('drive roots and share roots are refused', () => {
    for (const p of ['C:\\', 'C:', 'D:\\', '\\\\server\\share', '\\\\server\\share\\']) refused(p, 'userData', ctx({ userDataFlag: p }));
  });
  test('the home folder, AppData, %APPDATA%, %LOCALAPPDATA% and %TEMP% themselves are refused', () => {
    for (const p of [HOME, HOME + '\\AppData', ENV.APPDATA, ENV.LOCALAPPDATA, ENV.TEMP, HOME + '\\Desktop',
      HOME + '\\Documents', HOME + '\\Downloads', 'C:\\Users']) {
      refused(p, 'userData', ctx({ userDataFlag: p }));
    }
  });
  test('case and a trailing backslash do not get past the protected list', () => {
    refused('c:\\users\\tester\\appdata\\roaming', 'userData', ctx({ userDataFlag: 'c:\\users\\tester\\appdata\\roaming' }));
    refused(ENV.TEMP + '\\', 'userData', ctx({ userDataFlag: ENV.TEMP }));
  });
  test('Windows, Program Files and ProgramData are refused', () => {
    for (const p of ['C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData']) {
      refused(p, 'userData', ctx({ userDataFlag: p }));
    }
  });
  test('a folder holding a protected folder is refused', () => {
    refused('C:\\Users\\Tester\\..', 'userData', ctx({ userDataFlag: 'C:\\Users' }));
    const r = U.checkTarget('C:\\Users', 'extra', ctx());
    assert(!r.ok, 'C:\\Users refused');
  });
  test('.. and . paths are refused', () => {
    refused(USERDATA + '\\..\\..', 'userData');
    refused('C:\\Users\\Tester\\AppData\\Roaming\\x\\..\\Asciilands Desktop', 'userData');
    refused('C:\\Users\\Tester\\AppData\\Roaming\\.\\Asciilands Desktop', 'userData');
  });
  test('relative paths and forward slashes are refused', () => {
    refused('Asciilands Desktop', 'userData');
    refused('C:/Users/Tester/AppData/Roaming/Asciilands Desktop', 'userData');
    refused('\\Asciilands Desktop', 'userData');
  });
  test('wildcards, %, ", &, |, <, >, ^, ! and control characters are refused', () => {
    for (const ch of ['*', '?', '%', '"', '&', '|', '<', '>', '^', '!', '\n', '\r', '\t', '\u0000']) {
      refused(`D:\\Games${ch}x\\Asciilands Desktop`, 'userData');
      refused(`D:\\Games\\a${ch}b.exe`, 'exe', ctx({ isFile: () => true }));
    }
  });
  test('device paths and alternate data streams are refused', () => {
    refused('\\\\?\\C:\\x\\Asciilands Desktop', 'userData');
    refused('D:\\Games\\Asciilands Desktop.exe:stream', 'exe', ctx({ isFile: () => true }));
  });
  test('a data folder not named "Asciilands Desktop" is refused without --user-data-dir', () => {
    refused(ENV.APPDATA + '\\Something Else', 'userData');
    refused('E:\\Test profile Ü', 'userData');
    refused('E:\\Test profile Ü', 'userData', ctx({ userDataFlag: 'E:\\Other' }));
  });
  test('a data folder that holds the program is refused', () => {
    refused('D:\\Games', 'userData', ctx({ userDataFlag: 'D:\\Games', appDir: APPDIR, exe: EXE }));
  });
  test('the exe must be an .exe that exists', () => {
    refused(APPDIR + '\\Asciilands Desktop.dll', 'exe', ctx({ isFile: () => true }));
    refused(EXE, 'exe', ctx({ isFile: () => false }));
  });
  test('extra folders: named after the app, outside userData, never with the flag', () => {
    refused(ENV.LOCALAPPDATA + '\\Crashpad', 'extra', ctx({ userData: USERDATA, isDir: () => true }));
    refused(USERDATA + '\\Asciilands Desktop', 'extra', ctx({ userData: USERDATA, isDir: () => true }));
    refused(ENV.LOCALAPPDATA + '\\Asciilands Desktop', 'extra', ctx({ userData: 'E:\\p', userDataFlag: 'E:\\p', isDir: () => true }));
    accepted(ENV.LOCALAPPDATA + '\\Asciilands Desktop', 'extra', ctx({ userData: USERDATA, isDir: () => true }));
  });
  test('shipped entries that escape the app folder or are absolute are dropped', () => {
    const bad = ['../evil.txt', 'resources/../../evil.txt', '/etc/passwd', 'C:/Windows/x.dll', 'C:\\Windows\\x.dll',
      'resources\\app.asar', './x', 'a//b', '', 'a/*', 'a/b?', 'a%b', 'a"b', 'a&b', 'x:stream', 42, null];
    const r = U.readShipped(JSON.stringify({ ...SHIPPED, files: ['Asciilands Desktop.exe', ...bad], dirs: ['..', 'locales'] }), APPDIR, ctx());
    assert(!r.error, r.error);
    assert(r.files.length === 1 && r.files[0] === EXE, 'only the exe kept: ' + JSON.stringify(r.files));
    assert(r.dirs.length === 1 && r.dirs[0] === APPDIR + '\\locales', 'only locales kept');
    assert(r.dropped.length === bad.length + 1, 'every bad entry dropped: ' + r.dropped.length);
  });
  test('shipped-files.json of another app or version is refused', () => {
    assert(U.readShipped(JSON.stringify({ ...SHIPPED, app: 'Other' }), APPDIR, ctx()).error, 'other app');
    assert(U.readShipped(JSON.stringify({ ...SHIPPED, version: 2 }), APPDIR, ctx()).error, 'other version');
    assert(U.readShipped('not json', APPDIR, ctx()).error, 'not json');
  });

  // ------------------------------------------------------------ plans
  test('zip build: plan lists the shipped files, folders deepest first, and the app folder', () => {
    const r = U.planUninstall(fakeInput());
    assert(r.ok, r.error);
    const p = r.plan;
    assert(p.mode === 'zip' && p.exe === EXE && p.appDir === APPDIR && p.userData === USERDATA, JSON.stringify(p));
    assert(p.files.length === SHIPPED.files.length, 'all files');
    assert(p.dirs[0] === APPDIR + '\\resources\\themes\\x', 'deepest first: ' + p.dirs[0]);
    assert(p.dirs[p.dirs.length - 1].split('\\').length === APPDIR.split('\\').length + 1, 'shallowest last');
    assert(p.extraDirs.length === 0, 'Crashpad inside userData is not separate');
  });
  test('zip build: the app folder in Downloads is not removed, the files are', () => {
    const dl = HOME + '\\Downloads';
    const r = U.planUninstall(fakeInput({ execPath: dl + '\\Asciilands Desktop.exe', resourcesPath: dl + '\\resources', isFile: p => !/\\Uninstall /.test(p), isDir: () => true,
      readText: () => JSON.stringify(SHIPPED) }));
    assert(r.ok, r.error);
    assert(r.plan.appDir === null, 'Downloads is not removed');
    assert(r.plan.files.includes(dl + '\\Asciilands Desktop.exe'), 'files kept');
  });
  test('zip build: a missing or foreign shipped-files.json stops everything', () => {
    assert(!U.planUninstall(fakeInput({ readText: () => { throw new Error('ENOENT'); } })).ok, 'missing');
    assert(!U.planUninstall(fakeInput({ shipped: { ...SHIPPED, app: 'Other' } })).ok, 'foreign');
    assert(!U.planUninstall(fakeInput({ shipped: { ...SHIPPED, files: ['LICENSE.electron.txt'] } })).ok, 'exe not listed');
    assert(!U.planUninstall(fakeInput({ resourcesPath: 'C:\\elsewhere\\resources' })).ok, 'resources elsewhere');
  });
  test('a bad data folder or exe stops everything', () => {
    let r = U.planUninstall(fakeInput({ userData: ENV.APPDATA }));
    assert(!r.ok && /data folder/.test(r.error), 'APPDATA itself');
    r = U.planUninstall(fakeInput({ userData: 'E:\\Test profile Ü' }));
    assert(!r.ok, 'unnamed folder without the flag');
    r = U.planUninstall(fakeInput({ execPath: APPDIR + '\\Asciilands Desktop.bin' }));
    assert(!r.ok && /program/.test(r.error), 'not an exe');
    r = U.planUninstall(fakeInput({ isFile: () => false }));
    assert(!r.ok, 'exe missing');
  });
  test('--user-data-dir: the given folder is allowed, extra folders are not', () => {
    const r = U.planUninstall(fakeInput({ userData: 'E:\\Test profile Ü', userDataFlag: 'E:\\Test profile Ü',
      extraPaths: [ENV.APPDATA + '\\Asciilands Desktop'] }));
    assert(r.ok, r.error);
    assert(r.plan.userData === 'E:\\Test profile Ü', 'flag folder');
    assert(r.plan.extraDirs.length === 0, 'the real profile is never an extra folder with the flag');
  });
  test('single exe: PORTABLE_EXECUTABLE_FILE is the program', () => {
    const pe = 'D:\\Portable\\Asciilands Desktop 1.2.0.exe';
    const r = U.planUninstall(fakeInput({ portableExe: pe, execPath: ENV.TEMP + '\\2abc\\Asciilands Desktop.exe', resourcesPath: ENV.TEMP + '\\2abc\\resources' }));
    assert(r.ok, r.error);
    assert(r.plan.mode === 'exe' && r.plan.exe === pe && r.plan.files.length === 0 && !r.plan.appDir, JSON.stringify(r.plan));
    assert(!U.planUninstall(fakeInput({ portableExe: 'D:\\Portable\\a.txt' })).ok, 'not an exe');
    assert(!U.planUninstall(fakeInput({ portableExe: 'D:\\Port%able\\a.exe' })).ok, 'bad char');
  });
  test('single exe: the .bat deletes the saved exe and the data folder, nothing else', () => {
    const pe = 'D:\\Portable\\My Games\\Asciiwraps-Modloader-1.3.5-portable.exe';
    const lines = U.buildBat(U.planUninstall(fakeInput({ portableExe: pe, execPath: ENV.TEMP + '\\2abc\\Asciilands Desktop.exe' })).plan, 7).split('\r\n');
    const dels = lines.filter(l => /^(del|rd|if exist ".*" rd)\b/.test(l));
    assert(JSON.stringify(dels) === JSON.stringify([`del /f /q "${pe}" 2>nul`, `if exist "${USERDATA}" rd /s /q "${USERDATA}" 2>nul`]), JSON.stringify(dels));
    assert(!lines.some(l => l.includes('2abc')), 'the temp folder is named');
  });
  test('run from source: the program is not deleted', () => {
    const r = U.planUninstall(fakeInput({ isPackaged: false, execPath: 'D:\\src\\node_modules\\electron\\dist\\electron.exe' }));
    assert(r.ok, r.error);
    assert(r.plan.mode === 'source' && !r.plan.exe && r.plan.files.length === 0, JSON.stringify(r.plan));
    const t = U.confirmText(r.plan).detail;
    assert(t.includes("isn't deleted when run from source") && t.includes("This can't be undone."), t);
  });
  test('confirm text names the data folder, the file count and the folder', () => {
    const r = U.planUninstall(fakeInput());
    const t = U.confirmText(r.plan).detail;
    assert(t.includes(USERDATA) && t.includes(SHIPPED.files.length + ' files the app shipped in') && t.includes(APPDIR)
      && t.includes('other files in that folder are kept') && t.includes("This can't be undone."), t);
  });

  // ------------------------------------------------------------ the .bat
  const zipBat = () => U.buildBat(U.planUninstall(fakeInput()).plan, 4321);
  test('the .bat has CRLF line ends, chcp 65001, a title and the message', () => {
    const b = zipBat();
    assert(!/[^\r]\n/.test(b), 'CRLF only');
    const lines = b.split('\r\n');
    assert(lines[0] === '@echo off' && lines[1] === 'set "SYS=%SystemRoot%\\System32"'
      && lines[2] === '%SYS%\\chcp.com 65001 >nul', 'header');
    assert(!/^(tasklist|find|timeout|ping|chcp)\b/im.test(b), 'Windows tools by full path only');
    assert(lines.includes('title Asciiwraps Modloader uninstall') && lines.includes('echo Uninstalling... Please wait.'), 'title, message');
    assert(b.charCodeAt(0) !== 0xfeff, 'no BOM');
  });
  test('the .bat has no wildcards', () => {
    assert(!/[*?]/.test(zipBat()), 'no * or ?');
    const pe = U.planUninstall(fakeInput({ portableExe: 'D:\\Portable\\A.exe' })).plan;
    assert(!/[*?]/.test(U.buildBat(pe, 1)), 'single exe: no * or ?');
  });
  test('the .bat: rd without /s for the program folders, rd /s /q only for userData', () => {
    const lines = zipBat().split('\r\n');
    const rds = lines.filter(l => /\brd\b/i.test(l));
    for (const l of rds) {
      if (/\/s/i.test(l)) assert(l === `if exist "${USERDATA}" rd /s /q "${USERDATA}" 2>nul`, 'only userData with /s: ' + l);
    }
    assert(rds.includes(`rd "${APPDIR}" 2>nul`), 'app folder plain rd');
    assert(rds.includes(`rd "${APPDIR}\\resources\\themes\\x" 2>nul`), 'shipped folder plain rd');
    const firstRd = lines.findIndex(l => l.startsWith('rd '));
    const lastDel = lines.map((l, i) => (l.startsWith('del /f /q') ? i : -1)).filter(i => i >= 0).pop();
    assert(lastDel < firstRd, 'files before folders');
    assert(lines.indexOf(`rd "${APPDIR}" 2>nul`) > lines.indexOf(`rd "${APPDIR}\\resources" 2>nul`), 'app folder after its subfolders');
    for (const l of lines.filter(l => l.startsWith('del /f /q'))) assert(/^del \/f \/q "[^"]+" 2>nul$/.test(l), 'quoted: ' + l);
  });
  test('the .bat deletes itself last', () => {
    const lines = zipBat().split('\r\n').filter(Boolean);
    assert(lines[lines.length - 1] === '(goto) 2>nul & del "%~f0"', 'last line');
  });
  test('the .bat: the PID wait gives up without deleting anything', () => {
    const lines = zipBat().split('\r\n');
    assert(lines.includes('%SYS%\\tasklist.exe /FI "PID eq 4321" /NH | %SYS%\\find.exe " 4321 " >nul'), 'tasklist');
    const still = lines.indexOf(':still');
    const gone = lines.indexOf(':gone');
    assert(still > 0 && gone > still, 'labels in order');
    const block = lines.slice(still, gone);
    assert(block.every(l => !/^(del \/f|rd |if exist)/.test(l)), 'no deletes while still running');
    assert(block[block.length - 1] === '(goto) 2>nul & del "%~f0"', 'only itself');
    assert(lines.slice(0, still).every(l => !/^(del \/f|rd |if exist)/.test(l)), 'nothing deleted before the wait');
    assert(lines.includes('if %waited% geq 60 goto still'), '60 s');
  });
  test('the .bat: single exe deletes just the exe and userData', () => {
    const pe = 'D:\\Portable\\Asciilands Desktop.exe';
    const b = U.buildBat(U.planUninstall(fakeInput({ portableExe: pe })).plan, 7);
    const dels = b.split('\r\n').filter(l => /^(del \/f|rd |if exist "[^"]+" rd)/.test(l));
    assert(dels.length === 2 && dels[0] === `del /f /q "${pe}" 2>nul` && dels[1].includes(`rd /s /q "${USERDATA}"`), dels.join('\n'));
  });
  test('buildBat refuses a bad path or pid even if handed one', () => {
    const plan = U.planUninstall(fakeInput()).plan;
    let threw = false;
    try { U.buildBat({ ...plan, files: [...plan.files, 'D:\\Games\\a&b'] }, 1); } catch { threw = true; }
    assert(threw, 'bad path');
    threw = false;
    try { U.buildBat(plan, '1 & del x'); } catch { threw = true; }
    assert(threw, 'bad pid');
  });
  test('non-ASCII paths survive as they are', () => {
    const r = U.planUninstall(fakeInput({ userData: 'E:\\Test profile Ü', userDataFlag: 'E:\\Test profile Ü' }));
    assert(U.buildBat(r.plan, 9).includes('rd /s /q "E:\\Test profile Ü"'), 'Ü kept');
  });
  // ------------------------------------------------------------ an installed copy
  const INSTALLED = ENV.LOCALAPPDATA + '\\Programs\\Asciiwraps Modloader';
  const UNINSTALLER = INSTALLED + '\\Uninstall Asciilands Desktop.exe';
  const installedInput = (dir = INSTALLED, over = {}) => fakeInput({
    execPath: dir + '\\Asciilands Desktop.exe', resourcesPath: dir + '\\resources', isFile: () => true,
    isDir: () => true, readText: () => JSON.stringify(SHIPPED), ...over,
  });
  test('installed copy: its own uninstaller removes the program; the .bat runs it and waits', () => {
    const r = U.planUninstall(installedInput());
    assert(r.ok, r.error);
    const p = r.plan;
    assert(p.mode === 'installer' && p.uninstaller === UNINSTALLER && p.appDir === INSTALLED && !p.files.length && !p.dirs.length, JSON.stringify(p));
    const text = U.confirmText(p);
    assert(text.message === 'Uninstall Asciiwraps Modloader?', text.message);
    assert(text.detail.includes(INSTALLED) && text.detail.includes('Settings > Apps') && text.detail.includes(USERDATA), text.detail);
    const lines = U.buildBat(p, 4321).split('\r\n');
    const at = l => lines.indexOf(l);
    const run = at(`"${UNINSTALLER}" /S /currentuser _?=${INSTALLED}`);
    assert(run > at(':gone') && lines[run + 1] === 'if not errorlevel 1 goto uninstalled', 'the uninstaller, then its result');
    assert(lines.indexOf(':uninstalled') < lines.findIndex(l => l.includes(`rd /s /q "${USERDATA}"`)), 'data only after it worked');
    assert(at(`del /f /q "${UNINSTALLER}" 2>nul`) > 0 && at(`rd "${INSTALLED}" 2>nul`) > 0, 'the uninstaller and its folder go last');
    assert(!lines.some(l => /^rd \/s/.test(l) && l.includes(INSTALLED)), 'never rd /s on the program folder');
  });
  test('installed copy: a protected or unsafe folder, or an uninstaller that cannot be used, stops everything', () => {
    assert(!U.planUninstall(installedInput(HOME + '\\Downloads')).ok, 'protected folder');
    assert(!U.planUninstall(installedInput('D:\\Games\\a&b')).ok, 'bad character');
    assert(!U.planUninstall(installedInput(INSTALLED, { realpath: p => (p === UNINSTALLER ? 'C:\\Windows\\x.exe' : p) })).ok, 'resolves elsewhere');
  });
  return results;
}

module.exports = { run };
if (require.main === module) {
  const r = run();
  console.log(`uninstall tests: ${r.passed} passed, ${r.failed} failed`);
  process.exit(r.failed ? 1 : 0);
}
