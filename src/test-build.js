'use strict';
/* A test build of the installer and the updates only (scripts/build.js
   --update-test, never a release: build.js refuses to make a release that
   has it, and checks the release's app.asar for it). package.json
   "asciiwrapsUpdateTest":
     { server: "http://127.0.0.1:<port>", publicKeyPem, userData, sharedDir,
       name, appId, scheme, answer? }
   What GitHub would answer comes from the local server, the list is signed
   with a test key, it has its own profile and shared-account folders, its own
   name, appId and link scheme, it always runs quiet, and "answer" ("update"
   or "later") takes the place of the message boxes. Nothing on the command
   line or in the environment can turn any of it on. */
const path = require('path');

// The test settings in a package.json, or null. Settings that are there but
// not usable throw: a test build must never fall back to the real profile.
function read(pkg) {
  const t = pkg && pkg.asciiwrapsUpdateTest;
  if (t === undefined) return null;
  const text = k => typeof t[k] === 'string' && t[k];
  if (!t || !/^http:\/\/127\.0\.0\.1:\d+$/.test(t.server) || !text('publicKeyPem') || !text('name') || !text('appId')
    || !['userData', 'sharedDir'].every(k => text(k) && path.isAbsolute(t[k]))
    || !/^[a-z][a-z0-9-]*$/.test(t.scheme) || t.scheme === 'asciiwraps') throw new Error('package.json "asciiwrapsUpdateTest" is not usable');
  return t;
}
// The running app's: only a packaged one has any.
function current() {
  const { app } = require('electron');
  return app.isPackaged ? read(require('../package.json')) : null;
}
// fetch for a test build: GitHub's two addresses go to the local server, and
// nothing else is fetched at all.
const fetchFor = t => (url, init) => {
  const m = /^https:\/\/(github\.com|raw\.githubusercontent\.com)\//.exec(String(url));
  return m ? fetch(t.server + '/' + String(url).slice(m[0].length), init) : Promise.reject(new Error('a test build does not fetch ' + url));
};
// The answer in place of a message box (the first button, or the cancel one
// for "later"), or null to show it.
function boxAnswer(t, options) {
  if (!t || !['update', 'later'].includes(t.answer)) return null;
  return { response: t.answer === 'later' && (options.buttons || []).length > 1 ? options.cancelId : 0 };
}

module.exports = { read, current, fetchFor, boxAnswer };
