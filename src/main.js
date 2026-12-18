'use strict';
/* Asciilands Desktop: a dedicated window for the Asciilands web game.

   The app opens the game straight away, in its own window. It chooses how
   Chromium runs (GPU, throttling, frame pacing) and where links open, and
   applies the game optimizations (optimizations\, all always on: they only
   change how much work the page does to show the same thing) and the
   built-in sign-in patches (game-page.js, game-patches.js). The
   frame-rate limit (Performance menu) paces the game's own loop, which also
   runs its network and sends the player's position 20 times a second; so it
   never goes below 20 frames a second.

   Updates (update.js, docs/updates.md): at every launch of a released
   build, a signed list of the latest stable release is read in the
   background. When it is newer, a box asks the player whether to update
   (every launch, until they do); nothing is downloaded before they agree.
   When the newer release needs no other Electron, only its code (the
   app.asar, a few hundred KB) is downloaded and the app restarts into it:
   boot.js, the entry point, checks it and runs it (or this copy's own code).
   global.asciiwrapsBoot is what boot.js decided. */
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, screen, clipboard, session: electronSession } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pkgJson = require('../package.json');
const { version } = pkgJson;
const updateLib = require('./update.js');
// What the entry point (boot.js) decided: { shippedVersion, version, code:
// { version, file } | null, reason, stale, loaded() }. Null when this file is
// started directly (not through boot.js).
const boot = global.asciiwrapsBoot && typeof global.asciiwrapsBoot === 'object' ? global.asciiwrapsBoot : null;

// A test build of the updater only (scripts/build.js --update-test, never a
// release: build.js refuses to make a release that has it, and checks the
// release's app.asar for it). package.json "asciiwrapsUpdateTest":
//   { baseUrl: "http://127.0.0.1:<port>/", publicKeyPem, userData, answer?,
//     sharedDir?, appData? }
// the list and the assets from a local server, signed with a test key; its
// own profile folder; always quiet (below); answer "update" or "later" takes
// the place of the boxes. appData (side-by-side tests): a scratch folder
// that stands in for %APPDATA%: the profile is <appData>\Asciilands Desktop
// Stable, copied from <appData>\Asciilands Desktop, and the shared account is
// in <appData>\Asciiwraps Shared (userData is then not used). Nothing on the command line or in the
// environment can turn it on.
const UPDATE_TEST = (() => {
  const t = app.isPackaged ? pkgJson.asciiwrapsUpdateTest : null;
  if (!t || typeof t !== 'object') return null;
  const origin = updateLib.originOf(t.baseUrl);
  if (!updateLib.isTestOrigin(origin) || typeof t.publicKeyPem !== 'string' || typeof t.userData !== 'string' || !path.isAbsolute(t.userData)) return null;
  const appData = typeof t.appData === 'string' && path.isAbsolute(t.appData) ? t.appData : null;
  const sharedDir = typeof t.sharedDir === 'string' && path.isAbsolute(t.sharedDir) ? t.sharedDir : null;
  return { baseUrl: String(t.baseUrl), origin, publicKeyPem: t.publicKeyPem, userData: t.userData, answer: t.answer, appData, sharedDir };
})();
// This app's own profile folder (identity.js; docs/side-by-side.md):
// %APPDATA%\Asciilands Desktop Stable, copied once from the folder it
// shared with the modloader build until 2.2.1; a test build's own; or one
// given on the command line (--user-data-dir=...), which is used for
// settings and logins too, so a test run never touches the real profile.
// boot.js has already set it up; started without boot.js, it is done here.
const identity = (boot && boot.identity && boot.identity.userData) ? boot.identity
  : require('./identity.js').apply({
    app, argv: process.argv, testUserData: UPDATE_TEST && !UPDATE_TEST.appData ? UPDATE_TEST.userData : null,
    testAppData: UPDATE_TEST ? UPDATE_TEST.appData : null, version, log: t => console.log(t),
  });
if (identity.userData && app.getPath('userData') !== identity.userData) app.setPath('userData', identity.userData);

const paths = require('./paths.js');
const gamePage = require('./game-page.js');
const sharedAccount = require('./shared-account.js');

const GAME_URL = 'https://asciilands.io/play/';
const GAME_HOST = /(^|\.)asciilands\.(io|com)$/;
const DISCORD_HOST = /(^|\.)discord(app)?\.com$/;
// Signing in happens in the player's normal browser, never in an app window:
// the game shows a code and opens its own sign-in page (signin.html, with a
// ticket in the hash), the player signs in there, and the game collects the
// session by itself. Google refuses to sign in inside an app window. That
// page, and the game's "Play on asciilands.io" link, always go to the normal
// browser, with the address exactly as the game gave it.
const BROWSER_SIGNIN_PATH = /^\/play\/browserlands\/signin(\.html)?$/;
const PLAY_PATH = /^\/play\/?$/;
const GAME_PERMISSIONS = new Set([
  'fullscreen', 'pointerLock', 'keyboardLock', 'clipboard-sanitized-write', 'notifications',
]);

