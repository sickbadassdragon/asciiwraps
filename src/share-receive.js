'use strict';
/* Share links, the app's side (the format and every check: share-link.js;
   the routes: mod-index.js's uri.json; the inbox: share-inbox.js; share
   handlers: share-handler.js; the mod's side: scriptmod-runtime.js's
   asciiwraps.share, through preload.js and mod-broker.js).

   - The app is the asciiwraps: scheme's handler (registerProtocol, at every
     start: the exe, or run from source electron.exe and the app's folder).
     Not for a test run (--user-data-dir= or ASCIIWRAPS_QUIET=1), so a test
     copy never takes the links from the installed app (a test build of the
     installer registers its own scheme instead, test-build.js). Uninstall
     removes it (unregisterProtocol; an installed copy's NSIS uninstaller
     too, build/installer.nsh).
   - A link arrives on the command line: the first start's process.argv, or
     a second start's argv (main.js, second-instance). Only an argument that
     starts with "asciiwraps:" is looked at, and only as a link (parseAppUrl:
     the host "uri", exactly the route and the data); it is never read as an
     option. Everything else is ignored.
   - The route names the mod: the last verified uri.json (resolveRoute). A
     route it does not know is looked up once more (uri.json fetched again),
     then a short message says so.
   - The target mod must be installed, on, signed with the official key (not
     this PC's own, not unsigned) and declare "share", and the data must fit
     that declaration (scriptmods.shareTarget, share-link.js readLink).
     Otherwise a short message says why (a mod the index lists but the
     player lacks: with Browse mods).
   - Then the player is asked, every time: who shared what, for which mod,
     each field as label: value (its place on the map as region, spot and
     realm), with the mod's own button or Cancel (the
     default, so an Enter meant for the game never accepts). One question at
     a time; at most QUEUE more links wait, the rest are dropped.
   - Accepted, for a mod with a share handler ("share.handler"): the handler
     runs (share-handler.js) with { from, data, gameOpen }; it may use the
     mod's storage and post messages to the mod in the open game
     (asciimod:share-message, asciiwraps.share.onMessage). If it fails or
     runs too long, the item goes to the inbox instead and the player is
     told, so nothing is lost.
   - Accepted, for a mod without one (or as that fallback): saved in the
     inbox, and a running mod is told at once (asciimod:share); it takes its
     items when it listens, now or at a later game load, and they leave the
     inbox then.
   - onIdle: called when the last waiting link is done (main.js quits then
     when it was started by a link alone).
   - A mod's own links (asciiwraps.share.link / copyLink): under its route,
     its data checked against its declaration, with the player's name as "from"
     when the game page gives one that fits (playerName); copyLink writes
     the clipboard here, at most once a second per mod. A mod with no route
     cannot make links. */
const { app, dialog, clipboard } = require('electron');
const path = require('path');
const shareLink = require('./share-link.js');
const shareInbox = require('./share-inbox.js');
const handlerRules = require('./share-handler-rules.js');
const testBuild = require('./test-build.js');

const QUEUE = 3;
const COPY_GAP_MS = 1000;

// ---------------------------------------------------------------- the scheme
function protocolClient() {
  if (app.isPackaged) return { exe: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: [] };
  return { exe: process.execPath, args: [path.resolve(app.getAppPath())] };
}
const scheme = () => (testBuild.current() || {}).scheme || shareLink.SCHEME;
const testRun = argv => process.env.ASCIIWRAPS_QUIET === '1' || argv.some(a => typeof a === 'string' && a.startsWith('--user-data-dir='));
function registerProtocol({ argv = process.argv, log = () => {} } = {}) {
  if (testRun(argv)) { log('share: test run; the asciiwraps: links are left to the installed app'); return false; }
  const { exe, args } = protocolClient();
  try {
    const ok = app.setAsDefaultProtocolClient(scheme(), exe, args);
    if (!ok) log('share: could not register the asciiwraps: links');
    return ok;
  } catch (err) { log(`share: could not register the asciiwraps: links: ${err.message}`); return false; }
}
// Only when they point at this copy of the app.
function unregisterProtocol() {
  const { exe, args } = protocolClient();
  const name = scheme();
  try { if (app.isDefaultProtocolClient(name, exe, args)) return app.removeAsDefaultProtocolClient(name, exe, args); }
  catch {}
  return false;
}

