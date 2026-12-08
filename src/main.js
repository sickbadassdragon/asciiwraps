'use strict';
/* Asciilands Desktop: a dedicated window for the official web client.
   Unofficial: not made by or affiliated with the Asciilands developers.

   The app chooses how Chromium runs (GPU, throttling, frame pacing) and where
   links open. A theme with its own sounds or music adds theme-audio.js
   (Mods > Theme sounds and music), which only chooses audio: it sees which
   sound the game is about to play and where the player is, and plays the
   theme's file. The position readout (Mods > Position readout) shows the
   player's own region and position in one line; it reads nothing else and
   sends nothing. The frame-rate limit and the game performance patches
   (Performance menu) only change how often and how much the page redraws.
   Open panels instantly (Performance menu) only shows the game's own menu
   window sooner, with a loading line, while the game waits for the server. */
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// A profile folder given on the command line (--user-data-dir=...) is used
// for settings and logins too, so a test run never touches the real profile.
{
  const arg = process.argv.find(a => a.startsWith('--user-data-dir='));
  if (arg) app.setPath('userData', path.resolve(arg.slice('--user-data-dir='.length)));
}

const mods = require('./mods.js');
const paths = require('./paths.js');
const { version } = require('../package.json');

const GAME_URL = 'https://asciilands.io/play/';
const GAME_HOST = /(^|\.)asciilands\.(io|com)$/;
const DISCORD_HOST = /(^|\.)discord(app)?\.com$/;
// Discord pages that are part of signing in. Other Discord links (invites,
// channels) open in the normal browser, where the player is already signed in.
const DISCORD_LOGIN_PATH = /^\/(oauth2|api\/(v\d+\/)?oauth2|login|register|verify)(\/|$)/;
const GAME_PERMISSIONS = new Set([
  'fullscreen', 'pointerLock', 'keyboardLock', 'clipboard-sanitized-write', 'notifications',
]);

// ---------------------------------------------------------------- optional extras
// When run from a project folder that holds personal\index.js, that file is
// loaded and given the small API below (host) to add its own menu items,
// shortcuts, settings and page scripts. The app itself knows nothing about
// what they are. The public build never contains that folder. Developer
// tools are only available while extras are loaded.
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
const FRAME_CAPS = ['default', '60', '120', '144', '240', 'unlimited'];
const defaults = {
  frameCap: 'default',        // see FRAME_CAPS
  scale100: false,
  mods: true,
  themeAudio: true,
  positionReadout: true,
  gamePatches: true,
  instantPanels: true,
};
const valid = {
  frameCap: v => FRAME_CAPS.includes(v),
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
let nextWorld = 1400;
const host = {
  appVersion: version,
  gameUrl: GAME_URL,
  isGameUrl: url => isGameUrl(url),
  paths: { appRoot: paths.appRoot, themes: paths.themesDir, mods: paths.modsDir, userData: app.getPath('userData') },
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
  diagnostics: () => mods.diagnostics(),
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
function extraAllows(url) {
  return extras.navigation.some(fn => { try { return !!fn(url); } catch { return false; } });
}
function openOutside(url) {
  const u = parse(url);
  if (u && (u.protocol === 'https:' || u.protocol === 'http:')) shell.openExternal(u.href);
}

app.on('web-contents-created', (_event, contents) => {
  mods.track(contents);

  // New windows: the game's own pages and Discord sign-in stay in the app.
  contents.setWindowOpenHandler(({ url }) => {
    if (isGameUrl(url) || isDiscordLogin(url)) {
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

  // Same-window navigation: the game and the Discord sign-in round trip only.
  const guard = (event, url) => {
    if (isGameUrl(url) || isDiscord(url) || extraAllows(url)) return;
    event.preventDefault();
    openOutside(url);
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);

  // The page asks to confirm leaving. Closing the window is already the answer.
  contents.on('will-prevent-unload', event => event.preventDefault());

  contents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(isGameUrl(details.requestingUrl || wc.getURL()) && GAME_PERMISSIONS.has(permission));
  });
});

// ---------------------------------------------------------------- windows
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
    },
  });
  mainWindow.once('ready-to-show', () => { mainWindow.maximize(); mainWindow.show(); });
  mainWindow.on('closed', () => { mainWindow = null; });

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

  mods.attach(mainWindow.webContents);
  watchShortcuts(mainWindow.webContents);
  mainWindow.loadURL(GAME_URL);
}