// ---------------------------------------------------------------- optional extras
// Optional local extras, not part of this repository: when run from a
// project folder that holds personal\index.js, that file is loaded and given
// the small API below (host). The app knows nothing about what they are, and
// the public build never contains that folder.
const extras = {
  loaded: false,
  menus: new Map(),           // menu label -> [() => menu items]
  shortcuts: new Map(),       // key (Ctrl+Shift+key) -> function
  settings: {},               // key -> default value
  navigation: [],             // url -> true to let it load in an app window
};

function loadExtras() {
  const file = path.join(__dirname, '..', 'personal', 'index.js');
  if (process.env.ASCIILANDS_NO_EXTRAS === '1' || !fs.existsSync(file)) return null;
  try {
    const loaded = require(file);
    const setup = typeof loaded === 'function' ? loaded : loaded && loaded.setup;
    if (typeof setup !== 'function') { console.error('extras: index.js exports no setup function'); return null; }
    return setup;
  } catch (err) {
    console.error('extras: could not load:', err && err.stack || err);
    return null;
  }
}

// ---------------------------------------------------------------- settings
const settingsPath = path.join(app.getPath('userData'), 'settings.json');
const defaults = {
  frameCap: 'default',        // 'default', 'unlimited' or a number of frames a second, as text
  scale100: false,
  jsNursery: null,            // larger young-generation heap; decided once on the first start (see below)
};
const valid = {
  frameCap: v => v === 'default' || v === 'unlimited' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) && Number(v) > 0),
  jsNursery: v => typeof v === 'boolean',
};
// Settings this build does not know (another build's) are kept as they are,
// so running one build never wipes another's choices. The old "Uncap frame
// rate" switch (uncapFps) becomes the default frame rate and is dropped.
let otherSettings = {};

function loadSettings() {
  const known = { ...defaults, ...extras.settings };
  const out = { ...known };
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch {}
  otherSettings = {};
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [key, value] of Object.entries(saved)) {
      if (key === 'uncapFps') continue;
      if (Object.hasOwn(known, key)) {
        const ok = valid[key] ? valid[key](value) : typeof value === typeof known[key];
        if (ok) out[key] = value;
      } else {
        otherSettings[key] = value;
      }
    }
  }
  return out;
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify({ ...otherSettings, ...settings }, null, 2));
  } catch (err) {
    console.error('settings: could not save:', err.message);
  }
}

const setupExtras = loadExtras();
let mainWindow = null;
const host = {
  appVersion: version,
  gameUrl: GAME_URL,
  isGameUrl: url => isGameUrl(url),
  // extras: a folder in userData the extras may keep their own files in.
  paths: { appRoot: paths.appRoot, userData: app.getPath('userData'), extras: paths.extrasDir },
  defineSetting(key, value) {
    if (Object.hasOwn(defaults, key)) throw new Error('setting ' + key + ' belongs to the app');
    extras.settings[key] = value;
  },
  getSetting: key => settings[key],
  setSetting(key, value) { settings[key] = value; saveSettings(); },
  // items: an array of Electron menu items, or a function returning one
  // (called each time the menu is built, so checkboxes show the current state).
  addMenuItems(menuLabel, items) {
    if (!extras.menus.has(menuLabel)) extras.menus.set(menuLabel, []);
    extras.menus.get(menuLabel).push(typeof items === 'function' ? items : () => items);
  },
  // Ctrl+Shift+<key>, read before the page sees it (see watchShortcuts).
  addShortcut(key, fn) { extras.shortcuts.set(String(key).toLowerCase(), fn); },
  // See gamePage.addInjection: { id, main?, isolated?, css?, stopMain?, stopIsolated?, enabled() }.
  addPageScript: spec => gamePage.addInjection(spec),
  isolatedWorld: () => gamePage.allocateWorld(),
  onAssetLoaded: fn => gamePage.onAsset(fn),
  assetPath: url => gamePage.assetPath(url),
  allowNavigation(fn) { if (typeof fn === 'function') extras.navigation.push(fn); },
  getMainWindow: () => mainWindow,
  diagnostics: () => gamePage.diagnostics(),
  rebuildMenu: () => Menu.setApplicationMenu(buildMenu()),
  restart: () => restart(),
};
if (setupExtras) {
  try { setupExtras(host); extras.loaded = true; }
  catch (err) { console.error('extras: setup failed:', err && err.stack || err); }
}

const settings = loadSettings();
const allowDevTools = extras.loaded;

