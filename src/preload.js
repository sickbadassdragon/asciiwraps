'use strict';
/* The main window's preload. It runs in its own isolated world before the
   page's scripts; the page cannot see or call it. Two jobs, nothing else:

   1. The app's own Ctrl+Shift shortcuts. Its listener on the window is the
      first to see a key press. A press of exactly Ctrl+Shift+<one of the
      app's keys> (no Alt, no Meta) is kept from the page, with its release,
      and the app is told which key; every other key event is left alone and
      never leaves the page.

   2. Files dropped onto the window. Only drags that carry files (their
      dataTransfer.types includes "Files") are looked at; the game's own drag
      and drop (items, never files) is left alone. A dropped file never opens
      in the window. The paths of dropped .theme, .asciisound and .zip files
      and of dropped folders go to the app, which checks them again and asks
      before installing anything. */
const { ipcRenderer, webUtils } = require('electron');

// ---------------------------------------------------------------- shortcuts
const arg = (process.argv || []).find(a => a.startsWith('--asciiwraps-shortcuts='));
const KEYS = new Set(arg ? arg.slice('--asciiwraps-shortcuts='.length).split(',').filter(Boolean) : ['m']);
const held = new Set();             // codes of kept presses, until released

const keyOf = event => {
  const key = String(event.key || '').toLowerCase();
  if (KEYS.has(key)) return key;
  // With Shift held, a digit's key is its symbol; the code still says which.
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code || '');
  const byCode = m ? (m[1] || m[2]).toLowerCase() : '';
  return KEYS.has(byCode) ? byCode : '';
};

window.addEventListener('keydown', event => {
  if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || !event.isTrusted) return;
  const key = keyOf(event);
  if (!key) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  held.add(event.code);
  if (!event.repeat) ipcRenderer.send('asciiwraps-shortcut', key);
}, true);

window.addEventListener('keyup', event => {
  if (!held.has(event.code)) return;
  held.delete(event.code);
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

window.addEventListener('blur', () => held.clear());

// ---------------------------------------------------------------- dropped files
const carriesFiles = event => {
  const types = event.dataTransfer && event.dataTransfer.types;
  return !!types && Array.prototype.includes.call(types, 'Files');
};
const INSTALLABLE = /\.(theme|asciisound|zip)$/i;

// dragover must be cancelled for a drop to arrive at all; with "copy" the
// pointer shows that something will happen.
const allowDrop = event => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
};
window.addEventListener('dragenter', allowDrop, true);
window.addEventListener('dragover', allowDrop, true);

window.addEventListener('drop', event => {
  if (!carriesFiles(event)) return;
  event.preventDefault();             // never opened in the window
  const paths = [];
  for (const file of Array.from(event.dataTransfer.files || []).slice(0, 8)) {
    let p = '';
    try { p = webUtils.getPathForFile(file); } catch {}
    // A file the page made itself has no path. A folder has no type and
    // usually no extension; the app looks at what the path really is.
    if (p && (INSTALLABLE.test(p) || !file.type)) paths.push(p);
  }
  if (paths.length) ipcRenderer.send('asciiwraps-install', paths);
}, true);
