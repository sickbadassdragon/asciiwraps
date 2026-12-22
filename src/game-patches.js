'use strict';
/* Small, local changes to the game's own client code, applied as it
   loads; the engine only.

   The engine (scriptPatterns, forUrl, apply, applyAll) takes a list of
   patches: { id, file, edits: [{ find, replace }], append?, match? }. The
   patches are the app's own ones below (desktop-signin, google-signin), then every game
   optimization's (optimizations/<id>/patches.json, made from its
   patches.src.js; src/optimizations.js reads them), optimizations in id
   order, each one's patches in its own order. All of them are always on.

   Every patch:
     - finds its target by exact text, and when a target is not there exactly
       once (the game changed) does nothing at all, with one console note;
     - should only change work the page does for itself: nothing that is sent
       to the game's server, and no game state, is changed;
     - checks window.__asciilandsPerfOff (.all, or its optimization's
       offKey) before its own code, and then does exactly what the game's own
       code does. Nothing in the app sets it any more (every optimization is
       always on); it is kept so the patches stay byte-identical, and so
       window.__asciilandsPerfOff.all = true in the developer tools still
       runs the game's own code, for comparing. */

const GAME_WEB_APP = /\/play\/game_web_app\.js(\?|$)/;

const count = (text, find) => {
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + find.length)) n++;
  return n;
};