// Chromium switches must be set before the app is ready.
const flags = app.commandLine;
flags.appendSwitch('force_high_performance_gpu');   // dedicated GPU, not integrated
flags.appendSwitch('ignore-gpu-blocklist');         // never fall back to software WebGL
flags.appendSwitch('disable-background-timer-throttling');
flags.appendSwitch('disable-renderer-backgrounding');
flags.appendSwitch('disable-backgrounding-occluded-windows');
if (settings.frameCap === 'unlimited') {
  flags.appendSwitch('disable-frame-rate-limit');
  flags.appendSwitch('disable-gpu-vsync');
}
if (settings.scale100) flags.appendSwitch('force-device-scale-factor', '1');

// Performance > Larger JS memory nursery. V8 collects short-lived objects in
// a small "young generation"; the game makes many each frame, so it fills and
// is swept often. A larger one (64 MB semi-spaces) means fewer of those
// pauses; at the title it cut young-generation sweeps by about 35-45% with no
// measured heap growth (at worst about 100-190 MB more). Decided once, on the
// first start: on with at least 8 GB of memory (7.5 GiB as reported, since an
// 8 GB machine reports a little less), off below. Saved, and never checked
// again by itself; the menu item changes it.
const NURSERY_MIN_BYTES = 7.5 * 1024 ** 3;
if (settings.jsNursery === null) {
  settings.jsNursery = os.totalmem() >= NURSERY_MIN_BYTES;
  console.log(`settings: first start, ${(os.totalmem() / 1024 ** 3).toFixed(1)} GiB of memory: larger JS memory nursery ${settings.jsNursery ? 'on' : 'off'}`);
}
if (settings.jsNursery) flags.appendSwitch('js-flags', '--max-semi-space-size=64');

// ---------------------------------------------------------------- link rules
function parse(url) { try { return new URL(url); } catch { return null; } }

function isGameUrl(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && GAME_HOST.test(u.hostname);
}
function isDiscord(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && DISCORD_HOST.test(u.hostname);
}
// The game's sign-in page (any hash) or its front page, asked for as a new window.
function opensInBrowser(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && GAME_HOST.test(u.hostname)
    && (BROWSER_SIGNIN_PATH.test(u.pathname) || PLAY_PATH.test(u.pathname));
}
function extraAllows(url) {
  return extras.navigation.some(fn => { try { return !!fn(url); } catch { return false; } });
}
function openOutside(url) {
  const u = parse(url);
  if (u && (u.protocol === 'https:' || u.protocol === 'http:')) shell.openExternal(u.href);
}

const permissionSessions = new WeakSet();   // sessions given the permission rules
app.on('web-contents-created', (_event, contents) => {
  gamePage.track(contents);

  // New windows: the game's sign-in page and its front page go to the normal
  // browser, the address unchanged (the ticket in its hash must arrive as
  // given). The game's other pages (the terms) open in an app window.
  // Everything else goes to the normal browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (opensInBrowser(url)) { shell.openExternal(url); return { action: 'deny' }; }
    if (isGameUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000, height: 800, autoHideMenuBar: true, backgroundColor: '#000000',
          webPreferences: { devTools: allowDevTools },
        },
      };
    }
    openOutside(url);
    return { action: 'deny' };
  });

  // Same-window navigation: the game, and Discord's own pages (linking a
  // Discord account to one that is already signed in goes there and back).
  const guard = (event, url) => {
    if (isGameUrl(url) || isDiscord(url) || extraAllows(url)) return;
    event.preventDefault();
    openOutside(url);
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);

  // The page asks to confirm leaving. Closing the window is already the answer.
  contents.on('will-prevent-unload', event => event.preventDefault());

  // Permissions: the game's pages get the few it uses, nothing else does.
  // Checks (what the page is told it already has) follow the same rule.
  const session = contents.session;
  if (!permissionSessions.has(session)) {
    permissionSessions.add(session);
    session.setPermissionRequestHandler((wc, permission, callback, details) => {
      const url = (details && details.requestingUrl) || (wc && !wc.isDestroyed() ? wc.getURL() : '');
      callback(isGameUrl(url) && GAME_PERMISSIONS.has(permission));
    });
    session.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const url = (details && (details.requestingUrl || details.embeddingOrigin)) || requestingOrigin
        || (wc && !wc.isDestroyed() ? wc.getURL() : '');
      return isGameUrl(url) && GAME_PERMISSIONS.has(permission);
    });
  }
});