// The app's own shortcuts, read before the page sees the key. In the world the
// game takes Alt (free cursor) and cancels other keys, so the menu bar and
// ordinary menu accelerators cannot be reached there. Only these exact
// Ctrl+Shift combinations are kept from the page; every other key goes
// through untouched. Nothing is sent to the game.
const SHORTCUTS = {
  m: () => popupMenu(),       // Ctrl+Shift+M: the whole app menu at the mouse
};
// Chromium itself then holds back the key releases that follow a kept press,
// until the next key press, so there is nothing more to filter here.
function watchShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    const key = String(input.key || '').toLowerCase();
    if (input.type !== 'keyDown' || !input.control || !input.shift || input.alt || input.meta) return;
    const fn = Object.hasOwn(SHORTCUTS, key) ? SHORTCUTS[key] : extras.shortcuts.get(key);
    if (!fn) return;
    event.preventDefault();
    if (!input.isAutoRepeat) {
      try { fn(); } catch (err) { console.error('shortcut failed:', err && err.message || err); }
    }
  });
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

async function askRestart() {
  const { response } = await dialog.showMessageBox(mainWindow, {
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

function restart() {
  app.relaunch();
  app.exit(0);
}

// Performance > Frame rate limit. Default and the numbers switch live; only
// "Unlimited" (which turns V-Sync off with Chromium switches) needs a restart.
async function setFrameCap(value) {
  const before = settings.frameCap;
  settings.frameCap = value;
  saveSettings();
  mods.setFrameCap(value);
  Menu.setApplicationMenu(buildMenu());
  if ((before === 'unlimited') !== (value === 'unlimited')) await askRestart();
}

const FRAME_CAP_LABELS = {
  default: 'Default (follow the screen, V-Sync on)',
  60: '60 fps', 120: '120 fps', 144: '144 fps', 240: '240 fps',
  unlimited: 'Unlimited (V-Sync off: can stutter badly, not recommended)',
};

async function toggleGamePatches(item) {
  settings.gamePatches = item.checked;
  saveSettings();
  mods.setGamePatches(item.checked);
  await askReloadForPatches();
}

// Performance > Open panels instantly. Off applies at once; on needs the
// game's script patched, so a reload unless it already is.
async function toggleInstantPanels(item) {
  settings.instantPanels = item.checked;
  saveSettings();
  mods.setInstantPanels(item.checked);
  if (item.checked && !mods.patchApplied('instant-panels')) await askReloadForPatches();
}

async function askReloadForPatches() {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: 'Asciilands',
    message: 'Reload the game to apply this fully?',
    detail: 'Part of this applies when the game loads. Reloading takes you back to the title screen.',
    buttons: ['Reload', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) mainWindow?.webContents.reloadIgnoringCache();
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

// Stylesheets, palettes and fonts switch live. Images the page already has
// change only on a reload, which leaves the world, so the player decides.
let askingReload = false;
// A theme's music switches the game's own music off or back on; its title
// music stays loaded until a reload, so that is offered too.
async function themeChanged({ needsReload, music }) {
  Menu.setApplicationMenu(buildMenu());
  if (!needsReload || !mainWindow || askingReload) return;
  askingReload = true;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: 'Asciilands',
    message: music ? 'Reload now to switch the game\'s own music?' : 'Reload now to apply this theme\'s images?',
    detail: music
      ? 'The game keeps its title music loaded until the page reloads, so it may play alongside the theme\'s music (or stay silent) until then. '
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
        {
          label: 'Frame rate limit',
          submenu: FRAME_CAPS.map(value => ({
            label: FRAME_CAP_LABELS[value], type: 'radio', checked: settings.frameCap === value, click: () => setFrameCap(value),
          })),
        },
        {
          label: 'Game performance patches',
          type: 'checkbox',
          checked: settings.gamePatches,
          click: toggleGamePatches,
        },
        {
          label: 'Open panels instantly',
          type: 'checkbox',
          checked: settings.instantPanels,
          click: toggleInstantPanels,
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
        { label: `Asciilands Desktop ${version} (unofficial)`, enabled: false },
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
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(() => {
    saveSettings();                 // writes out a migrated or new settings file
    mods.init(settings.mods, {
      themeAudio: settings.themeAudio,
      positionReadout: settings.positionReadout,
      gamePatches: settings.gamePatches,
      instantPanels: settings.instantPanels,
      frameCap: /^\d+$/.test(settings.frameCap) ? Number(settings.frameCap) : null,
    });
    mods.setThemeListener(themeChanged);
    Menu.setApplicationMenu(buildMenu());
    createMainWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