// ---------------------------------------------------------------- receiving
// options: file (the inbox), scriptmods, getGameContents, parent() (the
// window to put questions over, or null), openBrowseMods(), indexEntry(id)
// (the mod index's entry for a mod the player could download, or null),
// playerName() -> Promise of the player's name in the open game, or null,
// refreshList() -> Promise (that index fetched again: true when it was),
// resolveRoute(route) -> mod id or null, refreshRoutes() -> Promise
// (uri.json fetched again), routeOf(id) -> route or null, handlers
// (share-handler.js), onIdle(), log.
function create({
  file, scriptmods, getGameContents, parent = () => null, openBrowseMods = () => {}, indexEntry = () => null, refreshList = async () => false, playerName = async () => null,
  resolveRoute = () => null, refreshRoutes = async () => false, routeOf = () => null, handlers = null, onIdle = () => {}, log = () => {},
}) {
  const inbox = shareInbox.create({ file, log });
  if (handlers) {
    handlers.register({
      storageCall: (id, op, key, json) => scriptmods.storageCall(id, op, key, json),
      post: (id, json) => post(id, json),
      log,
    });
  }
  const queue = [];
  let busy = false;
  let current = null;               // the link being asked about
  let started = false;
  const lastCopy = new Map();       // mod id -> time of its last copyLink

  function box(options) {
    const owner = parent();
    const opts = { title: 'Shared link', noLink: true, buttons: ['OK'], ...options };
    return owner && !owner.isDestroyed() && owner.isVisible() ? dialog.showMessageBox(owner, opts) : dialog.showMessageBox(opts);
  }
  const sentence = text => { const s = String(text); return s.charAt(0).toUpperCase() + s.slice(1); };

  // argv: a command line (the first start's, or a second start's).
  function receive(argv) {
    for (const arg of Array.isArray(argv) ? argv : []) {
      if (!shareLink.looksLikeAppUrl(arg)) continue;
      const link = shareLink.parseAppUrl(arg);
      if (!link) {
        log('share: an asciiwraps: address that is not a share link');
        if (!queue.some(q => q.broken) && queue.length < QUEUE) queue.push({ broken: true, route: '(damaged)' });
        continue;
      }
      if ([current, ...queue].some(q => q && q.route === link.route && q.data === link.data)) continue;   // a double click
      if (queue.length >= QUEUE) { log(`share: a link for ${link.route} was dropped (too many at once)`); continue; }
      queue.push(link);
    }
    if (started) next();
  }
  // Whether a link waits or is being handled.
  const pending = () => busy || queue.length > 0;
  // Once the app can show its questions (main.js: the launcher is up).
  function start() { started = true; next(); }
  async function next() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const link = current = queue.shift();
        try { await handle(link); }
        catch (err) { log(`share: a link for ${link.route} failed: ${err && err.stack || err}`); }
      }
    } finally { busy = false; current = null; }
    try { onIdle(); } catch (err) { log(`share: ${err && err.stack || err}`); }
  }

  async function refuse(id, target) {
    const name = target.name || id;
    if (target.why === 'not-installed') {
      let entry = indexEntry(id), fetched = true;
      if (!entry) { fetched = await refreshList(); entry = indexEntry(id); }   // listed since the last launch?
      if (!entry && !fetched) {
        return box({ type: 'info', message: 'This link is for a mod you don\'t have.', detail: `The mod list couldn't be checked. Try the link again when you're online ("${id}").` });
      }
      if (!entry) {
        return box({ type: 'info', message: 'This link is for a mod you don\'t have.', detail: `It isn't in the mod list either ("${id}").` });
      }
      return box({
        type: 'info', message: `This link is for ${entry.name}, which isn't installed.`,
        detail: 'Download it from Browse mods, then open the link again.', buttons: ['Browse mods', 'Close'], defaultId: 0, cancelId: 1,
      }).then(({ response }) => { if (response === 0) openBrowseMods(); });
    }
    if (target.why === 'not-signed') return box({ type: 'info', message: `${name} can't receive shared links.`, detail: 'Only Verified mods can receive shared links.' });
    if (target.why === 'no-share') return box({ type: 'info', message: `${name} doesn't take shared links.`, detail: 'Your copy may be older than the link. Update it, then open the link again.' });
    if (target.why === 'off') return box({ type: 'info', message: `${name} is off.`, detail: 'Turn it on in Configure themes and mods, then open the link again.' });
    return box({ type: 'info', message: `${name} can't take shared links right now.`, detail: sentence(target.text || '') + '.' });
  }
  const unfit = (name, err) => box({
    type: 'warning', message: `This link doesn't work with ${name}.`,
    detail: `${sentence(err.message)}\nIt may be damaged, or made for another version of the mod.`,
  });

  // shareTarget, and the mod must be on (and approved) as well.
  function targetOf(id) {
    const target = scriptmods.shareTarget(id);
    return target.ok && !target.mod.enabled ? { ok: false, why: 'off', name: target.mod.name } : target;
  }

  async function handle(link) {
    if (link.broken) return box({ type: 'info', message: 'This link is damaged.', detail: 'Ask for the link again.' });
    let id = resolveRoute(link.route);
    if (!id && await refreshRoutes()) id = resolveRoute(link.route);
    if (!id) {
      log(`share: a link for the unknown route "${link.route}" refused`);
      return box({ type: 'info', message: 'This link isn\'t for a mod this app knows.', detail: 'The app may need an update, or the link may be damaged.' });
    }
    const target = targetOf(id);
    if (!target.ok) { log(`share: a link for ${id} refused: ${target.why}`); return refuse(id, target); }
    const { name, share } = target.mod;
    let read;
    try { read = shareLink.readLink(id, link.data, share); }
    catch (err) {
      if (!(err instanceof shareLink.ShareError)) throw err;
      log(`share: a link for ${id} does not fit its "share": ${err.message}`);
      return unfit(name, err);
    }
    const lines = shareLink.describe(share, read.d).map(row => `${row.label}: ${row.value}`);
    const { response } = await box({
      type: 'question',
      message: `${read.from || 'Someone'} shared a ${share.noun} with you`,
      detail: [`For ${name}`, '', ...lines, ...(read.from ? ['', `"${read.from}" was written by whoever made this link. It isn't verified.`] : [])].join('\n'),
      buttons: [share.button, 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) { log(`share: a ${share.noun} for ${id} was declined`); return null; }
    // The mod may have changed while the question was up.
    const again = targetOf(id);
    if (!again.ok) return refuse(id, again);
    try { read = shareLink.readLink(id, link.data, again.mod.share); }
    catch (err) { if (!(err instanceof shareLink.ShareError)) throw err; return unfit(name, err); }
    log(`share: a ${share.noun} for ${id} accepted${read.from ? '' : ' (no sender name)'}`);
    const handler = again.mod.share.handler && handlers ? scriptmods.shareHandler(id) : null;
    if (handler) {
      const gameOpen = scriptmods.runsInGame(id);
      const result = await handlers.run({ id, file: handler.file, source: handler.source, from: read.from, data: read.d, gameOpen });
      if (result.ok) { log(`share: ${id}'s handler took the ${again.mod.share.noun}`); return null; }
      log(`share: ${id}'s handler ${result.timedOut ? 'timed out' : 'failed'}: ${result.error}`);
      if (!handlerRules.afterRun(result).inbox) return null;
      const saved = await toInbox(id, name, read);
      if (!saved) return null;
      return box({ type: 'warning', message: `${name} couldn't take the ${again.mod.share.noun} right away.`, detail: `It's saved, and ${name} gets it the next time it runs in the game.` });
    }
    if (!await toInbox(id, name, read)) return null;
    tell(id);
    return null;
  }
  // Into the inbox; false (after telling the player) when it could not be saved.
  async function toInbox(id, name, read) {
    const added = inbox.add(id, { from: read.from, d: read.d });
    if (added.ok) return true;
    await box(added.full
      ? { type: 'warning', message: `${name} already has ${inbox.cap} shared items waiting.`, detail: 'Play with it on so it can take them, then open the link again.' }
      : { type: 'warning', message: 'It could not be saved.', detail: sentence(added.error || '') + '.' });
    return false;
  }

  // A share handler's asciiwraps.game.post: JSON text (share-handler-rules
  // checkPost, already) to the mod in the open game, if it runs there.
  function post(id, json) {
    const contents = getGameContents();
    if (!contents || contents.isDestroyed() || !scriptmods.runsInGame(id) || !scriptmods.shareFor(id)) return { error: 'the game is not open' };
    contents.send('asciimod:share-message', id, json);
    return { value: true };
  }

  // A running mod hears at once that something waits; one that is not
  // running takes it when it next runs and listens.
  function tell(id) {
    const contents = getGameContents();
    if (!contents || contents.isDestroyed() || !scriptmods.runnable(id).ok) return;
    contents.send('asciimod:share', id);
  }

  // ---------------------------------------------------------------- for the broker
  // Everything waiting for a running mod, checked again against its
  // declaration now (an item that no longer fits is dropped, logged):
  // [{ from (or null), data }].
  function take(id, declared) {
    const out = [];
    for (const item of inbox.take(id)) {
      try { out.push({ from: item.from, data: shareLink.validateData(declared, item.d) }); }
      catch (err) { log(`share: a waiting item for ${id} no longer fits its "share" and was dropped: ${err.message}`); }
    }
    if (out.length) log(`share: ${id} took ${out.length} shared item${out.length === 1 ? '' : 's'}`);
    return out;
  }
  // A mod's own link for data, under its route: { value: url } or { error }.
  async function makeLink(id, declared, data, copy) {
    const route = routeOf(id);
    if (!route) return { error: 'this mod has no link name yet (it is not in the app\'s list of share links, uri.json)' };
    let from = null, made;
    try { from = await playerName(); } catch {}
    if (!shareLink.isFrom(from)) from = null;     // not known, or a name links cannot hold: "Someone"
    try { made = shareLink.makeLink(route, declared, data, from); }
    catch (err) { if (err instanceof shareLink.ShareError) return { error: err.message }; throw err; }
    if (copy) {
      const now = Date.now();
      if (now - (lastCopy.get(id) || 0) < COPY_GAP_MS) return { error: 'at most one link a second can be copied' };
      lastCopy.set(id, now);
      clipboard.writeText(made.web);
    }
    return { value: made.web };
  }
  // Items of mods that are gone go with them (scriptmods.onChange).
  function prune() {
    for (const id of inbox.ids()) if (scriptmods.shareTarget(id).why === 'not-installed') { inbox.removeMod(id); log(`share: dropped what was waiting for ${id} (not installed)`); }
  }

  return { receive, start, pending, take, link: makeLink, prune, inbox };
}

module.exports = { create, registerProtocol, unregisterProtocol, protocolClient, QUEUE };