// ---------------------------------------------------------------- window
// Quiet mode, from source only (ASCIIWRAPS_QUIET=1; a packaged app ignores
// it; an updater test build is always quiet): for test runs on a PC that is in use. The window is shown without
// taking the focus (showInactive), at 1024x640, never maximized or focused,
// and muted.
const QUIET = (!app.isPackaged && process.env.ASCIIWRAPS_QUIET === '1') || !!UPDATE_TEST;
const liveWindow = w => (w && !w.isDestroyed() ? w : null);

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    show: false,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    title: 'Asciilands',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      devTools: allowDevTools,
      // Only the app's own Ctrl+Shift shortcuts (see watchShortcuts).
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: ['--asciiwraps-shortcuts=' + shortcutKeys().join(','), ...(REDIRECT_REPORTS ? ['--asciiwraps-redirect-reports'] : [])],
    },
  });
  if (QUIET) mainWindow.webContents.setAudioMuted(true);
  mainWindow.once('ready-to-show', () => {
    if (!liveWindow(mainWindow)) return;
    if (QUIET) { mainWindow.setSize(1024, 640); mainWindow.showInactive(); windowShown.resolve(); return; }
    mainWindow.maximize();
    mainWindow.show();
    windowShown.resolve();
  });
  mainWindow.on('close', flushCookies);
  mainWindow.on('closed', () => { mainWindow = null; });
  // The start guard (boot.js): this code got as far as a game window that
  // loaded something (the game, or an error page when offline).
  {
    let done = false;
    const loaded = () => {
      if (done) return;
      done = true;
      try { if (boot && typeof boot.loaded === 'function') boot.loaded(); } catch (err) { console.error('boot: loaded() failed:', err && err.message || err); }
      appStarted.resolve();
    };
    mainWindow.once('ready-to-show', loaded);
    mainWindow.webContents.once('did-finish-load', loaded);
    mainWindow.webContents.on('did-fail-load', (_e, code, _d, _u, isMainFrame) => { if (isMainFrame && code !== -3) loaded(); });
  }
  // On a screen with another refresh rate, a number limit moves to the
  // nearest one that divides it.
  let lastHz = 0;
  mainWindow.on('moved', () => {
    const hz = refreshRate();
    if (hz === lastHz) return;
    lastHz = hz;
    const fitted = fitFrameCap(settings.frameCap, hz);
    if (fitted !== settings.frameCap) { settings.frameCap = fitted; saveSettings(); gamePage.setFrameCap(fitted); }
    Menu.setApplicationMenu(buildMenu());
  });

  mainWindow.webContents.on('did-fail-load', async (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !mainWindow) return; // -3: navigation replaced by another
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Asciilands',
      message: 'Could not reach Asciilands.',
      detail: `${description} (${code})\n${url}`,
      buttons: ['Try again', 'Quit'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) mainWindow?.loadURL(GAME_URL); else app.quit();
  });

  // The game page is loaded only once the request interception is in
  // place: its first scripts are asked for soon after the page itself, and
  // a script fetched before the interception is on goes unpatched.
  // The account shared with the modloader build is taken in first, so the
  // game starts signed in to it (never more than a few seconds' wait).
  const intercepting = gamePage.attach(mainWindow.webContents);
  watchShortcuts(mainWindow.webContents);
  watchReports(mainWindow.webContents);
  const win = mainWindow;
  const accountReady = shared ? Promise.race([shared.ready, new Promise(r => setTimeout(r, SHARED_WAIT_MS))]) : null;
  Promise.all([intercepting, accountReady]).then(() => { if (liveWindow(win)) win.loadURL(GAME_URL); });
}

