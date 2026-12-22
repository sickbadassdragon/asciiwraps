'use strict';
/* Small, local changes to the official client's own code, applied as it
   loads: the engine only.

   The engine (scriptPatterns, forUrl, apply, applyAll) takes a list of
   patches: { id, file, edits: [{ find, replace }], append?, match? }. The
   patches come from enabled, Verified mods (scriptmods.activePatches(), each
   mod's patches.json, see docs/making-mods/game-code.md). The game optimizations
   that come with the app are such mods (builtin-mods/<id>/, written as
   patches.src.js); there is no built-in patch list any more. Mods are
   applied in mod id order, each mod's patches in its own order.

   Every patch:
     - finds its target by exact text, and when a target is not there exactly
       once (the game changed) does nothing at all, with one console note;
     - should only change work the page does for itself: nothing that is sent
       to the game's server, and no game state, is changed;
     - checks window.__asciilandsPerfOff (.all, or its mod's offKey) before
       its own code, and then does exactly what the game's own code does, so
       turning its mod off works at once, without a reload. */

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
//   waits for it. In the app the game takes that path for Google and Discord
//   (since Dec 2026 by its own test of the user agent; edit 1 makes the same
//   test, and changes nothing where the game's is there). Instead of opening
//   that tab at once and showing the code in one line, the dialog shows the
//   steps, the code in large type with a Copy button, and an "Open sign-in
//   page" button that is greyed out for 3 seconds so it is not clicked before
//   the steps are read; after 180 seconds it says the code has expired
//   (edit 2, the same as the stable app's). main.js opens that page in the
//   player's normal browser. Nothing else about signing in changes. (The
//   game's server ties a sign-in to a cookie in the browser that started it,
//   so the code can't be skipped from the app's side.)
const GS_FIND = 'if(window.BROWSERLANDS_RUNTIME?.activity)framed=false;';
const GS_IN_APP = String.raw`if(!framed&&/\b(?:Electron|AsciilandsDesktop)\//.test(navigator.userAgent))framed=true;`;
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
const BUILTIN_PATCHES = [
  {
    id: 'google-signin',
    file: 'browserlands/account-entry.js',
    // In file order.
    edits: [
      { find: GS_FIND, replace: GS_FIND + GS_IN_APP },
      { find: GS_PANEL_FIND, replace: GS_PANEL_CODE + GS_PANEL_FIND },
    ],
  },
];

module.exports = { matcherFor, scriptPatterns, forUrl, apply, applyAll, BUILTIN_PATCHES };
