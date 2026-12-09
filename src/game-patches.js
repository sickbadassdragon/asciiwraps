'use strict';
/* Small, local changes to the official client's own code, applied as it
   loads: the engine only.

   The engine (scriptPatterns, forUrl, apply, applyAll) takes a list of
   patches: { id, file, edits: [{ find, replace }], append?, match? }. The
   patches come from enabled, Verified mods (scriptmods.activePatches(), each
   mod's patches.json, see docs/script-mod-format.md). The game optimizations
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
//   game already has a sign-in for frames (itch.io), which Google sign-in now
//   takes. Instead of opening the frame sign-in's code tab, the game starts
//   the Google sign-in itself with the ticket's handoff (what that tab would
//   work out from the code) and opens the address it gets; main.js opens it in
//   the player's normal browser, and the game collects the sign-in as it does
//   for that tab. If the app sees that this can't work (see google-signin.js),
//   or the start fails, the game falls back to the code tab, with a new
//   ticket. Nothing else about signing in changes.
const lines = (...l) => l.join('\n');
const GS_FIND = 'if(window.BROWSERLANDS_RUNTIME?.activity)framed=false;';
const GS_DIRECT_FIND = '          const ticket = await prepared\n';
const GS_DIRECT_REPLACE = GS_DIRECT_FIND + lines(
  "          if(provider==='google'&&window.__asciiwrapsGoogleDirect!==false){",
  "            const status=document.getElementById('discord-signin-status');",
  '            const codeFlow=async()=>{',
  '              window.__asciiwrapsGoogleFallback=null;',
  '              const fresh=await (portalPreparation||preparePortal());portalPreparation=preparePortal();',
  "              const url=new URL('browserlands/signin.html',location.href);",
  '              url.hash=new URLSearchParams({nonce:fresh.nonce,proof:fresh.proof,api:auth.apiUrl(),join:String(join),provider});',
  "              window.open(url.href,'_blank','noopener');",
  '              collectFromTab(fresh.handoff,provider);',
  "              status.textContent='Your code: '+fresh.code+'. Enter it in the new tab.';",
  '            };',
  '            try{',
  "              const response=await fetch(auth.apiUrl()+'/v1/auth/google/start',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({return_to:location.origin+'/play/browserlands/signin',join:null,handoff:ticket.handoff})});",
  '              const payload=await response.json();',
  "              if(!response.ok||!payload.ok||typeof payload.url!=='string')throw new Error('start');",
  "              window.__asciiwrapsGoogleFallback=()=>{window.__asciiwrapsGoogleDirect=false;codeFlow().catch(()=>{status.textContent='Could not connect to Google. Try again.';});};",
  '              collectFromTab(ticket.handoff,provider);',
  "              status.textContent='Finish signing in with Google in your browser. The game continues by itself.';",
  "              window.open(payload.url,'_blank','noopener');",
  '              return;',
  '            }catch{}',
  '            await codeFlow();',
  '            return;',
  '          }',
  '',
);
const BUILTIN_PATCHES = [
  {
    id: 'google-signin',
    file: 'browserlands/account-entry.js',
    // In file order.
    edits: [
      { find: GS_FIND, replace: GS_FIND + "if(provider==='google')framed=true;" },
      { find: GS_DIRECT_FIND, replace: GS_DIRECT_REPLACE },
    ],
  },
];

module.exports = { matcherFor, scriptPatterns, forUrl, apply, applyAll, BUILTIN_PATCHES };