// The app's own shortcuts. In the world the game takes Alt (free cursor) and
// cancels other keys, so the menu bar and ordinary menu accelerators cannot
// be reached there. Only these exact Ctrl+Shift combinations are kept from
// the page; every other key goes through untouched. Nothing is sent to the
// game.
// preload.js (the window's preload, in its own isolated world) sees
// each key press first, in the page, and keeps only these; the app is told
// which one by a message. Every other key goes straight to the game without
// passing through the app's main thread.
const SHORTCUTS = {
  m: () => popupMenu(),       // Ctrl+Shift+M: the whole app menu at the mouse
};
const shortcutKeys = () => [...new Set([...Object.keys(SHORTCUTS), ...extras.shortcuts.keys()])].filter(k => /^[a-z0-9]$/.test(k));
function runShortcut(key) {
  const fn = Object.hasOwn(SHORTCUTS, key) ? SHORTCUTS[key] : extras.shortcuts.get(key);
  if (!fn) return;
  try { fn(); } catch (err) { console.error('shortcut failed:', err && err.message || err); }
}
// --redirect-reports: the game's /fpsreport command hands its report to the
// app (game-patches.js REPORT_PATCHES, preload.js) and nothing of it goes to
// the game's server. It is saved as a text file next to the exe (a portable
// exe unpacks itself elsewhere to run: its own folder is in
// PORTABLE_EXECUTABLE_DIR), or in the project folder from source. If the
// file cannot be written there, the report goes to the clipboard instead.
const REDIRECT_REPORTS = process.argv.includes('--redirect-reports');
function reportText(json, when) {
  const report = JSON.parse(json);
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('not a report');
  const lines = ['Asciilands frame-rate report (/fpsreport)', 'Saved ' + when.toISOString() + ' by Asciilands Desktop ' + app.getVersion() + '. Not sent to the game\'s server.', ''];
  for (const [key, value] of Object.entries(report)) lines.push(key + ': ' + (typeof value === 'string' ? value : JSON.stringify(value)));
  return lines.join('\r\n') + '\r\n';
}
function saveReport(json, dir = process.env.PORTABLE_EXECUTABLE_DIR || paths.appRoot, when = new Date()) {
  const text = reportText(json, when);
  const stamp = when.toISOString().replace(/\.\d+Z$/, '').replace('T', '_').replace(/:/g, '-');
  try {
    let file = path.join(dir, 'fpsreport-' + stamp + '.txt');
    for (let n = 2; fs.existsSync(file) && n < 100; n++) file = path.join(dir, 'fpsreport-' + stamp + '-' + n + '.txt');
    fs.writeFileSync(file, text, { flag: 'wx' });
    return 'Frame-rate report saved: ' + file;
  } catch (err) {
    clipboard.writeText(text);
    return 'Frame-rate report copied to the clipboard (no file could be written in ' + dir + ').';
  }
}
function watchReports(contents) {
  if (!REDIRECT_REPORTS) return;
  const id = contents.id;
  let last = 0;
  ipcMain.removeAllListeners('asciiwraps-fps-report');
  ipcMain.on('asciiwraps-fps-report', (event, json) => {
    if (event.sender.id !== id || !liveWindow(mainWindow) || mainWindow.webContents.id !== id) return;
    if (typeof json !== 'string' || json.length > 262144 || Date.now() - last < 2000) return;   // one every two seconds at most
    last = Date.now();
    let said;
    try { said = saveReport(json); } catch (err) { said = 'Frame-rate report not saved: ' + (err && err.message || err); }
    console.log(said);
    // Tell the player, in a small line over the page that goes away by itself.
    contents.executeJavaScript('(' + (text => {
      const el = document.createElement('div');
      el.textContent = text;
      el.style.cssText = 'position:fixed;left:50%;bottom:18%;transform:translateX(-50%);z-index:2147483647;max-width:80vw;padding:8px 14px;background:#111c;color:#e8e2c8;border:1px solid #6b6548;font:14px Consolas,monospace;pointer-events:none;overflow-wrap:anywhere';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 7000);
    }) + ')(' + JSON.stringify(said) + ')', true).catch(() => {});
  });
}
function watchShortcuts(contents) {
  const id = contents.id;
  ipcMain.removeAllListeners('asciiwraps-shortcut');
  ipcMain.on('asciiwraps-shortcut', (event, key) => {
    if (event.sender.id !== id || !mainWindow || mainWindow.webContents.id !== id) return;
    runShortcut(String(key || '').toLowerCase());
  });
}

// The application menu as a popup at the mouse. Chromium lets go of a captured
// mouse when a native menu opens; nothing on the page is touched, and nothing
// happens when the menu closes.
function popupMenu() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  Menu.getApplicationMenu()?.popup({ window: mainWindow });
}

async function askRestart() {
  const options = {
    type: 'question',
    title: 'Asciilands',
    message: 'This takes effect after a restart.',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  };
  const { response } = await (liveWindow(mainWindow) ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options));
  if (response === 0) restart();
}

async function toggleSetting(key, item) {
  settings[key] = item.checked;
  saveSettings();
  await askRestart();
}

// Logins are cookies in the app's own profile (the default session, kept on
// disk in userData). They are written out before the app leaves, so the
// player is still signed in at the next start. A change to the game
// account still waiting to go to the shared store is written then too.
const flushCookies = () => Promise.all([
  electronSession.defaultSession.cookies.flushStore().catch(() => {}),
  shared ? Promise.race([shared.flush(), new Promise(r => setTimeout(r, SHARED_WAIT_MS))]).catch(() => {}) : null,
]);

// ---------------------------------------------------------------- the shared account
// The game account (its sign-in cookies only) is shared with the modloader
// build through %APPDATA%\Asciiwraps Shared\account.json, encrypted for this
// Windows user (shared-account.js, docs/side-by-side.md). Off with
// --no-shared-account; --shared-account-dir=<folder> puts it elsewhere (tests).
// An updater test build uses a folder of its own (its "sharedDir", else
// <its appData>\Asciiwraps Shared, else "shared-account" beside its
// profile), never the player's.
const SHARED_WAIT_MS = 8000;
let shared = null;
function startSharedAccount() {
  try {
    const testDir = !UPDATE_TEST ? null : UPDATE_TEST.sharedDir || (UPDATE_TEST.appData ? sharedAccount.defaultDir(UPDATE_TEST.appData)
      : path.join(path.dirname(UPDATE_TEST.userData), 'shared-account'));
    shared = sharedAccount.attach({
      session: electronSession.defaultSession, appData: app.getPath('appData'), argv: process.argv, userData: app.getPath('userData'),
      writer: `asciilands-desktop ${version} (stable)`, log: t => console.log(t), testDir,
    });
  } catch (err) {
    console.error('shared account: could not start:', err && err.message || err);
    shared = null;
  }
}

