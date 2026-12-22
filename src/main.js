'use strict';
/* Asciilands Desktop: a dedicated window for the official web client.
   Unofficial: not made by or affiliated with the Asciilands developers.

   The app chooses how Chromium runs (GPU, throttling, frame pacing) and where
   links open. A theme with its own sounds or music adds theme-audio.js
   (Mods > Theme sounds and music), which only chooses audio: it sees which
   sound the game is about to play and where the player is, and plays the
   theme's file. The position readout (Mods > Position readout) shows the
   player's own region and position in one line; it reads nothing else and
   sends nothing. The game optimizations (bundled mods, switched in Configure;
   Performance > Game optimizations... opens it) only change how much work
   the page does to show the same thing. The frame-rate
   limit (Performance menu) paces the game's own loop, which also runs its
   network and sends the player's position 20 times a second; so it never
   goes below 20 frames a second.
   The instant-panels mod only shows the game's own menu window sooner, with
   a loading line, while the game waits for the server.
   Script mods (scriptmods.js) run only when the player has switched them on
   and approved them, each in its own isolated world; signed ones reach the
   network only through the broker (mod-broker.js). Mods live in the mods
   folder; the ones shipped with the app (builtin-mods\, the game
   optimizations) are put there at every start before the launcher shows.
   Only Verified mods may change the game's code (patches, page, css).
   The mod index (mod-index.js, docs/app/mod-index.md): at each launch the app
   fetches two signed lists from the GitHub repository, the mods it can
   download and the mods that were removed. Removed mods are uninstalled and
   blocked; with "Auto update optimizations" on (the default) the
   optimization mods are downloaded when missing and kept up to date, and
   with "Auto update mods" on (the default) the other index mods the player
   downloaded are updated. Offline, it starts with what is installed.
   Share links (share-receive.js, share-link.js): the app handles
   asciiwraps://uri/<route>/<data> links (the route names a mod in the
   signed uri.json), for Verified mods that declare "share"; each one is
   shown to the player and goes to the mod only when they accept it (its
   share handler, share-handler.js, or the inbox). Started by a link alone,
   the app runs link-only: no launcher and no game, just the question and
   the handler, then it quits; started normally meanwhile, it opens the
   launcher and keeps running.
   The loader's own updates (loader-update.js, docs/app/updates.md): at
   each launch of the released app, a signed list of the latest release on
   its channel; when it is newer, the launcher's home screen says so and has
   an Update button. Nothing is downloaded or replaced until it is pressed.
   A release is a zip or a Setup exe (an installed copy); most updates are
   code updates, run by the entry point (boot.js), which decided what runs
   (global.asciiwrapsBoot) and then loaded this file.
   The app starts with the launcher (launcher/): Play, Configure themes and
   mods, Recommended settings (recommend.js: the game's own video settings,
   written only when the player presses Apply) and Uninstall. The Configure
   screen is also reachable from the game (Mods > Configure themes and mods). */
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, screen, clipboard, safeStorage, session: electronSession } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// A profile folder given on the command line (--user-data-dir=...) is used
// for settings and logins too, so a test run never touches the real profile.
{
  const arg = process.argv.find(a => a.startsWith('--user-data-dir='));
  if (arg) app.setPath('userData', path.resolve(arg.slice('--user-data-dir='.length)));
}

// Its own taskbar group, pins and notifications: without this Electron makes an id from the product
// name, which the stable app has too (docs/app/side-by-side.md).
app.setAppUserModelId('io.github.sickbadassdragon.asciiwraps.modloader');

const paths = require('./paths.js');
// Data kept beside the exe by older versions is copied into userData once,
// before mods.js reads the folders.
require('./migrate.js').run();
const mods = require('./mods.js');
const installer = require('./pack-install.js');
const scriptmods = require('./scriptmods.js');
const modIndexLib = require('./mod-index.js');
const broker = require('./mod-broker.js');
const recommend = require('./recommend.js');
const uninstall = require('./uninstall.js');
const sharedAccount = require('./shared-account.js');
const loaderUpdateLib = require('./loader-update.js');
const { replaceFile } = require('./themes.js');
const shareReceive = require('./share-receive.js');
const { pathToFileURL } = require('url');
const { version } = require('../package.json');
const { DISPLAY_NAME } = require('./app-name.js');
const testBuild = require('./test-build.js');

// What the entry point (boot.js) decided: { shippedVersion, version, code,
// reason, stale, loaded(), skip() }. Null when this file is started without it.
const boot = global.asciiwrapsBoot && typeof global.asciiwrapsBoot === 'object' ? global.asciiwrapsBoot : null;
// A test build of the installer and updates (test-build.js), else null.
const TEST = testBuild.current();

const GAME_URL = 'https://asciilands.io/play/';
const GAME_HOST = /(^|\.)asciilands\.(io|com)$/;
const DISCORD_HOST = /(^|\.)discord(app)?\.com$/;
// Discord pages that are part of signing in. Other Discord links (invites,
// channels) open in the normal browser, where the player is already signed in.
const DISCORD_LOGIN_PATH = /^\/(oauth2|api\/(v\d+\/)?oauth2|login|register|verify)(\/|$)/;
// The game's own sign-in page for signing in in another tab (with a code).
// Google refuses embedded browsers, so the google-signin patch
// (game-patches.js) sends Google sign-in here, and it opens in the player's
// normal browser; the game then waits for it with the code it shows.
const BROWSER_SIGNIN_PATH = /^\/play\/browserlands\/signin(\.html)?$/;
// The game's front page, asked for as a new window (the sign-in dialog's
// "Play on asciilands.io"): the normal browser too, not a second game here.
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
    const mod = require(file);
    const setup = typeof mod === 'function' ? mod : mod && mod.setup;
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
  mods: true,
  themeAudio: true,
  positionReadout: true,
  // The old Performance-menu switches, no longer in the menu: read only when
  // the bundled mods are first put in the mods folder (off there turns the
  // matching mods off: mod-folder.js LEGACY_SETTINGS).
  gamePatches: true,
  instantPanels: true,
  jsNursery: null,            // larger young-generation heap; decided once on the first start (see below)
  soundPack: null,            // Mods > Sound pack: a pack's folder name in sounds\, or null for none
  autoUpdateLooks: true,      // Configure: "Auto update themes and sound packs": update the ones installed when the index lists a newer version
  autoUpdateOptimizations: true, // Configure: "Auto update optimizations": download and update the index's autoDownload mods (mod-index.js)
  autoUpdateMods: true,       // Configure: "Auto update mods": update the other index mods the player downloaded; removals apply either way
  developerMode: false,       // Recommended settings: "Developer mode": trusts this PC's own signing key (device-key.js) and shows Configure > Developer
};
const valid = {
  frameCap: v => v === 'default' || v === 'unlimited' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) && Number(v) > 0),
  jsNursery: v => typeof v === 'boolean',
  soundPack: v => v === null || installer.isInstallId(v),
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
// Written beside it first, then put in its place: a PC that loses power (or
// an app that is ended) half-way never leaves a broken file, which the next
// start would read as "no settings".
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    replaceFile(settingsPath, JSON.stringify({ ...otherSettings, ...settings }, null, 2));
  } catch (err) {
    console.error('settings: could not save:', err.message);
  }
}