// The URL test for a patch's file ("game_web_app.js" or
// "browserlands/<name>.js"), made once per file.
const matchers = new Map();
function matcherFor(file) {
  let re = matchers.get(file);
  if (!re) {
    re = file === 'game_web_app.js' ? GAME_WEB_APP : new RegExp('/play/' + String(file).replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&') + '(\\?|$)');
    matchers.set(file, re);
  }
  return re;
}
const matches = (patch, url) => (patch.match || matcherFor(patch.file)).test(String(url).split('#')[0]);

// URL patterns (for the request interception) of every script a patch in
// the list changes.
const scriptPatterns = (root, patches) => [...new Set(patches.map(p => root + p.file + '*'))];

// The patches in the list for a script URL, in order.
const forUrl = (url, patches) => patches.filter(p => matches(p, url));

// Applies one patch to a script's text. Every target must occur exactly once,
// or nothing of the patch is applied.
function apply(patch, text) {
  const counts = patch.edits.map(edit => count(text, edit.find));
  const bad = counts.findIndex(n => n !== 1);
  if (bad !== -1) {
    const n = counts[bad];
    return {
      found: counts, applied: false, text,
      note: `${patch.id}: target ${patch.edits.length > 1 ? (bad + 1) + ' ' : ''}${n ? 'found ' + n + ' times' : 'not found'} in ${patch.file}; left as it is`,
    };
  }
  let out = text;
  for (const edit of patch.edits) out = out.replace(edit.find, () => edit.replace);
  return { found: counts, applied: true, text: out + (patch.append || ''), note: `${patch.id}: applied` };
}

// Applies several patches in turn; each one is applied or skipped on its own.
function applyAll(patches, text) {
  const results = [];
  for (const patch of patches) {
    const out = apply(patch, text);
    results.push({ id: patch.id, found: out.found, applied: out.applied, note: out.note });
    text = out.text;
  }
  return { text, applied: results.some(r => r.applied), results };
}

// Part of the app itself, always on and with no off key: these make signing
// in work in the app, rather than making the game faster.
//
// Signing in from the app uses the game's own sign-in with a code: the game
// asks its server for a ticket, shows a 6-digit code, and its own page
// (browserlands/signin.html, opened in the player's normal browser by
// main.js) asks for that code and signs in there; the game then collects the
// session by itself. Google refuses to sign in inside an app window, and the
// game's server ties a sign-in to the browser that finished it, so the code
// can't be skipped from the app's side.
//
//   desktop-signin (browserlands/account-entry.js): the game takes that path
//   when it runs in a frame. This makes it take it in the app too (a user
//   agent with "Electron/" or "AsciilandsDesktop/"), for Google and Discord.
//   It is the same test the game's own desktop mode is specified to make
//   (client 0.5.13); the client served on 2026-12-10 did not have it yet, so
//   this stays until it does. With the game's own test in place this one
//   changes nothing, and it can be removed.
//
//   google-signin (browserlands/account-entry.js): the dialog. Instead of
//   opening the sign-in page at once and showing the code in one line, the
//   game's dialog shows the steps, the code in large type with a Copy code
//   button, and an "Open sign-in page" button. The page is never opened by
//   itself: only that button opens it, and the button cannot be pressed for
//   the first 3 seconds (it counts down), so the steps and the code are seen
//   first. The code is good for 180 seconds; after that the dialog says so.
//   Nothing else about signing in changes: the ticket, the page, and the
//   collecting are the game's own.
const DS_FIND = 'if(window.BROWSERLANDS_RUNTIME?.activity)framed=false;';
const DS_REPLACE = DS_FIND + String.raw`if(!framed&&/\b(?:Electron|AsciilandsDesktop)\//.test(navigator.userAgent))framed=true;`;
const GS_PANEL_FIND = "          window.open(url.href,'_blank','noopener')\n";
const GS_PANEL_CSS = [
  '#account-signin-dialog.aw-signin :is(#account-signin-detail,#account-signin-benefits,#discord-join-choice,#account-signin-confirm,#account-signin-google,#account-signin-perks){display:none!important}',
  '#account-signin-dialog.aw-signin #account-signin-cancel{display:block;width:100%}',
  '#asciiwraps-signin{margin:.8em 0 1em;text-align:left;line-height:1.5}',
  '#asciiwraps-signin>p{margin:0 0 .5em}',
  '#asciiwraps-signin ol{margin:0 0 1em;padding-left:1.6em}',
  '#asciiwraps-signin li{margin:.5em 0}',
  '#asciiwraps-signin .aw-code-row{display:flex;align-items:center;gap:1em;margin:.5em 0 .3em}',
  '#asciiwraps-signin .aw-code{font-size:2.6em;font-weight:600;letter-spacing:.12em;font-variant-numeric:tabular-nums;line-height:1.1;user-select:all}',
  '#asciiwraps-signin .aw-copy{font-size:1.05em;padding:.5em 1em}',
  '#asciiwraps-signin .aw-open{display:block;width:100%;font-size:1.1em;padding:.7em}',
  '#asciiwraps-signin .aw-open:disabled{opacity:.5;cursor:not-allowed}',
  '#asciiwraps-signin .aw-back{display:block;margin:.9em auto 0;background:none;border:0;padding:0;color:inherit;font:inherit;text-decoration:underline;cursor:pointer;opacity:.85}',
].join('');
// The code the dialog runs in place of opening the page at once. In scope
// there (the game's confirmSignIn): provider, url, ticket, dialog, direct,
// statusLine, collectFromTab and collecting.
const GS_PANEL_CODE = `
          if(window.top===window){
            const awName=provider==='google'?'Google':'Discord',awTitle=document.getElementById('account-signin-title'),awOldTitle=awTitle.textContent;
            const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
            direct.hidden=true;statusLine().textContent='';
            document.getElementById('asciiwraps-signin')?.remove();
            if(!document.getElementById('asciiwraps-signin-style')){const css=el('style',__CSS__);css.id='asciiwraps-signin-style';document.head.append(css);}
            const panel=el('section');panel.id='asciiwraps-signin';
            awTitle.textContent='Sign in with '+awName;dialog.classList.add('aw-signin');
            const steps=el('ol');
            const codeStep=el('li','Enter your code on the opened page.'),row=el('div',null,'aw-code-row'),codeText=el('span',ticket.code.slice(0,3)+' '+ticket.code.slice(3),'aw-code'),copy=el('button','Copy code','aw-copy');
            copy.type='button';codeText.setAttribute('aria-label','Code '+ticket.code.split('').join(' '));
            copy.onclick=async()=>{try{await navigator.clipboard.writeText(ticket.code);copy.textContent='Copied';}catch{const r=document.createRange();r.selectNodeContents(codeText);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);copy.textContent='Press Ctrl+C';}setTimeout(()=>{copy.textContent='Copy code';},2000);};
            row.append(codeText,copy);codeStep.append(row);
            steps.append(el('li','Press the "Open sign-in page" button.'),codeStep,el('li','Sign in using your '+awName+' account and return to the game.'));
            // Only this button opens the page, and not in its first 3 seconds.
            const open=el('button','','primary aw-open');open.type='button';open.disabled=true;
            let wait=3,opened=false,expired=false;
            const label=()=>{open.textContent=wait>0?'Open sign-in page ('+wait+')':opened?'Open sign-in page again':'Open sign-in page';};label();
            const timer=setInterval(()=>{wait--;label();if(wait<=0){clearInterval(timer);open.disabled=expired;}},1000);
            open.onclick=()=>{if(wait>0||expired)return;window.open(url.href,'_blank','noopener');opened=true;label();statusLine().textContent='Waiting for you to sign in in your browser...';};
            // The code is good for 180 seconds from when the game asked for it.
            const expiry=setTimeout(()=>{expired=true;open.disabled=true;copy.disabled=true;codeText.style.opacity='.4';statusLine().textContent='This code has expired. Go back and choose '+awName+' again for a new one.';},Math.max(0,ticket.at+180000-Date.now()));
            const back=el('button','Back to other sign-in options','aw-back');back.type='button';
            const done=()=>{clearInterval(timer);clearTimeout(expiry);panel.remove();dialog.classList.remove('aw-signin');dialog.removeEventListener('close',done);};
            back.onclick=()=>{collecting=null;done();statusLine().textContent='';awTitle.textContent=awOldTitle;};
            panel.append(el('p','Follow these steps to sign in using '+awName+':'),steps,open,back);
            (document.getElementById('account-signin-terms')||awTitle).after(panel);
            dialog.addEventListener('close',done);
            collectFromTab(ticket.handoff,provider);
            return;
          }
`.slice(1).replace('__CSS__', () => JSON.stringify(GS_PANEL_CSS));
// --redirect-reports (docs/building.md): the game's /fpsreport chat command builds a
// frame-rate report and sends it to the game's server. With the flag, the one
// line that sends it hands the report to the app instead (a message to
// preload.js, which passes it on to main.js to save as a text file), and
// nothing of it goes to the server. The patch is in the list only when the
// app was started with the flag (game-page.js).
const REPORT_FLAG = '--redirect-reports';
const RR_FIND = "    if (typeof sendSocketMessage === 'function') sendSocketMessage({ type: 'fps_report', report: fpsReport() }, 'fps_report');\n";
const RR_REPLACE = "    window.postMessage({ asciiwrapsFpsReport: JSON.stringify(fpsReport()) }, location.origin);\n";
const REPORT_PATCHES = [
  { id: 'redirect-reports', file: 'browserlands/render-telemetry.js', edits: [{ find: RR_FIND, replace: RR_REPLACE }] },
];
const APP_PATCHES = [
  { id: 'desktop-signin', file: 'browserlands/account-entry.js', edits: [{ find: DS_FIND, replace: DS_REPLACE }] },
  { id: 'google-signin', file: 'browserlands/account-entry.js', edits: [{ find: GS_PANEL_FIND, replace: GS_PANEL_CODE + GS_PANEL_FIND }] },
];

// A patch list (an optimization's patches.json), checked strictly:
// [{ id, file, edits: [{ find, replace }], append? }], file
// "game_web_app.js" or "browserlands/<name>.js". Returns a clean copy, or
// throws with what is wrong.
const PATCH_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PATCH_FILE = /^(game_web_app\.js|browserlands\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.js)$/;
function validatePatches(value, name = 'patches.json') {
  const refuse = message => { throw new Error(message); };
  if (!Array.isArray(value) || !value.length) refuse(`${name} must be a list ([ ... ]) of at least one patch.`);
  const ids = new Set();
  return value.map((patch, i) => {
    const where = `${name}, patch ${i + 1}`;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) refuse(`${where} must be an object.`);
    for (const key of Object.keys(patch)) if (!['id', 'file', 'edits', 'append'].includes(key)) refuse(`${where} has an unknown field "${key}".`);
    if (typeof patch.id !== 'string' || !PATCH_ID.test(patch.id)) refuse(`${where}: "id" must be 1 to 48 lower-case letters, digits or "-".`);
    if (ids.has(patch.id)) refuse(`${name} has the patch id "${patch.id}" twice.`);
    ids.add(patch.id);
    if (typeof patch.file !== 'string' || !PATCH_FILE.test(patch.file)) refuse(`${where}: "file" must be "game_web_app.js" or "browserlands/<name>.js".`);
    if (!Array.isArray(patch.edits) || !patch.edits.length) refuse(`${where}: "edits" must be a list of at least one { "find", "replace" }.`);
    const edits = patch.edits.map((edit, j) => {
      const at = `${where}, edit ${j + 1}`;
      if (!edit || typeof edit !== 'object' || Array.isArray(edit)) refuse(`${at} must be an object.`);
      for (const key of Object.keys(edit)) if (key !== 'find' && key !== 'replace') refuse(`${at} has an unknown field "${key}".`);
      if (typeof edit.find !== 'string' || !edit.find) refuse(`${at}: "find" must be text that is not empty.`);
      if (typeof edit.replace !== 'string') refuse(`${at}: "replace" must be text.`);
      return { find: edit.find, replace: edit.replace };
    });
    const out = { id: patch.id, file: patch.file, edits };
    if (patch.append !== undefined) {
      if (typeof patch.append !== 'string') refuse(`${where}: "append" must be text.`);
      out.append = patch.append;
    }
    return out;
  });
}

module.exports = { matcherFor, scriptPatterns, forUrl, apply, applyAll, validatePatches, APP_PATCHES, REPORT_PATCHES, REPORT_FLAG };