async function restart() {
  await flushCookies();
  app.relaunch();
  app.exit(0);
}

// Performance > Frame rate limit. Default and the numbers switch live; only
// "Unlimited" (which turns V-Sync off with Chromium switches) needs a restart.
async function setFrameCap(value) {
  const before = settings.frameCap;
  settings.frameCap = value;
  saveSettings();
  gamePage.setFrameCap(value);
  Menu.setApplicationMenu(buildMenu());
  if ((before === 'unlimited') !== (value === 'unlimited')) await askRestart();
}

// The limits offered are the screen's refresh rate divided by 1 to 4, so every
// frame shown lasts the same number of screen refreshes (a limit that does
// not divide it shows frames for uneven times, which looks like stutter).
// The rate is that of the screen the window is on, else the main screen.
function refreshRate() {
  try {
    const display = mainWindow && !mainWindow.isDestroyed()
      ? screen.getDisplayMatching(mainWindow.getBounds()) : screen.getPrimaryDisplay();
    const hz = Number(display && display.displayFrequency);
    return Number.isFinite(hz) && hz >= 20 && hz <= 1000 ? hz : 60;
  } catch { return 60; }
}
// Never below 20 a second (gamePage.MIN_FRAME_CAP): the game's loop also
// sends the player's position, 20 times a second.
const capText = n => String(Math.round(n * 100) / 100);
const frameCapChoices = (hz = refreshRate()) => [1, 2, 3, 4].map(k => hz / k).filter(n => n >= gamePage.MIN_FRAME_CAP).map(capText);
// A saved number that is not one of the choices becomes the nearest one; one
// below the lowest limit allowed becomes the default.
let lowCapNoted = false;
function fitFrameCap(value, hz = refreshRate()) {
  if (!/^\d/.test(value)) return value;
  const n = Number(value);
  if (!(n >= gamePage.MIN_FRAME_CAP)) {
    if (!lowCapNoted) { lowCapNoted = true; console.log(`settings: frame rate limit ${value} is below ${gamePage.MIN_FRAME_CAP}; using the default`); }
    return 'default';
  }
  return frameCapChoices(hz).reduce((best, c) => (Math.abs(Number(c) - n) < Math.abs(Number(best) - n) ? c : best));
}
function frameCapMenu() {
  const hz = refreshRate();
  const choices = frameCapChoices(hz);
  const current = fitFrameCap(settings.frameCap, hz);
  const item = (value, label) => ({ label, type: 'radio', checked: current === value, click: () => setFrameCap(value) });
  return [
    item('default', 'Default (follow the screen, V-Sync on)'),
    ...choices.map((value, i) => item(value, `${value} fps${i ? ` (every ${i + 1}${['', 'nd', 'rd', 'th'][i]} screen refresh)` : ' (the screen\'s rate)'}`)),
    item('unlimited', 'Unlimited (V-Sync off: can stutter badly, not recommended)'),
  ];
}

// Items added by extras go at the end of their menu, after a separator.
function withExtras(label, items) {
  const added = (extras.menus.get(label) || []).flatMap(fn => {
    try { return fn() || []; } catch (err) { console.error('extras: menu failed:', err.message); return []; }
  });
  return added.length ? [...items, { type: 'separator' }, ...added] : items;
}

function buildMenu() {
  const template = [
    {
      label: 'Game',
      submenu: withExtras('Game', [
        { label: 'Back to game', accelerator: 'Ctrl+Shift+H', click: () => mainWindow?.loadURL(GAME_URL) },
        { label: 'Reload', accelerator: 'Ctrl+R', click: () => mainWindow?.webContents.reload() },
        { label: 'Reload and clear cache', accelerator: 'Ctrl+Shift+R', click: () => mainWindow?.webContents.reloadIgnoringCache() },
        { type: 'separator' },
        { label: 'Fullscreen', accelerator: 'F11', click: () => mainWindow?.setFullScreen(!mainWindow.isFullScreen()) },
        { type: 'separator' },
        { role: 'quit' },
      ]),
    },
    {
      label: 'Performance',
      submenu: withExtras('Performance', [
        { label: 'Frame rate limit', submenu: frameCapMenu() },
        {
          label: 'Larger JS memory nursery (fewer GC pauses, uses a little more memory)',
          type: 'checkbox',
          checked: !!settings.jsNursery,
          click: item => toggleSetting('jsNursery', item),
        },
        {
          label: 'Render at 100% display scale (fewer pixels on high-DPI screens)',
          type: 'checkbox',
          checked: settings.scale100,
          click: item => toggleSetting('scale100', item),
        },
      ]),
    },
    {
      label: 'Help',
      submenu: withExtras('Help', [
        { label: 'Asciilands wiki', click: () => openOutside('https://wiki.asciilands.io/') },
        { label: 'Asciilands terms', click: () => openOutside('https://asciilands.io/terms') },
        { type: 'separator' },
        // Works in the world too, where the game keeps Alt for the cursor.
        { label: 'Open this menu at the mouse', accelerator: 'Ctrl+Shift+M', registerAccelerator: false, click: popupMenu },
        { type: 'separator' },
        { label: `Asciilands Desktop ${version}`, enabled: false },
      ]),
    },
  ];
  for (const [label] of extras.menus) {
    if (!template.some(menu => menu.label === label)) template.push({ label, submenu: withExtras(label, []) });
  }
  return Menu.buildFromTemplate(template);
}