const setupExtras = loadExtras();
let mainWindow = null;
let nextWorld = 1400;
const host = {
  appVersion: version,
  gameUrl: GAME_URL,
  isGameUrl: url => isGameUrl(url),
  paths: {
    appRoot: paths.appRoot, themes: paths.themesDir, bundledThemes: paths.bundledThemesDir, mods: paths.modsDir,
    // Script mods share the mods folder now (one folder per mod).
    sounds: paths.soundsDir, scriptMods: paths.modsDir, userData: app.getPath('userData'),
  },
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
  // See mods.addInjection: { id, main?, isolated?, css?, stopMain?, stopIsolated?, enabled() }.
  addPageScript: spec => mods.addInjection(spec),
  isolatedWorld: () => nextWorld++,
  onAssetLoaded: fn => mods.onAsset(fn),
  assetPath: url => mods.assetPath(url),
  allowNavigation(fn) { if (typeof fn === 'function') extras.navigation.push(fn); },
  getMainWindow: () => mainWindow,
  themeState: () => mods.themeState(),
  // The theme used while none has been chosen yet (normally Original).
  setDefaultTheme: id => mods.setDefaultTheme(id),
  diagnostics: () => mods.diagnostics(),
  rebuildMenu: () => updateMenu(),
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

// Theme sounds and music are read from disk through this scheme, streamed
// and in byte ranges, instead of being handed to the page as one encoded
// block on the app's main thread (see mods.serveThemeAudio).
mods.registerSchemes();

// ---------------------------------------------------------------- link rules
function parse(url) { try { return new URL(url); } catch { return null; } }

function isGameUrl(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && GAME_HOST.test(u.hostname);
}
function isDiscordLogin(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && DISCORD_HOST.test(u.hostname) && DISCORD_LOGIN_PATH.test(u.pathname);
}
function isDiscord(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && DISCORD_HOST.test(u.hostname);
}
function opensInBrowser(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && GAME_HOST.test(u.hostname) && (BROWSER_SIGNIN_PATH.test(u.pathname) || PLAY_PATH.test(u.pathname));
}
function extraAllows(url) {
  return extras.navigation.some(fn => { try { return !!fn(url); } catch { return false; } });
}
function openOutside(url) {
  const u = parse(url);
  if (u && (u.protocol === 'https:' || u.protocol === 'http:')) shell.openExternal(u.href);
}
// A link the page itself opens. While a script mod runs in the game window,
// the player sees the address first: a mod could otherwise send data out by
// opening the default browser at an address of its choosing.
let askingLink = false;
async function openOutsideFrom(contents, url) {
  const u = parse(url);
  if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:')) return;
  if (!mainWindow || contents !== mainWindow.webContents || !scriptmods.anyRunning()) return openOutside(url);
  if (askingLink) return;
  askingLink = true;
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: 'Asciilands',
      message: 'Open this link in your browser?',
      detail: `${u.href.length > 500 ? u.href.slice(0, 497) + '...' : u.href}\n\nA script mod is on, so links the page opens are shown to you first.`,
      buttons: ['Open', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) openOutside(u.href);
  } finally { askingLink = false; }
}

