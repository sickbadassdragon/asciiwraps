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
//   game already has a sign-in for frames (itch.io): it opens its own
//   signin.html in another tab, shows a code, and waits for that tab to finish.
//   For Google, the app takes that path; main.js opens that page in the
//   player's normal browser. Nothing else about signing in changes.
const GS_FIND = 'if(window.BROWSERLANDS_RUNTIME?.activity)framed=false;';
const BUILTIN_PATCHES = [
  { id: 'google-signin', file: 'browserlands/account-entry.js', edits: [{ find: GS_FIND, replace: GS_FIND + "if(provider==='google')framed=true;" }] },
];

module.exports = { matcherFor, scriptPatterns, forUrl, apply, applyAll, BUILTIN_PATCHES };