// ---------------------------------------------------------------- updates
// update.js does the list, the download and the checks; here are the boxes,
// the progress in the taskbar and the quitting. Everything is logged to
// userData\update\update.log.
let updater = null;
const deferred = () => { let resolve; const p = new Promise(r => { resolve = r; }); p.resolve = () => resolve(); return p; };
const windowShown = deferred();
const appStarted = deferred();      // the game window loaded something (the start guard's mark)
const updateLogFile = path.join(app.getPath('userData'), 'update', 'update.log');
function updateLog(text) {
  console.log('update: ' + text);
  try {
    fs.mkdirSync(path.dirname(updateLogFile), { recursive: true });
    try { if (fs.statSync(updateLogFile).size > updateLib.LIMITS.log) fs.renameSync(updateLogFile, updateLogFile + '.1'); } catch {}
    fs.appendFileSync(updateLogFile, `${new Date().toISOString()}  ${version}  ${text}\n`);
  } catch {}
}
// A box parented to the game window. In an updater test build with an
// answer (ASCIIWRAPS_UPDATE_TEST_ANSWER=update|later, else the build's own),
// no box: the answer is taken from there and logged (test runs must not
// take the focus).
async function updateBox(options) {
  const answer = UPDATE_TEST ? (process.env.ASCIIWRAPS_UPDATE_TEST_ANSWER || UPDATE_TEST.answer) : '';
  if (answer === 'update' || answer === 'later') {
    const response = options.buttons && options.buttons.length > 1 ? (answer === 'update' ? 0 : 1) : 0;
    updateLog(`test build: box "${options.message}" answered ${response} (${answer})${options.detail ? ' | ' + options.detail.replace(/\n+/g, ' / ') : ''}`);
    return { response };
  }
  const win = liveWindow(mainWindow);
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}
const megabytes = bytes => `${Math.max(1, Math.round(bytes / 1048576))} MB`;

function startUpdates() {
  updater = updateLib.create({
    userData: app.getPath('userData'),
    execPath: process.execPath,
    env: process.env,
    version,
    channel: updateLib.channelOf(pkgJson),
    isPackaged: app.isPackaged,
    keys: UPDATE_TEST ? [UPDATE_TEST.publicKeyPem] : [require('./update-key.js').PUBLIC_KEY_PEM],
    ...(UPDATE_TEST ? { indexUrl: UPDATE_TEST.baseUrl + updateLib.INDEX_FILE, testOrigin: UPDATE_TEST.origin } : {}),
    extraArgs: process.argv.filter(a => a.startsWith('--user-data-dir=') || a.startsWith('--shared-account-dir=') || a === '--no-shared-account'),
    logFile: updateLogFile,
    log: updateLog,
    electron: process.versions.electron,
    boot: boot ? { shippedVersion: boot.shippedVersion, code: boot.code, reason: boot.reason, stale: boot.stale } : null,
  });
  if (UPDATE_TEST) updateLog(`TEST BUILD: the list comes from ${UPDATE_TEST.baseUrl}, signed with a test key`);
  const arrived = updater.started();
  if (app.isPackaged) updateLog(`started ${version}${boot && boot.code ? ` (code update; shipped ${boot.shippedVersion})` : ''}, pid ${process.pid}; this copy: ${JSON.stringify(updater.install())}`);
  // An installer copy's Apps & features entry shows the version that runs.
  appStarted.then(() => updater.syncAppsEntry()).catch(() => {});
  (async () => {
    if (arrived && !arrived.ok) {
      await windowShown;
      await updateBox({
        type: 'warning', title: 'Asciilands Desktop update', noLink: true, buttons: ['OK'],
        message: `The update to ${arrived.to} did not finish, so this is still ${version}.`,
        detail: `${arrived.why ? `The new code was not used: ${arrived.why}.\n\n` : ''}Nothing else was changed. The app offers the update again below.\n\nLog: ${updateLogFile}`,
      });
    }
    const offer = await updater.check();
    if (!offer) return;
    await windowShown;
    await askUpdate(offer);
  })().catch(err => updateLog('failed: ' + (err && err.stack || err)));
}

