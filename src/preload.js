'use strict';
/* The main window's preload. It runs in its own isolated world before the
   page's scripts; the page cannot see or call it. One job, nothing else:
   the app's own Ctrl+Shift shortcuts. Its listener on the window is the
   first to see a key press. A press of exactly Ctrl+Shift+<one of the app's
   keys> (no Alt, no Meta) is kept from the page, with its release, and the
   app is told which key; every other key event is left alone and never
   leaves the page.

   With --redirect-reports (docs/building.md) it has a second job: the game's own
   frame-rate report, which the patched /fpsreport command posts to the
   window instead of sending to the server, is passed on to the app to be
   saved. Without the flag that listener is not added. */
const { ipcRenderer } = require('electron');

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

// --redirect-reports: the page's patched /fpsreport posts { asciiwrapsFpsReport: "<json>" }.
if ((process.argv || []).includes('--asciiwraps-redirect-reports')) {
  window.addEventListener('message', event => {
    const text = event.source === window && event.data && event.data.asciiwrapsFpsReport;
    if (typeof text === 'string' && text.length <= 262144) ipcRenderer.send('asciiwraps-fps-report', text);
  });
}
