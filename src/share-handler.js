'use strict';
/* Share handlers, the host (the rules and the page: share-handler-rules.js;
   the page's API: share-handler-preload.js; who calls it:
   share-receive.js).

   run() starts one handler: a hidden BrowserWindow that is never shown,
   cannot take the focus and is muted, with
   - its own in-memory session (a new partition per run, nothing kept on
     disk), whose every request is cancelled but the data: page itself, whose
     proxy is a closed local port, and which grants no permission and no
     download;
   - sandbox, contextIsolation, no Node (nodeIntegration off, in workers and
     frames too), no webview, no devtools, no dialogs, no navigation (also
     the app's own link handling is taken off it), no new windows, WebRTC
     only through the (closed) proxy;
   - the page's policy, which allows nothing, so the handler has no fetch,
     no frames, no workers and no eval; it gets no file access (an opaque
     data: origin, file: requests cancelled) and no storage of the browser
     (an opaque origin has none).
   The handler's file goes in with executeJavaScript, then the signal. The
   page is destroyed when the handler says it finished or failed, when its
   page dies, or after LIMITS.timeoutMs, whichever is first. Its console is
   logged (a few lines) for mod creators.

   IPC (asciiwraps-handler:*): only from the main frame of a handler page that
   is still running; the mod is the one the app started that page for. */
const { BrowserWindow, session, ipcMain } = require('electron');
const path = require('path');
const crypto = require('crypto');
const rules = require('./share-handler-rules.js');

const running = new Map();          // webContents id -> { id, job }
let host = null;                    // register()'s options
let registered = false;

// options: storageCall(id, op, key, json) -> { value } | { error } (the same
// store as the game's asciiwraps.storage); post(id, json) -> { value } |
// { error } (to the mod in the game, when it is open); log(text).
function register(options) {
  host = options;
  if (registered) return;
  registered = true;
  const runOf = event => {
    const r = running.get(event.sender.id);
    return r && !r.job.settled && event.senderFrame && event.senderFrame === event.sender.mainFrame ? r : null;
  };
  ipcMain.handle('asciiwraps-handler:storage', (event, op, key, json) => {
    const r = runOf(event);
    if (!r) return { error: 'not a running share handler' };
    try { return host.storageCall(r.id, String(op), typeof key === 'string' ? key : undefined, typeof json === 'string' ? json : undefined); }
    catch (err) { host.log(`share handler ${r.id}: storage failed: ${err.message}`); return { error: 'storage failed' }; }
  });
  ipcMain.handle('asciiwraps-handler:post', (event, json) => {
    const r = runOf(event);
    if (!r) return { error: 'not a running share handler' };
    const checked = rules.checkPost(json, r.job.posts);
    if (!checked.ok) return { error: checked.error };
    const sent = host.post(r.id, json);
    if (sent && sent.value) r.job.posts++;
    return sent;
  });
  ipcMain.handle('asciiwraps-handler:done', (event, ok, error) => {
    const r = runOf(event);
    if (!r) return false;
    if (ok === true) r.job.ok(); else r.job.fail(typeof error === 'string' ? error : '');
    return true;
  });
}

async function lockSession(ses) {
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !rules.allowRequest(details.url) }));
  denyPermissions(ses);
  ses.on('will-download', event => event.preventDefault());
  try { ses.setSpellCheckerEnabled(false); } catch {}
  await ses.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' });
}
// Again after the window is made (main.js gives every new session its own
// permission rules then).
function denyPermissions(ses) {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  if (typeof ses.setDevicePermissionHandler === 'function') ses.setDevicePermissionHandler(() => false);
}

// One handler run. options: id (the mod), file (its handler's name, for
// errors), source (its text), from, data, gameOpen, timeoutMs. Resolves
// with { ok: true } or { ok: false, error, timedOut? }; never rejects.
async function run({ id, file, source, from, data, gameOpen, timeoutMs = rules.LIMITS.timeoutMs }) {
  if (!host) return { ok: false, error: 'share handlers are not ready' };
  const job = rules.createJob({ timeoutMs });
  const label = `asciimod-${id}/${file}`;
  let win = null;
  let ses = null;
  let logged = 0;
  try {
    ses = session.fromPartition('asciiwraps-share-handler-' + crypto.randomBytes(8).toString('hex'), { cache: false });
    await lockSession(ses);
    win = new BrowserWindow({
      show: false, width: 200, height: 200, skipTaskbar: true, focusable: false, frame: false, paintWhenInitiallyHidden: false,
      title: 'share handler',
      webPreferences: {
        session: ses,
        preload: path.join(__dirname, 'share-handler-preload.js'),
        sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
        webviewTag: false, devTools: false, spellcheck: false, webgl: false, plugins: false, images: false, enableWebSQL: false,
        backgroundThrottling: false, disableDialogs: true, safeDialogs: true, navigateOnDragDrop: false,
        autoplayPolicy: 'document-user-activation-required', v8CacheOptions: 'none',
        additionalArguments: [rules.handlerArg({ id, gameOpen })],
      },
    });
    const wc = win.webContents;
    const wcId = wc.id;
    running.set(wcId, { id, job });
    job.promise.then(() => {
      running.delete(wcId);
      if (win && !win.isDestroyed()) win.destroy();
      ses.clearStorageData().catch(() => {});
    });
    denyPermissions(ses);
    wc.setAudioMuted(true);
    try { wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); } catch {}
    // main.js's handlers would open a page's links in the browser; here
    // nothing navigates and nothing opens.
    for (const name of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
      wc.removeAllListeners(name);
      wc.on(name, event => event.preventDefault());
    }
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', event => event.preventDefault());
    wc.on('render-process-gone', (_event, details) => job.fail(`its page stopped (${details && details.reason || 'gone'})`));
    wc.on('unresponsive', () => job.fail('its page stopped responding'));
    wc.on('console-message', event => {
      const text = event && typeof event.message === 'string' ? event.message : '';
      if (logged++ >= rules.LIMITS.logLines) return;
      host.log(`share handler ${id}: console: ${rules.shortError(text).slice(0, rules.LIMITS.logText)}`);
    });
    await win.loadURL(rules.PAGE_URL);
    if (job.settled) return job.promise;
    // Not awaited alone: a page that hangs or goes away may never answer, and the job's time limit must still end this.
    const inPage = code => { const done = wc.executeJavaScript(code); done.catch(() => {}); return Promise.race([done, job.promise]); };
    await inPage(rules.BOOT);
    if (job.settled) return job.promise;
    try { await inPage(rules.wrapSource(source, label)); }
    catch { job.fail(`${file} did not run (an error as it started; the log has its console)`); return job.promise; }
    if (!job.settled) wc.send('asciiwraps-handler:signal', { from: from || null, data, gameOpen: gameOpen === true });
  } catch (err) {
    job.fail(`it could not start: ${err && err.message || err}`);
    if (win && !win.isDestroyed()) win.destroy();
  }
  return job.promise;
}

module.exports = { register, run };