async function askUpdate(offer) {
  const plan = updater.plan();
  const size = (plan.how === 'installer' ? offer.assets.installer : plan.how === 'portable' ? offer.assets.portable : null)?.size || 0;
  const how = {
    code: `This is a small update (${Math.max(1, Math.round((plan.size || 0) / 1024))} KB): it downloads in a few seconds, then the game restarts by itself.`,
    installer: `The new version (${megabytes(size)}) downloads in the background while you play. Then the game closes, the new version installs itself and the game starts again.`,
    portable: `The new version (${megabytes(size)}) downloads in the background while you play. Then the game closes, this exe is replaced with the new one and the game starts again.`,
    page: `${plan.why || 'This copy cannot replace itself.'} Update opens the download page in your browser.`,
  }[plan.how];
  const { response } = await updateBox({
    type: 'info',
    title: 'Asciilands Desktop update',
    message: `Asciilands Desktop is out of date: ${version} \u2192 ${offer.version}.`,
    detail: [...(offer.notes ? [offer.notes, ''] : []), how, 'Your settings and logins are kept.', '', 'Do you want to update now?'].join('\n'),
    buttons: ['Update', 'Not now'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) { updateLog(`the player chose Not now (${offer.version})`); return; }
  updateLog(`the player chose Update (${offer.version}, ${plan.how})`);
  const progress = (received, total) => {
    const win = liveWindow(mainWindow);
    if (win && total) win.setProgressBar(Math.min(1, received / total));
  };
  const result = await updater.update({ onProgress: progress });
  liveWindow(mainWindow)?.setProgressBar(-1);
  if (result.how === 'page') {
    if (UPDATE_TEST) updateLog(`test build: would open ${result.page}`);    // a test run never opens the browser
    else openOutside(result.page);
    return;
  }
  if (!result.ok) {
    await updateBox({
      type: 'error', title: 'Asciilands Desktop update', noLink: true, buttons: ['OK'],
      message: 'The update could not be installed.',
      detail: `${result.error}\n\nNothing was changed; the app asks again at the next start.\n\nLog: ${updateLogFile}`,
    });
    return;
  }
  // A code update: stored and checked; the app starts again and boot.js runs it.
  if (result.how === 'code') {
    try {
      await result.run();
      updateLog(`the code update ${offer.version} is stored; restarting`);
      await flushCookies();
      await updater.relaunch(app);
    } catch (err) {
      updateLog(`the app could not start again by itself: ${err && err.message || err}`);
      await updateBox({
        type: 'info', title: 'Asciilands Desktop update', noLink: true, buttons: ['OK'],
        message: `The update to ${offer.version} is ready.`,
        detail: `Close the game and start it again to finish it.\n\nLog: ${updateLogFile}`,
      });
      return;
    }
    for (const w of BrowserWindow.getAllWindows()) { try { w.destroy(); } catch {} }
    app.exit(0);
    return;
  }
  // The installer, or the portable exe's helper: started, then the app quits.
  try { await result.run(); }
  catch (err) {
    updateLog(`the ${result.how === 'installer' ? 'installer' : 'helper'} did not start: ${err.message}`);
    await updateBox({
      type: 'error', title: 'Asciilands Desktop update', noLink: true, buttons: ['OK'],
      message: 'The update could not be installed.',
      detail: `${err.message}\n\nNothing was changed; the app asks again at the next start.\n\nLog: ${updateLogFile}`,
    });
    return;
  }
  updateLog(`the ${result.how === 'installer' ? 'installer' : 'helper'} runs; the app quits now`);
  quitForUpdate();
}
// Logins written out, every window closed (so nothing holds the app open),
// and out; at worst after 10 s.
async function quitForUpdate() {
  setTimeout(() => app.exit(0), 10000);
  await flushCookies();
  for (const w of BrowserWindow.getAllWindows()) { try { w.destroy(); } catch {} }
  app.quit();
}

// ---------------------------------------------------------------- lifecycle
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = liveWindow(mainWindow);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    if (!QUIET) win.focus();
  });
  app.whenReady().then(() => {
    // Logged once, to see whether something (a screen reader, an
    // accessibility tool) has switched it on; it is never changed here.
    console.log('accessibility support:', app.isAccessibilitySupportEnabled() ? 'on' : 'off');
    settings.frameCap = fitFrameCap(settings.frameCap);
    saveSettings();                 // writes out an updated or new settings file
    gamePage.setFrameCap(/^\d+(\.\d+)?$/.test(settings.frameCap) ? Number(settings.frameCap) : null);
    Menu.setApplicationMenu(buildMenu());
    startSharedAccount();
    createMainWindow();
    startUpdates();
  });
  app.on('window-all-closed', () => app.quit());
  // A game account change still waiting (a sign-out just before quitting)
  // goes to the shared store first.
  let quitting = false;
  app.on('before-quit', event => {
    if (quitting || !shared || !shared.pending()) return;
    event.preventDefault();
    quitting = true;
    Promise.race([shared.flush(), new Promise(r => setTimeout(r, SHARED_WAIT_MS))]).catch(() => {}).finally(() => app.quit());
  });
}
