'use strict';
/* Small, local changes to the official client's own code, applied as it
   loads: the engine only.

   The engine (scriptPatterns, forUrl, apply, applyAll) takes a list of
   patches: { id, file, edits: [{ find, replace }], append?, match? }. The
   patches are the built-in ones below (google-signin), then every game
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

// Built into the app, always on, not a mod and not a switch: these make the
// game work in the app at all, rather than making it faster.
//   google-signin (browserlands/account-entry.js): Google refuses to sign in
//   inside an embedded browser ("This browser or app may not be secure"). The
//   game already has a sign-in for frames (itch.io): its own signin.html, in
//   another tab, asks for a code shown in the game and then signs in; the game
//   waits for it. For Google the app takes that path (edit 1). Instead of
//   opening that tab at once and showing the code in one line, the dialog
//   shows the steps, the code in large type with a Copy button, and an "Open
//   sign-in page" button that is greyed out for 3 seconds so it is not clicked
//   before the steps are read (edit 2). main.js opens that page in the
//   player's normal browser. Nothing else about signing in changes. (The
//   game's server ties a sign-in to a cookie in the browser that started it,
//   so the code can't be skipped from the app's side.)
const lines = (...l) => l.join(String.fromCharCode(10));
const GS_FIND = 'if(window.BROWSERLANDS_RUNTIME?.activity)framed=false;';
const GS_PANEL_FIND = "          window.open(url.href,'_blank','noopener')\n";
const GS_PANEL_CSS = [
  '#asciiwraps-google{margin:.6em 0 1em;text-align:left;line-height:1.45}',
  '#account-signin-dialog.aw-google :is(#account-signin-detail,#account-signin-benefits,#discord-join-choice,#account-signin-confirm,#account-signin-google,#account-signin-perks){display:none!important}',
  '#asciiwraps-google .aw-copy{font-size:1.05em;padding:.45em .9em}',
  '#asciiwraps-google .aw-back{display:block;margin:.7em auto 0;background:none;border:0;text-decoration:underline;cursor:pointer;opacity:.8}',
  '#asciiwraps-google>p{margin:0 0 .7em;opacity:.85}',
  '#asciiwraps-google ol{margin:0 0 .9em;padding-left:1.4em}',
  '#asciiwraps-google li{margin:.45em 0}',
  '#asciiwraps-google .aw-code-row{display:flex;align-items:center;gap:.8em;margin:.45em 0 .2em}',
  '#asciiwraps-google .aw-code{font-size:2.6em;font-weight:600;letter-spacing:.12em;font-variant-numeric:tabular-nums;line-height:1.1;user-select:all}',
  '#asciiwraps-google .aw-open{display:block;width:100%;font-size:1.1em;padding:.6em}',
  '#asciiwraps-google .aw-open:disabled{opacity:.45;cursor:not-allowed}',
].join('');
const GS_PANEL_REPLACE = lines(
  "          if(provider==='google'){",
  '            direct.hidden=true;statusLine().textContent=\'\';',
  "            document.getElementById('asciiwraps-google')?.remove();",
  "            if(!document.getElementById('asciiwraps-google-style')){const css=document.createElement('style');css.id='asciiwraps-google-style';css.textContent=" + JSON.stringify(GS_PANEL_CSS) + ';document.head.append(css);}',
  "            const panel=document.createElement('section');panel.id='asciiwraps-google';",
  "            const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};",
  "            document.getElementById('account-signin-title').textContent='Sign in with Google';dialog.classList.add('aw-google');",
  "            panel.append(el('p','To sign in using Google, follow the instructions below.'));",
  "            const steps=el('ol');",
  "            steps.append(el('li','Press \"Open sign-in page\" below. It opens in your browser.'));",
  "            const codeStep=el('li','Enter this code there:'),row=el('div',null,'aw-code-row'),codeText=el('span',ticket.code.slice(0,3)+' '+ticket.code.slice(3),'aw-code'),copy=el('button','Copy code','aw-copy');",
  "            copy.type='button';codeText.setAttribute('aria-label','Code '+ticket.code.split('').join(' '));",
  "            copy.onclick=async()=>{try{await navigator.clipboard.writeText(ticket.code);copy.textContent='Copied';}catch{const r=document.createRange();r.selectNodeContents(codeText);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);copy.textContent='Press Ctrl+C';}setTimeout(()=>{copy.textContent='Copy code';},2000);};",
  "            row.append(codeText,copy);codeStep.append(row);steps.append(codeStep);",
  "            steps.append(el('li','Sign into Google and return to the game.'));",
  "            const open=el('button','','primary aw-open');open.type='button';open.disabled=true;",
  "            let wait=3;const label=()=>{open.textContent=wait>0?'Open sign-in page ('+wait+')':'Open sign-in page';};label();",
  "            const timer=setInterval(()=>{wait--;label();if(wait<=0){clearInterval(timer);open.disabled=false;}},1000);",
  "            open.onclick=()=>{window.open(url.href,'_blank','noopener');open.textContent='Open sign-in page again';statusLine().textContent='Waiting for you to sign in in your browser...';};",
  "            const back=el('button','Back to other sign-in options','aw-back');back.type='button';",
  "            const done=()=>{clearInterval(timer);panel.remove();dialog.classList.remove('aw-google');};",
  "            back.onclick=()=>{collecting=null;done();statusLine().textContent='';document.getElementById('account-signin-title').textContent='Keep your adventure';};",
  "            panel.append(steps,open,back);(document.getElementById('account-signin-terms')||statusLine()).before(panel);",
  "            dialog.addEventListener('close',done,{once:true});",
  '            collectFromTab(ticket.handoff,provider);',
  '            return;',
  '          }',
  '',
) + GS_PANEL_FIND;
const BUILTIN_PATCHES = [
  {
    id: 'google-signin',
    file: 'browserlands/account-entry.js',
    // In file order.
    edits: [
      { find: GS_FIND, replace: GS_FIND + "if(provider==='google')framed=true;" },
      { find: GS_PANEL_FIND, replace: GS_PANEL_REPLACE },
    ],
  },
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

module.exports = { matcherFor, scriptPatterns, forUrl, apply, applyAll, validatePatches, BUILTIN_PATCHES };