const permissionSessions = new WeakSet();   // sessions given the permission rules
app.on('web-contents-created', (_event, contents) => {
  mods.track(contents);

  // New windows: the game's own pages and Discord sign-in stay in the app.
  // The game's sign-in-with-a-code page and its front page go to the normal browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (opensInBrowser(url)) { openOutside(url); return { action: 'deny' }; }
    if (isGameUrl(url) || isDiscordLogin(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000, height: 800, autoHideMenuBar: true, backgroundColor: '#000000',
          webPreferences: { devTools: allowDevTools },
        },
      };
    }
    openOutsideFrom(contents, url);
    return { action: 'deny' };
  });

  // Same-window navigation: the game and the Discord sign-in round trip only.
  const guard = (event, url) => {
    if (isGameUrl(url) || isDiscord(url) || extraAllows(url)) return;
    event.preventDefault();
    openOutsideFrom(contents, url);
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

// ---------------------------------------------------------------- windows
// Quiet mode, from source only (ASCIIWRAPS_QUIET=1; a packaged app ignores
// it; a test build is always quiet): for test runs on a PC that is in use. Every window is shown without
// taking the focus (showInactive), at 1024x640, never maximized or focused,
// and the game window is muted.
const QUIET = (!app.isPackaged && process.env.ASCIIWRAPS_QUIET === '1') || !!TEST;
function showWindow(win, { maximize = false } = {}) {
  if (!liveWindow(win)) return;
  if (QUIET) { win.setSize(1024, 640); win.showInactive(); return; }
  if (maximize) win.maximize();
  win.show();
}
const focusWindow = win => { if (!QUIET) liveWindow(win)?.focus(); };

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
      // Only the app's own Ctrl+Shift shortcuts (see watchShortcuts) and
      // dropped files (see watchDrops).
      preload: path.join(__dirname, 'preload.js'),
      // and the installed script mods' ids and worlds (scriptmods.js), for
      // their bridges, and the app's version (window.__asciiwrapsVersion on
      // the game page, which the asciiwraps-report system mod puts in /fpsreport).
      additionalArguments: ['--asciiwraps-shortcuts=' + shortcutKeys().join(','), scriptmods.preloadArgument(), '--asciiwraps-version=' + app.getVersion()],
    },
  });
  if (QUIET) mainWindow.webContents.setAudioMuted(true);
  mainWindow.once('ready-to-show', () => showWindow(mainWindow, { maximize: true }));
  mainWindow.on('close', flushCookies);
  mainWindow.on('closed', () => {
    mainWindow = null;
    // Closing the game quits, as before: a Configure window opened from it
    // goes with it.
    if (configureWindow && !configureWindow.isDestroyed()) configureWindow.close();
  });
  // On a screen with another refresh rate, a number limit moves to the
  // nearest one that divides it.
  let lastHz = 0;
  mainWindow.on('moved', () => {
    const hz = refreshRate();
    if (hz === lastHz) return;
    lastHz = hz;
    const fitted = fitFrameCap(settings.frameCap, hz);
    if (fitted !== settings.frameCap) { settings.frameCap = fitted; saveSettings(); mods.setFrameCap(fitted); }
    updateMenu();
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

  // The page's process ended (out of memory, a graphics driver fault): without this the window stays
  // dead and blank.
  mainWindow.webContents.on('render-process-gone', async (_e, details) => {
    const reason = (details && details.reason) || 'gone';
    if (reason === 'clean-exit' || !liveWindow(mainWindow)) return;
    console.error(`game page: its process ended (${reason})`);
    const { response } = await box(mainWindow, {
      type: 'warning',
      title: 'Asciilands',
      message: 'The game stopped working.',
      detail: `Its page closed unexpectedly (${reason}). Reload takes you back to the title screen.`,
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) liveWindow(mainWindow)?.loadURL(GAME_URL); else app.quit();
  });

  // The game page is loaded only once the request interception (patches,
  // theme files) and the early off-key script are in place: its first
  // scripts are asked for soon after the page itself, and a script fetched
  // before the interception is on goes unpatched.
  const intercepting = mods.attach(mainWindow.webContents);
  broker.installBackstop(mainWindow.webContents);
  watchShortcuts(mainWindow.webContents);
  watchDrops(mainWindow.webContents);
  const win = mainWindow;
  // The account shared with the stable app is taken in first, so the game starts signed in to it
  // (never more than a few seconds' wait).
  const accountReady = shared ? Promise.race([shared.ready, new Promise(r => setTimeout(r, SHARED_WAIT_MS))]) : null;
  Promise.all([intercepting, accountReady]).then(() => { if (liveWindow(win)) win.loadURL(GAME_URL); });
  launcherChanged();
}

// ---------------------------------------------------------------- launcher
// launcher/launcher.html, a local page with its own preload
// (launcher-preload.js) that can only make the calls handled below. Two
// windows show it: the launcher at start (Play, Configure, Recommended
// settings, Uninstall), and the Configure window opened from the game. Each
// is sandboxed, has no menu, and cannot navigate or open windows.
const LAUNCHER_PAGE = path.join(__dirname, 'launcher', 'launcher.html');
const LAUNCHER_URL = pathToFileURL(LAUNCHER_PAGE).href.toLowerCase();
let launcherWindow = null;
let modIndex = null;                // mod-index.js, made at start
let loaderUpdate = null;            // loader-update.js, made at start
let deviceKey = null;               // device-key.js: this PC's own mod signing key, made at start
let share = null;                   // share-receive.js, made at start
const shareArgvs = [];              // second starts' command lines that came before it
// Started by a share link alone (asciiwraps://...): no launcher, no game;
// quits when the links are done (leaveLinkOnly: a normal start meanwhile).
let linkOnly = process.argv.some(a => require('./share-link.js').looksLikeAppUrl(a));
let startFull = null;               // the rest of a normal start, set when ready
function leaveLinkOnly() {
  if (!linkOnly) return;
  linkOnly = false;
  console.log('share: leaving link-only mode');
  if (startFull) startFull();
}
let configureWindow = null;
let launcherNarrowBounds = null;   // the launcher's size before Configure widened it

function createLauncherWindow(mode) {
  const configure = mode === 'configure';
  const win = new BrowserWindow({
    // The launcher is a narrow column: the picture above a stack of buttons.
    width: configure ? 900 : 520,
    height: configure ? 760 : 540,
    minWidth: configure ? 600 : 440,
    minHeight: 460,
    show: false,
    backgroundColor: '#d4d0c8',
    title: configure ? 'Configure themes and mods' : DISPLAY_NAME,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: allowDevTools,
      spellcheck: false,
      // Its own in-memory session: the launcher sees none of the game's
      // cookies or storage.
      partition: 'asciiwraps-launcher',
      preload: path.join(__dirname, 'launcher', 'launcher-preload.js'),
    },
  });
  win.setMenu(null);
  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const block = event => event.preventDefault();
  contents.on('will-navigate', block);
  contents.on('will-redirect', block);
  contents.on('will-attach-webview', block);
  win.once('ready-to-show', () => showWindow(win));
  win.on('closed', () => {
    if (launcherWindow === win) { launcherWindow = null; launcherNarrowBounds = null; }
    if (configureWindow === win) configureWindow = null;
  });
  win.loadFile(LAUNCHER_PAGE, { query: { window: configure ? 'configure' : 'launcher' } });
  if (configure) configureWindow = win; else launcherWindow = win;
  return win;
}

// Mods > Configure themes and mods...
function openConfigureWindow() {
  if (configureWindow && !configureWindow.isDestroyed()) {
    if (configureWindow.isMinimized()) configureWindow.restore();
    focusWindow(configureWindow);
    return;
  }
  createLauncherWindow('configure');
}

// A share link for a mod the player lacks: Browse mods, in the launcher if
// it is open, else in the Configure window.
function openBrowseMods() {
  leaveLinkOnly();
  const win = liveWindow(launcherWindow) || liveWindow(configureWindow) || createLauncherWindow('configure');
  const send = () => { if (liveWindow(win)) win.webContents.send('launcher:open-browse'); };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
  if (win.isMinimized()) win.restore();
  focusWindow(win);
}

const liveWindow = w => (w && !w.isDestroyed() ? w : null);
const launcherWindows = () => [launcherWindow, configureWindow].filter(liveWindow);

// The game window's menu. Windows puts the application menu on every open
// window, so it is taken off the launcher windows again: they have none.
function updateMenu() {
  Menu.setApplicationMenu(buildMenu());
  for (const w of launcherWindows()) w.setMenu(null);
}

// The window a launcher call came from, or null: only the launcher page's
// own main frame, in one of the two launcher windows.
function launcherSender(event) {
  const contents = event.sender;
  const win = launcherWindows().find(w => w.webContents === contents);
  if (!win) return null;
  if (event.senderFrame && event.senderFrame !== contents.mainFrame) return null;
  if (contents.getURL().split(/[?#]/)[0].toLowerCase() !== LAUNCHER_URL) return null;
  return win;
}

// Tells every launcher window to read the state again.
function launcherChanged() {
  for (const w of launcherWindows()) w.webContents.send('launcher:changed');
}

function launcherState(win) {
  const themes = mods.themeState();
  const packs = mods.packState();
  return {
    mode: win === configureWindow ? 'configure' : 'launcher',
    version,
    name: DISPLAY_NAME,
    gameOpen: !!liveWindow(mainWindow),
    modsEnabled: settings.mods,
    themes: { active: themes.active || null, list: themes.list.map(t => ({ id: t.id, name: t.name, version: t.version, author: t.author })) },
    packs: { active: packs.active || null, chosen: packs.chosen || null, list: packs.list.map(p => ({ id: p.id, name: p.name, version: p.version, author: p.author })) },
    scriptMods: scriptmods.list(),
    allowUnsigned: scriptmods.getAllowUnsigned(),
    developerMode: settings.developerMode,
    // Only whether there is a key and whether it is encrypted: nothing of the key itself is
    // ever shown in the launcher, not even a fingerprint (a screen share could catch it).
    deviceKey: settings.developerMode && deviceKey ? (({ exists, encrypted }) => ({ exists, encrypted }))(deviceKey.info()) : null,
    modIndex: modIndex ? {
      autoUpdate: { optimizations: settings.autoUpdateOptimizations, mods: settings.autoUpdateMods, looks: settings.autoUpdateLooks },
      available: modIndex.available(),
      availableLooks: modIndex.availableLooks(),
      notices: modIndex.notices(),
      status: modIndex.status(),
    } : null,
    // The loader's own update (home screen: the out-of-date line and Update).
    loaderUpdate: loaderUpdate ? (({ state, current, latest, notes, how, download, received, total, error }) => ({ state, current, latest, notes, how, download, received, total, error }))(loaderUpdate.status()) : null,
  };
}

// Recommended settings. The proposal is kept here; Apply writes what was
// proposed (never values from the page), and Undo puts back exactly what
// Apply found.
let proposal = null;                // recommend(), withEtched()
let lastApplied = null;             // { key: value before, or null: it was not set }

async function hardwareInput(win) {
  let info = null;
  try { info = await app.getGPUInfo('complete'); } catch (err) { console.warn('recommend: no GPU info:', err.message); }
  const display = liveWindow(win) ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  // display.size is in DIPs; recommend.physical() turns it back into pixels.
  const { width, height } = display.size;
  const scaleFactor = display.scaleFactor || 1;
  return {
    cores: os.cpus().length,
    memBytes: os.totalmem(),
    gpu: recommend.classifyGpu(info),
    display: { width, height, scaleFactor },
  };
}
const shownRows = list => list.map(r => ({
  ...r, beforeText: recommend.describe(r.key, r.before), afterText: recommend.describe(r.key, r.after),
}));

async function proposeSettings(win) {
  proposal = null;
  const input = await hardwareInput(win);
  let rec = recommend.recommend(input);
  let before;
  try { before = await recommend.readStorage(); }
  catch (err) { return { ok: false, error: String(err && err.message || err), hardware: rec.hardware }; }
  rec = recommend.withEtched(rec, before);
  proposal = rec;
  console.log(`recommend: ${rec.hardware}: ${rec.summary}`);
  return { ok: true, hardware: rec.hardware, summary: rec.summary, rows: shownRows(recommend.rows(rec, before)), canUndo: !!lastApplied };
}

async function applySettings() {
  if (!proposal) return { ok: false, error: 'Nothing to apply. Open Recommended settings again.' };
  try {
    const now = await recommend.readStorage();
    const wanted = recommend.withEtched(proposal, now);   // Etched's World glyphs as they are now
    const changes = {};
    for (const [key, value] of Object.entries(wanted.values)) if (now[key] !== value) changes[key] = value;
    if (!Object.keys(changes).length) return { ok: true, rows: [], gameOpen: !!liveWindow(mainWindow) };
    const { before, after } = await recommend.writeStorage(changes);
    lastApplied = before;
    console.log('recommend: applied', JSON.stringify(after), 'was', JSON.stringify(before));
    const list = recommend.rows(wanted, before).filter(r => Object.hasOwn(changes, r.key)).map(r => ({ ...r, after: after[r.key], changes: true }));
    return { ok: true, rows: shownRows(list), gameOpen: !!liveWindow(mainWindow) };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

async function undoSettings() {
  if (!lastApplied) return { ok: false, error: 'There is nothing to undo.' };
  try {
    await recommend.writeStorage(lastApplied);
    console.log('recommend: undone, restored', JSON.stringify(lastApplied));
    lastApplied = null;
    return { ok: true, gameOpen: !!liveWindow(mainWindow) };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

// A theme or pack chosen in a launcher window: its reload question goes there.
let reloadAskParent = null;
async function fromLauncher(win, fn) {
  reloadAskParent = win;
  try { return await fn(); } finally { reloadAskParent = null; }
}

function registerLauncherIpc() {
  const handle = (channel, fn) => ipcMain.handle('launcher:' + channel, async (event, ...args) => {
    const win = launcherSender(event);
    if (!win) throw new Error('Not allowed.');
    return fn(win, ...args);
  });
  const isId = v => typeof v === 'string' && v.length > 0 && v.length <= 200;
  handle('state', win => {
    const state = launcherState(win);
    // The start guard (boot.js): this code got as far as a launcher that works.
    if (boot) boot.loaded();
    return state;
  });
  handle('play', win => {
    if (win !== launcherWindow) return { ok: false };
    if (!liveWindow(mainWindow)) createMainWindow();
    win.close();
    return { ok: true };
  });
  handle('setTheme', (win, id) => {
    if (id !== null && !(isId(id) && mods.themeState().list.some(t => t.id === id))) return { ok: false, error: 'No such theme.' };
    return fromLauncher(win, () => mods.setTheme(id)).then(() => ({ ok: true }));
  });
  handle('setSoundPack', (win, id) => {
    if (id !== null && !(isId(id) && mods.packState().list.some(p => p.id === id))) return { ok: false, error: 'No such sound pack.' };
    return fromLauncher(win, () => chooseSoundPack(id)).then(() => { launcherChanged(); return { ok: true }; });
  });
  // Configure > Delete for a theme or a sound pack (Original and None have
  // no Delete). Asked first, like a mod.
  const confirmDelete = async (win, title, message, detail) => (await box(win, {
    type: 'warning', title, message, detail, buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
  })).response === 0;
  handle('removeTheme', async (win, id) => {
    const theme = isId(id) && mods.themeState().list.find(t => t.id === id);
    if (!theme) return { ok: false, error: 'No such theme.' };
    const ok = await confirmDelete(win, 'Theme', `Delete the theme "${theme.name}"?`,
      (mods.themeState().active === id ? 'It is in use: Original takes over. ' : '')
      + 'You can install it again from its .theme or .zip file (Add files...).');
    if (!ok) return { ok: false, cancelled: true };
    const result = await fromLauncher(win, () => mods.removeTheme(id));
    updateMenu();
    launcherChanged();
    return result;
  });
  handle('removeSoundPack', async (win, id) => {
    const pack = isId(id) && mods.packState().list.find(p => p.id === id);
    if (!pack) return { ok: false, error: 'No such sound pack.' };
    const ok = await confirmDelete(win, 'Sound pack', `Delete the sound pack "${pack.name}"?`,
      `Its files are deleted from ${path.join(paths.soundsDir, id)}. `
      + (mods.packState().active === id ? 'It is in use: None takes over. ' : '')
      + 'You can install it again from its .asciisound or .zip file (Add files...).');
    if (!ok) return { ok: false, cancelled: true };
    if (mods.packState().active === id) await fromLauncher(win, () => chooseSoundPack(null));
    const result = await mods.removePack(id);
    updateMenu();
    launcherChanged();
    return result;
  });
  handle('setModEnabled', async (win, id, on) => {
    if (!isId(id)) return { ok: false, error: 'No such mod.' };
    const result = await scriptmods.setEnabled(id, on === true, { confirm: true, parent: win });
    updateMenu();
    return result;
  });
  handle('removeMod', async (win, id) => {
    const mod = isId(id) && scriptmods.list().find(m => m.id === id);
    if (!mod) return { ok: false, error: 'No such mod.' };
    const { response } = await box(win, {
      type: 'warning',
      title: 'Mod',
      message: `Delete the mod "${mod.name}"?`,
      detail: `Its files are deleted from ${path.join(paths.modsDir, mod.id)}. `
        + (mod.builtin
          ? 'It came with the app; it is not put back when the app starts again. You can switch it off instead to keep it.'
          : mod.fromIndex
            ? 'It came from the mod index; it is not downloaded again on its own. You can download it again from Browse mods, or switch it off instead to keep it.'
            : 'You can install it again from its .asciimod file, and approve it again.'),
      buttons: ['Delete', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return { ok: false, cancelled: true };
    return scriptmods.remove(id);
  });
  handle('setAllowUnsigned', (win, on) => scriptmods.setAllowUnsigned(on === true, win));
  // Developer mode (Recommended settings) and Configure > Developer: this
  // PC's own signing key (device-key.js). The private key goes only to the
  // clipboard, from here, after a warning; never to a renderer.
  const deviceSignedMods = () => scriptmods.list().filter(m => m.signer === 'device' || (m.problem && /signed on this PC/.test(m.problem)));
  const developerApplies = () => (deviceSignedMods().length && liveWindow(mainWindow) ? 'reload' : 'now');
  handle('setDeveloperMode', async (win, on) => {
    if (on !== true) {
      settings.developerMode = false;
      saveSettings();
      scriptmods.setDeveloperMode(false);
      launcherChanged();
      return { ok: true, developerMode: false, applies: developerApplies() };
    }
    if (settings.developerMode) return { ok: true, developerMode: true, applies: 'now' };
    const { response } = await box(win, {
      type: 'warning',
      title: 'Developer mode',
      message: 'Turn on Developer mode?',
      detail: [
        'Developer mode is for people who make mods. It unlocks:',
        '',
        '- a Developer section at the bottom of Configure themes and mods, with this PC\'s own mod signing key;',
        '- mods signed with that key ("Signed on this device") run on this PC like Verified mods: with the network addresses they list, changing the game\'s code, and without "Allow unsigned mods".',
        '',
        'Nobody checks mods signed with that key. They only run on this PC, and only while Developer mode is on: turning it off stops them.',
      ].join('\n'),
      buttons: ['Turn on', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return { ok: false, developerMode: false, cancelled: true };
    settings.developerMode = true;
    saveSettings();
    if (deviceKey) { try { deviceKey.ensure(); } catch (err) { console.error('device-key:', err.message); } }
    scriptmods.setDeveloperMode(true);
    launcherChanged();
    return { ok: true, developerMode: true, applies: developerApplies() };
  });
  const KEY_RISKS = [
    'Never share this key. Anyone who has it can make mods that run on this PC with full access:',
    '',
    '- read and change the game page;',
    '- act in the game as you;',
    '- send data to any address the mod lists;',
    '- change the game\'s code.',
    '',
    'Anyone who asks you for it is trying to take over your game. Mods you sign with it only run on this PC, while Developer mode is on.',
  ];
  handle('copySigningKey', async win => {
    if (!settings.developerMode || !deviceKey) return { ok: false, error: 'Turn on Developer mode first (Recommended settings).' };
    const { response } = await box(win, {
      type: 'warning',
      title: 'Copy signing key',
      message: 'Copy this PC\'s mod signing key?',
      detail: [
        ...KEY_RISKS,
        '',
        'Paste it into a file only you can read, sign with it (npm run sign-mod), and do not send that file to anyone. '
          + 'If it ever gets out, use "Make a new key": every mod signed with the old key stops running.',
      ].join('\n'),
      buttons: ['Cancel', 'Copy key'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (response !== 1) return { ok: false, cancelled: true };
    try { clipboard.writeText(deviceKey.privatePem()); }
    catch (err) { return { ok: false, error: err.message }; }
    console.log('device-key: the signing key was copied to the clipboard');
    return { ok: true };
  });
  handle('newSigningKey', async win => {
    if (!settings.developerMode || !deviceKey) return { ok: false, error: 'Turn on Developer mode first (Recommended settings).' };
    const signed = scriptmods.list().filter(m => m.signer === 'device');
    const { response } = await box(win, {
      type: 'warning',
      title: 'Make a new key',
      message: 'Replace this PC\'s mod signing key?',
      detail: [
        'A new key is made and the old one is thrown away. Every mod signed with the old key stops running'
          + (signed.length ? ` (${signed.length} installed: ${signed.map(m => m.name).join(', ')})` : '')
          + '; sign them again with the new key to use them.',
        '',
        'Do this if the old key was shared or may have been seen by anyone else.',
      ].join('\n'),
      buttons: ['Make a new key', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return { ok: false, cancelled: true };
    try { deviceKey.regenerate(); }
    catch (err) { return { ok: false, error: 'The new key could not be saved: ' + err.message }; }
    scriptmods.setDeveloperMode(true);
    launcherChanged();
    return { ok: true, applies: signed.length && liveWindow(mainWindow) ? 'reload' : 'now' };
  });
  // The mod index: the two auto-update settings, and Download for one index mod.
  // which: 'optimizations' or 'mods', the two auto-update settings.
  handle('setAutoUpdate', async (win, which, on) => {
    const key = { optimizations: 'autoUpdateOptimizations', mods: 'autoUpdateMods', looks: 'autoUpdateLooks' }[which] || null;
    if (!key) return { ok: false, error: 'No such setting.' };
    settings[key] = on === true;
    saveSettings();
    if (settings[key] && modIndex) modIndex.apply().catch(() => {}).finally(launcherChanged);
    launcherChanged();
    return { ok: true };
  });
  handle('downloadIndexLook', async (win, kind, id) => {
    if ((kind !== 'theme' && kind !== 'pack') || !isId(id) || !modIndex) return { ok: false, error: 'No such theme or sound pack.' };
    const result = await modIndex.downloadLook(kind, id);
    launcherChanged();
    return result;
  });
  handle('downloadIndexMod', async (win, id) => {
    if (!isId(id) || !modIndex) return { ok: false, error: 'No such mod.' };
    launcherChanged();
    const result = await modIndex.download(id);
    launcherChanged();
    return result.ok ? { ok: true, applies: liveWindow(mainWindow) ? 'reload' : 'now' } : result;
  });
  handle('addFiles', async win => { await pickAndInstall(win); launcherChanged(); return { ok: true }; });
  handle('reloadGame', () => {
    if (!liveWindow(mainWindow)) return { ok: false };
    // Past the HTTP cache: a script from the cache is not intercepted, so a
    // mod just turned on would not get its patches.
    mainWindow.webContents.reloadIgnoringCache();
    return { ok: true };
  });
  handle('restartApp', () => { restart(); return { ok: true }; });
  // The home screen's Update: asked first (the game closes), then
  // loader-update.js downloads and checks it, and the app restarts (a code
  // update) or quits for the Setup exe or the helper. A zip copy in a folder
  // the app cannot write to gets the download page instead for a full update.
  handle('updateLoader', async win => {
    if (!loaderUpdate) return { ok: false, error: 'There is no update to install.' };
    const s = loaderUpdate.status();
    if (s.state === 'blocked') return offerDownloadPage(win, s.error);
    if (!['available', 'error'].includes(s.state) || !s.latest) return { ok: false, error: 'There is no update to install.' };
    const gameOpen = !!liveWindow(mainWindow);
    const size = `${(s.download / 1048576).toFixed(s.how === 'code' ? 1 : 0)} MB`;
    const closes = gameOpen ? 'The game closes and the app' : 'The app';
    const how = s.how === 'code'
      ? `A small update (${size}). It takes a few seconds. ${closes} restarts by itself.`
      : s.how === 'installer'
        ? `A full update (${size}). After the download, ${closes.toLowerCase()} closes, installs it and starts again.`
        : s.how === 'portable'
          ? `A full update (${size}). After the download, ${closes.toLowerCase()} closes, this exe is replaced with the new one and it starts again.`
        : `A full update (${size}). After the download, ${closes.toLowerCase()} closes, replaces its files and starts again. If the new version does not start, the old one is put back.`;
    const { response } = await box(win, {
      type: 'question',
      title: DISPLAY_NAME,
      message: `Update ${DISPLAY_NAME} from ${s.current} to ${s.latest}?`,
      detail: [...(s.notes ? [s.notes, ''] : []), how, '', 'Your settings, logins, themes and mods are kept.'].join('\n'),
      buttons: [gameOpen ? 'Close the game and update' : 'Update', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return { ok: false, cancelled: true };
    const result = await loaderUpdate.update({ quit: quitForUpdate, restart });
    if (result.blocked) return offerDownloadPage(win, result.error);
    return result;
  });
  handle('openLoaderDownloadPage', () => {
    if (loaderUpdate) openOutside(loaderUpdate.downloadPage());
    return { ok: true };
  });
  handle('uninstall', async win => { await uninstall.start(win, { beforeWipe: stopSharedAccount }); return { ok: true }; });
  // The launcher is a narrow column, but Configure themes and mods needs room
  // for a mod's name, its tags and its button on one line. Only the launcher
  // window changes size, and only while that view shows: the home and
  // Recommended settings views get back the size they had.
  handle('setView', (win, view) => {
    if (win !== launcherWindow) return { ok: true };
    const wide = view === 'configure' || view === 'browse';   // Browse opens from Configure
    if (wide && !launcherNarrowBounds && !win.isMaximized() && !win.isFullScreen()) {
      const before = win.getBounds();
      const area = screen.getDisplayMatching(before).workArea;
      const width = Math.min(Math.max(before.width, 900), area.width);
      const height = Math.min(Math.max(before.height, 720), area.height);
      const x = Math.max(area.x, Math.min(before.x - Math.round((width - before.width) / 2), area.x + area.width - width));
      const y = Math.max(area.y, Math.min(before.y - Math.round((height - before.height) / 2), area.y + area.height - height));
      launcherNarrowBounds = before;
      win.setMinimumSize(600, 460);
      win.setBounds({ x, y, width, height });
    } else if (!wide && launcherNarrowBounds) {
      const back = launcherNarrowBounds;
      launcherNarrowBounds = null;
      win.setMinimumSize(440, 460);
      if (!win.isMaximized() && !win.isFullScreen()) win.setBounds(back);
    }
    return { ok: true };
  });
  handle('proposeSettings', win => proposeSettings(win));
  handle('applySettings', () => applySettings());
  handle('undoSettings', () => undoSettings());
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
function watchShortcuts(contents) {
  const id = contents.id;
  ipcMain.removeAllListeners('asciiwraps-shortcut');
  ipcMain.on('asciiwraps-shortcut', (event, key) => {
    if (event.sender.id !== id || !mainWindow || mainWindow.webContents.id !== id) return;
    runShortcut(String(key || '').toLowerCase());
  });
}

// Files dropped onto the game window (preload.js sends their paths). Only
// the main window's own page is listened to, and only paths of .theme,
// .asciisound, .zip and .asciimod files or of folders are taken
// (installablePath); nothing is installed without asking (installSources).
function watchDrops(contents) {
  const id = contents.id;
  ipcMain.removeAllListeners('asciiwraps-install');
  ipcMain.on('asciiwraps-install', (event, list) => {
    if (event.sender.id !== id || !mainWindow || mainWindow.webContents.id !== id) return;
    if (event.senderFrame && event.senderFrame !== mainWindow.webContents.mainFrame) return;
    if (!Array.isArray(list)) return;
    const wanted = list.slice(0, 8).filter(p => installer.installablePath(p) || scriptmods.installablePath(p));
    if (wanted.length) installSources(wanted, mainWindow);
    else notify('Only .theme, .asciisound, .zip and .asciimod files (or a folder holding a theme or sound pack) can be installed.');
  });
}

// ---------------------------------------------------------------- installing
// Mods > Install theme or sound pack..., Add files... in the Configure
// screen, and files dropped onto the window. pack-install.js reads and
// checks everything first; the player sees what it is and where it goes,
// and decides. One install at a time. Every dialog is parented to the
// window the request came from (parent).
let installQueue = Promise.resolve();
function installSources(sources, parent = mainWindow) {
  installQueue = installQueue
    .then(async () => { for (const source of sources) await installOne(source, parent); })
    .catch(err => console.error('install failed:', err && err.stack || err));
  return installQueue;
}

async function pickAndInstall(parent = mainWindow) {
  const options = {
    title: 'Install theme, sound pack or script mod',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Themes, sound packs and script mods', extensions: ['theme', 'asciisound', 'zip', 'asciimod'] }],
  };
  const owner = liveWindow(parent);
  const { canceled, filePaths } = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
  if (!canceled && filePaths.length) await installSources(filePaths, parent);
}

// A message box over parent while it is open, else on its own.
function box(parent, options) {
  const answer = testBuild.boxAnswer(TEST, options);
  if (answer) { updateLog(`test build: box "${options.message}" answered ${answer.response}`); return Promise.resolve(answer); }
  const owner = liveWindow(parent);
  return owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options);
}
function notify(message, detail = '', type = 'info', parent = mainWindow) {
  return box(parent, { type, title: 'Asciilands', message, detail, noLink: true });
}

const listed = (items, most = 6) => (items.length > most ? [...items.slice(0, most), `...and ${items.length - most} more`] : items);

async function installOne(source, parent = mainWindow) {
  if (path.extname(source).toLowerCase() === scriptmods.EXTENSION) return installScriptMod(source, parent);
  const fileName = path.basename(source);
  let plan;
  try { plan = await installer.inspect(source); }
  catch (err) {
    if (!(err instanceof installer.InstallError)) console.error('install:', err && err.stack || err);
    return notify(`${fileName} was not installed.`, String(err && err.message || err), 'warning', parent);
  }
  const folder = plan.kind === 'theme' ? paths.themesInstallDir() : mods.soundsDir;
  const target = path.join(folder, plan.id);
  const exists = fs.existsSync(target);
  const kind = plan.label.toLowerCase();
  const skipped = plan.skipped.filter(s => !s.quiet);
  const detail = [
    `Name: ${plan.name}`,
    `Author: ${plan.author || '(not given)'}`,
    `Version: ${plan.version || '(not given)'}`,
    `Type: ${plan.label}`,
    `Size: ${installer.mb(plan.bytes)} in ${plan.files.length} file${plan.files.length === 1 ? '' : 's'}`,
    `Installs to: ${target}`,
    exists && `\nA ${kind} with the id "${plan.id}" is already installed there. Replace puts this one in its place.`,
    skipped.length && `\nNot installed (types that are never installed):\n  ${listed(skipped.map(s => s.name)).join('\n  ')}`,
  ].filter(Boolean).join('\n');
  focusWindow(parent);
  const { response } = await box(parent, {
    type: 'question',
    title: 'Asciilands',
    message: `${exists ? 'Replace' : 'Install'} the ${kind} "${plan.name}"?`,
    detail,
    buttons: [exists ? 'Replace' : 'Install', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return;

  let result;
  try {
    if (plan.kind === 'pack') mods.ensureSoundsDir();
    result = await installer.install(plan, folder);
  } catch (err) {
    if (!(err instanceof installer.InstallError)) console.error('install:', err && err.stack || err);
    return notify(`${plan.name} was not installed.`, String(err && err.message || err)
      + (exists ? '\n\nThe copy that was installed before is unchanged.' : ''), 'warning', parent);
  }
  for (const w of result.warnings) console.warn(`install: ${plan.kind} ${plan.id}: ${w}`);
  if (plan.kind === 'theme') mods.unhideTheme(plan.id);   // a bundled theme the player deleted before
  await mods.rescan();
  updateMenu();
  launcherChanged();

  const notes = [
    skipped.length && `Not installed: ${listed(skipped.map(s => s.name), 4).join(', ')}.`,
    result.warnings.length && `Things to know (${result.warnings.length}):\n  ${listed(result.warnings, 5).join('\n  ')}`,
  ].filter(Boolean).join('\n\n');
  const on = plan.kind === 'theme' ? mods.themeState().active === plan.id : mods.packState().active === plan.id;
  if (on) return notify(`${plan.name} is installed, and in use.`, notes, 'info', parent);
  const ask = await box(parent, {
    type: 'question',
    title: 'Asciilands',
    message: `${plan.name} is installed. Switch to it now?`,
    detail: notes,
    buttons: ['Switch now', 'Not now'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (ask.response !== 0) return;
  reloadAskParent = parent;
  try {
    if (plan.kind === 'theme') await mods.setTheme(plan.id);
    else await chooseSoundPack(plan.id);
  } finally { reloadAskParent = null; }
  launcherChanged();
}

// An .asciimod: scriptmods.js reads and checks it (signature included); the
// player sees whether it is Verified or Unsigned and what it asks for, and
// decides. Installing never turns it on; that is asked separately.
async function installScriptMod(source, parent = mainWindow) {
  const fileName = path.basename(source);
  let plan;
  try { plan = await scriptmods.inspect(source); }
  catch (err) {
    if (!(err instanceof scriptmods.ModError)) console.error('install:', err && err.stack || err);
    return notify(`${fileName} was not installed.`, String(err && err.message || err), 'warning', parent);
  }
  focusWindow(parent);
  if (!(await scriptmods.confirmInstall(liveWindow(parent), plan))) return;
  let result;
  try { result = await scriptmods.install(plan); }
  catch (err) {
    if (!(err instanceof scriptmods.ModError)) console.error('install:', err && err.stack || err);
    return notify(`${plan.name} was not installed.`, String(err && err.message || err)
      + (plan.exists ? '\n\nThe copy that was installed before is unchanged.' : ''), 'warning', parent);
  }
  updateMenu();
  const ask = await box(parent, {
    type: 'question',
    title: 'Asciilands',
    message: `${plan.name} is installed. Turn it on now?`,
    detail: result.replaced ? 'It replaced the copy installed before.' : '',
    buttons: ['Turn on...', 'Not now'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (ask.response === 0) await switchScriptMod(plan.id, true, parent);
}

// After installing: switching it on asks first (scriptmods.approvalDialog).
// The Configure screen switches mods itself and shows what applies when.
async function switchScriptMod(id, on, parent = mainWindow) {
  const result = await scriptmods.setEnabled(id, on, { confirm: true, parent: liveWindow(parent) });
  updateMenu();
  if (!result.ok) {
    if (!result.cancelled) notify('The script mod was not turned on.', result.error || '', 'warning', parent);
    return;
  }
  await afterScriptModChange(result.applies, parent);
}
async function afterScriptModChange(applies, parent = mainWindow) {
  if (applies === 'restart') return askRestart(parent);
  if (applies !== 'reload' || !mainWindow) return;
  const { response } = await box(parent, {
    type: 'question',
    title: 'Asciilands',
    message: 'Reload the game to apply this?',
    detail: 'Script mods start and stop when the game page loads. Reloading takes you back to the title screen.',
    buttons: ['Reload', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  // Past the HTTP cache, so a game-code mod's patches apply (see reloadGame).
  if (response === 0) mainWindow?.webContents.reloadIgnoringCache();
}
// The application menu as a popup at the mouse. Chromium lets go of a captured
// mouse when a native menu opens; nothing on the page is touched, and nothing
// happens when the menu closes.
function popupMenu() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  Menu.getApplicationMenu()?.popup({ window: mainWindow });
}

function warn(message, err) {
  dialog.showMessageBox(mainWindow, {
    type: 'warning', title: 'Asciilands', message, detail: String(err && err.message || err || ''),
  });
}

// The editable copy in the mods folder, made (empty) if there is none yet.
function editStylesheet() {
  let file;
  try {
    mods.ensureModsDir();
    file = mods.cssFile;
    if (!fs.existsSync(file)) fs.writeFileSync(file, '');
  } catch (err) {
    warn('Could not open custom.css.', err);
    return;
  }
  if (process.platform === 'win32') {
    spawn('notepad.exe', [file], { detached: true, stdio: 'ignore' }).unref();
  } else {
    shell.openPath(file);
  }
}

function openFolder(dir, make) {
  try {
    if (make) make();
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  } catch (err) {
    warn('Could not open the folder.', err);
  }
}

async function askRestart(parent = mainWindow) {
  const { response } = await box(parent, {
    type: 'question',
    title: 'Asciilands',
    message: 'This takes effect after a restart.',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) restart();
}

async function toggleSetting(key, item) {
  settings[key] = item.checked;
  saveSettings();
  await askRestart();
}

// Logins are cookies, which Chromium writes to disk only now and then. They
// are written before the app leaves, so a player who has just signed in is
// still signed in at the next start. A change to the game account still
// waiting to go to the shared store is written then too.
const flushCookies = () => Promise.all([
  electronSession.defaultSession.cookies.flushStore().catch(() => {}),
  shared ? Promise.race([shared.flush(), new Promise(r => setTimeout(r, SHARED_WAIT_MS))]).catch(() => {}) : null,
]);

// ---------------------------------------------------------------- the shared account
// The game account (its sign-in cookies only) is shared with the stable app
// through %APPDATA%\Asciiwraps Shared\account.json, encrypted for this
// Windows user (shared-account.js, the same file as the stable app's;
// docs/app/side-by-side.md). Off with --no-shared-account;
// --shared-account-dir=<folder> puts it elsewhere. A quiet test run shares
// only with a folder given that way, never the player's.
const SHARED_WAIT_MS = 8000;
let shared = null;
function startSharedAccount() {
  if (QUIET && !process.argv.some(a => a.startsWith('--shared-account-dir='))) return;
  try {
    shared = sharedAccount.attach({
      session: electronSession.defaultSession, appData: app.getPath('appData'), argv: process.argv, userData: app.getPath('userData'),
      writer: `asciilands-desktop ${version} (modloader)`, log: t => console.log(t), testDir: TEST ? TEST.sharedDir : null,
    });
  } catch (err) {
    console.error('shared account: could not start:', err && err.message || err);
    shared = null;
  }
}
// Before the uninstaller clears this profile: the cookies going then are no
// sign-out, and must not sign the stable app out.
async function stopSharedAccount() {
  await flushCookies();
  electronSession.defaultSession.cookies.removeAllListeners('changed');
  shared = null;
}

async function restart() {
  await flushCookies();
  // Without a share link this start may have been given: the next one would ask it again, and be link-only.
  // Nor an update's own arguments.
  const args = process.argv.slice(1).filter(a => !require('./share-link.js').looksLikeAppUrl(a) && !/^--(asciiwraps-update|updated$)/.test(a));
  // A portable copy starts its saved exe again once this one has quit (loader-update.js relaunchApp).
  try {
    await loaderUpdateLib.relaunchApp({ app, portable: loaderUpdateLib.portableFileOf(), args, log: updateLog });
  } catch (err) {
    updateLog(`could not start again by itself: ${err && err.message || err}`);
    await box(launcherWindow, { type: 'info', title: DISPLAY_NAME, message: `Start ${DISPLAY_NAME} again.`, detail: 'It could not restart by itself.', buttons: ['OK'], noLink: true });
  }
  app.exit(0);
}

// The loader's updates (loader-update.js) and the start guard (boot.js) log
// here: userData\loader-update\update.log.
function updateLog(text) {
  console.log(text);
  if (!app.isPackaged) return;
  try {
    const file = path.join(app.getPath('userData'), 'loader-update', 'update.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { if (fs.statSync(file).size > 256 * 1024) fs.renameSync(file, file + '.1'); } catch {}
    fs.appendFileSync(file, `${new Date().toISOString()}  ${version}  ${text}\n`);
  } catch {}
}

// The loader update's installer or helper is running: every window goes at once (no page
// may hold the app open), then the app quits; the helper waits for it.
async function quitForUpdate() {
  setTimeout(() => app.exit(0), 10000);
  await flushCookies();
  for (const w of BrowserWindow.getAllWindows()) { try { w.destroy(); } catch {} }
  app.quit();
}
// This copy cannot update itself (a folder it cannot write to, say): the
// release page in the browser instead, if the player wants it.
async function offerDownloadPage(win, problem) {
  const { response } = await box(win, {
    type: 'warning',
    title: DISPLAY_NAME,
    message: `This copy of ${DISPLAY_NAME} cannot update itself.`,
    detail: `${problem}\n\nGet the new version from its download page. Your settings, themes and mods are kept.`,
    buttons: ['Open the download page', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response === 0 && loaderUpdate) openOutside(loaderUpdate.downloadPage());
  return { ok: false, blocked: true, error: problem };
}

// Performance > Frame rate limit. Default and the numbers switch live; only
// "Unlimited" (which turns V-Sync off with Chromium switches) needs a restart.
async function setFrameCap(value) {
  const before = settings.frameCap;
  settings.frameCap = value;
  saveSettings();
  mods.setFrameCap(value);
  updateMenu();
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
// Never below 20 a second (mods.MIN_FRAME_CAP): the game's loop also sends
// the player's position, 20 times a second.
const capText = n => String(Math.round(n * 100) / 100);
const frameCapChoices = (hz = refreshRate()) => [1, 2, 3, 4].map(k => hz / k).filter(n => n >= mods.MIN_FRAME_CAP).map(capText);
// A saved number that is not one of the choices becomes the nearest one; one
// below the lowest limit allowed becomes the default.
let lowCapNoted = false;
function fitFrameCap(value, hz = refreshRate()) {
  if (!/^\d/.test(value)) return value;
  const n = Number(value);
  if (!(n >= mods.MIN_FRAME_CAP)) {
    if (!lowCapNoted) { lowCapNoted = true; console.log(`settings: frame rate limit ${value} is below ${mods.MIN_FRAME_CAP}; using the default`); }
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

// Original first, then every theme in the themes folder (and any only in
// the mods folder's themes\). The ticked item follows active-theme.json; the
// menu is rebuilt whenever that or the list changes.
function themeMenu() {
  const { active, list } = mods.themeState();
  const label = text => text.replace(/&/g, '&&');   // a single & would underline the next letter
  return [
    { label: 'Original', type: 'radio', checked: !active, click: () => mods.setTheme(null) },
    ...list.map(theme => ({
      label: label(theme.name), type: 'radio', checked: theme.id === active, click: () => mods.setTheme(theme.id),
    })),
    { type: 'separator' },
    { label: 'Open themes folder', click: () => openFolder(mods.themesDir) },
  ];
}

// None, then every pack in the sounds folder. The choice is kept in the
// settings and switches live (mods.setSoundPack); the menu is rebuilt by
// themeChanged, like the theme menu.
function soundPackMenu() {
  const { active, list } = mods.packState();
  const label = text => text.replace(/&/g, '&&');
  return [
    { label: 'None', type: 'radio', checked: !active, click: () => chooseSoundPack(null) },
    ...list.map(pack => ({
      label: label(pack.name), type: 'radio', checked: pack.id === active, click: () => chooseSoundPack(pack.id),
    })),
    { type: 'separator' },
    { label: 'Open sounds folder', click: () => openFolder(mods.soundsDir, () => mods.ensureSoundsDir()) },
  ];
}

function chooseSoundPack(id) {
  settings.soundPack = id || null;
  saveSettings();
  return mods.setSoundPack(settings.soundPack);
}

const THEME_CREATOR_URL = 'https://sickbadassdragon.github.io/asciiwraps/theme/';
const SOUND_EDITOR_URL = 'https://sickbadassdragon.github.io/asciiwraps/sound/';

// Stylesheets, palettes and fonts switch live. Images the page already has
// change only on a reload, which leaves the world, so the player decides.
let askingReload = false;
// A theme's (or sound pack's) music switches the game's own music off or back
// on; its title music stays loaded until a reload, so that is offered too.
async function themeChanged({ needsReload, music }) {
  updateMenu();
  scriptmods.themeChanged();
  launcherChanged();
  if (!needsReload || !mainWindow || askingReload) return;
  askingReload = true;
  const { response } = await box(reloadAskParent || mainWindow, {
    type: 'question',
    title: 'Asciilands',
    message: music ? 'Reload now to switch the game\'s own music?' : 'Reload now to apply this theme\'s images?',
    detail: music
      ? 'The game keeps its title music loaded until the page reloads, so it may play alongside the new music (or stay silent) until then. '
        + 'In the world, the change applies from the next track. Reloading takes you back to the title screen.'
      : 'Reloading takes you back to the title screen. With Later, they change the next time you start the game.',
    buttons: ['Reload', 'Later'],
    defaultId: 0,
    cancelId: 1,
  }).finally(() => { askingReload = false; });
  if (response === 0) mainWindow?.webContents.reloadIgnoringCache();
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
        // The game optimizations are mods now (Configure, Game Optimization).
        { label: 'Game optimizations...', click: () => openConfigureWindow() },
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
      label: 'Mods',
      submenu: withExtras('Mods', [
        {
          label: 'Enable mods',
          type: 'checkbox',
          checked: settings.mods,
          click: item => { settings.mods = item.checked; saveSettings(); mods.setEnabled(item.checked); },
        },
        {
          label: 'Theme sounds and music',
          type: 'checkbox',
          checked: settings.themeAudio,
          click: item => { settings.themeAudio = item.checked; saveSettings(); mods.setThemeAudio(item.checked); },
        },
        {
          label: 'Position readout (your region and position, under the minimap)',
          type: 'checkbox',
          checked: settings.positionReadout,
          click: item => { settings.positionReadout = item.checked; saveSettings(); mods.setPositionReadout(item.checked); },
        },
        { label: 'Theme', submenu: themeMenu() },
        { label: 'Sound pack', submenu: soundPackMenu() },
        // Script mods, the full theme and pack lists, and Add files.
        { label: 'Configure themes and mods...', click: () => openConfigureWindow() },
        { type: 'separator' },
        { label: 'Install theme, sound pack or script mod...', click: () => pickAndInstall(mainWindow) },
        // Web pages, opened in the default browser.
        { label: 'Open theme creator', click: () => openOutside(THEME_CREATOR_URL) },
        { label: 'Open sound editor', click: () => openOutside(SOUND_EDITOR_URL) },
        { type: 'separator' },
        { label: 'Edit custom.css', click: editStylesheet },
        { label: 'Open mods folder', click: () => openFolder(mods.modsDir, () => mods.ensureModsDir()) },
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
        { label: `${DISPLAY_NAME} ${version} (unofficial)`, enabled: false },
      ]),
    },
  ];
  for (const [label] of extras.menus) {
    if (!template.some(menu => menu.label === label)) template.push({ label, submenu: withExtras(label, []) });
  }
  return Menu.buildFromTemplate(template);
}

// ---------------------------------------------------------------- lifecycle
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // argv: the second start's command line; a share link (asciiwraps://...)
  // in it comes here (share-receive.js reads nothing else from it).
  app.on('second-instance', (_event, argv) => {
    if (share) share.receive(argv); else shareArgvs.push(argv);
    // A normal start while link-only: the launcher after all.
    if (linkOnly && !argv.some(a => require('./share-link.js').looksLikeAppUrl(a))) leaveLinkOnly();
    const win = liveWindow(mainWindow) || liveWindow(configureWindow) || liveWindow(launcherWindow);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    focusWindow(win);
  });
  app.whenReady().then(() => {
    // Logged once, to see whether something (a screen reader, an
    // accessibility tool) has switched it on; it is never changed here.
    console.log('accessibility support:', app.isAccessibilitySupportEnabled() ? 'on' : 'off');
    settings.frameCap = fitFrameCap(settings.frameCap);
    saveSettings();                 // writes out a migrated or new settings file
    // The mods folder, with its mods: made with its README if new, the old
    // scriptmods folder moved in (once), then the bundled mods put in, all
    // before mods.js and the launcher read them. An old setting that turned
    // the game performance patches off turns the matching mods off the
    // first time they are put in.
    if (!fs.existsSync(paths.modsDir)) mods.ensureModsDir();
    scriptmods.prepare();
    // The mod index's cached copies (verified again) first: a removed mod
    // is not seeded even when it is bundled.
    modIndex = modIndexLib.create({
      dir: path.join(paths.userData, 'mod-index'),
      keys: scriptmods.trustedKeys(),
      ...(TEST ? { fetch: testBuild.fetchFor(TEST) } : {}),
      autoUpdate: () => ({ optimizations: settings.autoUpdateOptimizations, mods: settings.autoUpdateMods, looks: settings.autoUpdateLooks }),
      host: {
        installed: () => scriptmods.indexInstalled(),
        declined: id => scriptmods.indexDeclined(id),
        install: (info, dir) => scriptmods.installFromIndex(info, dir),
        remove: id => scriptmods.removeForIndex(id),
        setRemoved: map => scriptmods.setRemoved(map),
        // Themes and sound packs the player has (bundled themes too; not deleted or hidden ones), by version.
        installedLooks: () => {
          const out = {};
          for (const t of mods.themeState().list) if (t.version) out['theme:' + t.id] = t.version;
          for (const p of mods.packState().list) if (p.version) out['pack:' + p.id] = p.version;
          return out;
        },
        // An update: the downloaded .theme or .asciisound goes through the same installer as Add files...,
        // and must hold the theme or pack the index named. An installed copy is replaced in place.
        installLook: async (entry, file) => {
          const plan = await installer.inspect(file);
          if (plan.kind !== entry.kind || plan.id !== entry.id) throw new Error(`the package holds the ${plan.kind} "${plan.id}", not the ${entry.kind} "${entry.id}"`);
          const folder = plan.kind === 'theme' ? paths.themesInstallDir() : mods.soundsDir;
          if (plan.kind === 'pack') mods.ensureSoundsDir();
          await installer.install(plan, folder);
          if (plan.kind === 'theme') mods.unhideTheme(plan.id);   // a bundled theme the player deleted, downloaded again
          await mods.rescan();
          updateMenu();
          launcherChanged();
        },
      },
      log: text => console.log(text),
      // The app's own uri.json (share link routes), for offline and first runs.
      bundledDir: path.join(__dirname, '..', 'index'),
    });
    modIndex.loadCached();
    // The loader's own updates: checked in the background below, released app only.
    loaderUpdate = loaderUpdateLib.create({
      userData: paths.userData,
      appDir: path.dirname(process.execPath),
      execPath: process.execPath,
      pid: process.pid,
      version,
      channel: loaderUpdateLib.channelOf(require('../package.json')),
      isPackaged: app.isPackaged,
      keys: TEST ? [TEST.publicKeyPem] : [require('./mod-signing-key.js').PUBLIC_KEY_PEM],   // the official key only
      // A test build: its local server, and the installer does not start the app (it would not be hidden).
      ...(TEST ? { fetch: testBuild.fetchFor(TEST), installerArgs: ['/S', '--updated'] } : {}),
      electron: process.versions.electron,
      boot: boot ? { shippedVersion: boot.shippedVersion, code: boot.code, reason: boot.reason, stale: boot.stale } : null,
      displayName: TEST ? TEST.name : DISPLAY_NAME,
      extraArgs: process.argv.filter(a => a.startsWith('--user-data-dir=') || a.startsWith('--shared-account-dir=') || a === '--no-shared-account'),
      log: updateLog,
      onChange: () => launcherChanged(),
    });
    // This PC's own mod signing key (developer mode): made on the first
    // start. Trusted by scriptmods only while developer mode is on.
    try {
      deviceKey = require('./device-key.js').create({
        file: path.join(paths.userData, require('./device-key.js').FILE_NAME), safeStorage, log: console,
      });
      deviceKey.ensure();
      scriptmods.setDeviceKey(deviceKey);
    } catch (err) { console.error('device-key: could not be made or read:', err.message); deviceKey = null; }
    scriptmods.setDeveloperMode(settings.developerMode);
    scriptmods.seedBuiltins({ legacySettings: { gamePatches: settings.gamePatches, instantPanels: settings.instantPanels } });
    mods.serveThemeAudio();
    mods.init(settings.mods, {
      themeAudio: settings.themeAudio,
      positionReadout: settings.positionReadout,
      frameCap: /^\d+(\.\d+)?$/.test(settings.frameCap) ? Number(settings.frameCap) : null,
      soundPack: settings.soundPack,
    });
    mods.setThemeListener(themeChanged);
    scriptmods.init({ mods, getGameContents: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null) });
    scriptmods.onChange(() => { updateMenu(); launcherChanged(); });
    // Share links: the scheme registered for this copy, then the links on
    // this start's command line and any a second start passed meanwhile;
    // their questions wait for the launcher (below).
    share = shareReceive.create({
      file: path.join(paths.userData, 'share-inbox.json'),
      scriptmods,
      getGameContents: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null),
      parent: () => liveWindow(mainWindow) || liveWindow(configureWindow) || liveWindow(launcherWindow),
      openBrowseMods,
      indexEntry: id => (modIndex ? modIndex.available().find(e => e.id === id) || null : null),
      refreshList: () => modIndex.refreshList(),
      // The character's name, for the links they make: read from the game page, which is given a second.
      playerName: async () => {
        const c = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
        if (!c || !mods.isGamePage(c.getURL())) return null;
        const read = c.executeJavaScript("(() => { try { return String(ak_identity.character.name || '').slice(0, 64); } catch { return ''; } })()");
        const name = String(await Promise.race([read, new Promise(done => setTimeout(done, 1000, ''))]) || '').normalize('NFC').trim();
        return /^player$/i.test(name) ? null : name;      // what the game says before a name is known
      },
      resolveRoute: route => modIndex.resolveRoute(route),
      refreshRoutes: () => modIndex.refreshRoutes(),
      routeOf: id => modIndex.routeOf(id),
      handlers: require('./share-handler.js'),
      // Link-only: done when the last link is.
      onIdle: () => { if (linkOnly && !share.pending()) { console.log('share: links done; quitting (link-only)'); app.quit(); } },
      log: text => console.log(text),
    });
    broker.setShare(share);
    share.prune();
    scriptmods.onChange(() => share.prune());
    shareReceive.registerProtocol({ log: text => console.log(text) });
    share.receive(process.argv);
    for (const argv of shareArgvs.splice(0)) share.receive(argv);
    // After an update: tells the helper this version is up (or shows why
    // the old one was put back), then clears earlier updates' leftovers.
    loaderUpdate.started(process.argv);
    // Started by a link alone: only its question (and its handler), with
    // the cached and bundled index (fetched again only for a mod or route it
    // lacks); nothing is installed, no
    // window opens. The rest waits for a normal start (leaveLinkOnly).
    startFull = () => { startFull = null; fullStart(); };
    // No window opens then, so the start guard takes this start back.
    if (linkOnly) { console.log('share: started by a link; link-only mode'); if (boot) boot.skip(); share.start(); return; }
    startFull();
  });
  // The rest of a normal start: the index, updates, the launcher.
  function fullStart() {
    // Then the index from GitHub, in the background (short timeout; offline
    // the cached copies and what is installed are used, and the next launch
    // tries again). Removals apply whatever the setting says.
    modIndex.refresh().then(result => {
      if (result.removed.length || result.installed.length) updateMenu();
      launcherChanged();
    });
    loaderUpdate.check().catch(() => {});
    // far-terrain's far buildings: the wiki's map feed of the player's realm, fetched and baked here (far-buildings.js),
    // served to the mod's page only (mods.js). Nothing is fetched while far-terrain's game code does not run.
    {
      const farBuildings = require('./far-buildings.js').create({
        dir: path.join(paths.userData, 'far-buildings'),
        runs: () => scriptmods.officialGameCodeRuns('far-terrain'),
        tiles: () => {
          const index = scriptmods.dataFile('far-terrain', 'tiles', 'index.json');
          return index ? { index, file: name => scriptmods.dataFile('far-terrain', 'tiles', name) } : null;
        },
      });
      mods.setFarBuildings(farBuildings);
      farBuildings.start();
      app.on('will-quit', () => farBuildings.stop());
    }
    // The screenshot-camera mod's photos (PNG only) into Pictures\Asciilands, from the game page only, while
    // screenshot-camera's game code runs (photo-save.js; the page's side is preload.js's window.__asciiwrapsPhoto).
    // Only the officially signed screenshot-camera (not one signed on this PC in developer mode).
    // Until far-terrain 2.0.0 the camera was part of far-terrain, and this was tied to far-terrain.
    require('./photo-save.js').register({
      app, isGamePage: mods.isGamePage, runs: () => scriptmods.officialGameCodeRuns('screenshot-camera'),
      getGameContents: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null),
    });
    updateMenu();
    startSharedAccount();
    registerLauncherIpc();
    // The launcher first; Play opens the game. Closing the launcher without
    // Play leaves no window, so the app quits (window-all-closed).
    createLauncherWindow('launcher');
    launcherWindow.once('ready-to-show', () => {
      share.start();
      // An installed copy's Settings > Apps entry shows the version that runs.
      loaderUpdate.syncAppsEntry().catch(() => {});
    });
    setTimeout(() => share.start(), 15000);
  }
  // A game account change still waiting (a sign-out just before quitting)
  // goes to the shared store first.
  let quitting = false;
  app.on('before-quit', event => {
    if (quitting || !shared || !shared.pending()) return;
    event.preventDefault();
    quitting = true;
    flushCookies().finally(() => app.quit());
  });
  // Link-only: a share handler's hidden page closing is not the end; the
  // app quits when the links are done (onIdle above).
  app.on('window-all-closed', () => { if (!linkOnly) app.quit(); });
}
