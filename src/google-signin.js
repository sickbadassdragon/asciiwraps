'use strict';
/* Google sign-in in the player's own browser, without a code.

   Google refuses to sign in inside an app's embedded browser. The game has a
   sign-in for frames (itch.io): its signin.html tab asks for a 6-digit code,
   turns it and a secret from the game window into a "handoff", and starts the
   provider's sign-in with it; the game window then collects the finished
   sign-in with the same handoff. The code only lets that tab work out the
   handoff, and the game window already has it.

   So for Google the patched game (game-patches.js, google-signin) starts the
   sign-in itself, with the handoff, and opens the address it gets back. The
   app opens that one address in the player's normal browser; the player signs
   in there, the browser lands on the game's "You're signed in" page, and the
   game window picks the sign-in up by itself.

   That only works if the game's server does not tie the start of a sign-in to
   a cookie in the browser that started it. The app looks at the start
   response's Set-Cookie header (bot-check cookies aside). If the server set
   one, the address is not opened, and the game falls back to the code at once
   (window.__asciiwrapsGoogleFallback, defined by the patch), with a new ticket.

   Kept free of Electron so plain node can test it. */

const START_URL = /^https:\/\/(api|api-na|api-ap)\.asciilands\.io\/v1\/auth\/google\/start(\?|$)/;
// Cookies Cloudflare and the like put on any response; they say nothing about
// how the sign-in is tied to a browser.
const IGNORED_COOKIE = /^(__cf|_cf|cf_)/i;
const PENDING_MS = 2 * 60 * 1000;

// The names of the cookies a response sets, apart from the ignored ones.
function bindingCookies(responseHeaders) {
  const out = [];
  for (const [name, value] of Object.entries(responseHeaders || {})) {
    if (name.toLowerCase() !== 'set-cookie') continue;
    for (const line of [].concat(value)) {
      const cookie = String(line).split(';')[0].split('=')[0].trim();
      if (cookie && !IGNORED_COOKIE.test(cookie)) out.push(cookie);
    }
  }
  return out;
}

function create() {
  let pending = null;   // { at, cookies: [...] } after a start response, until the address opens
  return {
    isStart: url => START_URL.test(String(url)),
    // The start call's response arrived.
    started(responseHeaders, now = Date.now()) {
      pending = { at: now, cookies: bindingCookies(responseHeaders) };
      return pending;
    },
    // The game window asks to open a new window. 'browser': open url in the
    // normal browser; 'fallback': don't open, switch the game to the code;
    // null: not part of a direct Google sign-in.
    decide(url, now = Date.now()) {
      if (!pending || now - pending.at > PENDING_MS) { pending = null; return null; }
      let u;
      try { u = new URL(url); } catch { return null; }
      if (u.protocol !== 'https:') return null;
      if (/\/play\/browserlands\/signin(\.html)?$/.test(u.pathname)) return null;   // the code flow's own tab
      const cookies = pending.cookies;
      pending = null;
      return cookies.length ? 'fallback' : 'browser';
    },
  };
}

module.exports = { create, bindingCookies, START_URL, PENDING_MS };
