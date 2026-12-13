'use strict';
/* asciiwraps-report (a system mod: part of the app, always on, not in the mod
   list; docs/script-mod-format.md "System mods"): the source of patches.json
   (node scripts/build-builtin-mods.js writes it; never edit patches.json by
   hand).

   "fps-report-ua" (browserlands/render-telemetry.js fpsReport()): the report
   a player sends by typing /fpsreport carries the browser's user agent in
   "ua". It now ends in " Asciiwraps/<app version>" (" Asciiwraps" when the
   version is not there), so the game's developer can tell reports sent from
   this app. The version is window.__asciiwrapsVersion, which the game
   window's preload (src/preload.js) puts on the game page from the app's
   package version. Only that one field of that one report changes:
   navigator.userAgent itself, the once-a-minute telemetry and every request
   the browser makes are left as they are. No off key: it cannot be switched
   off. */
const { lines } = require('../patch-helpers.js');

const UA_FIND = '      gpu: rawGpu(), ua: navigator.userAgent,';
// The version, if the preload gave one in the form it checks.
const SUFFIX = "' Asciiwraps' + (typeof window.__asciiwrapsVersion === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(window.__asciiwrapsVersion) ? '/' + window.__asciiwrapsVersion : '')";
const UA_REPLACE = lines(`      gpu: rawGpu(), ua: navigator.userAgent + ${SUFFIX},`);

module.exports = [
  {
    id: 'fps-report-ua',
    file: 'browserlands/render-telemetry.js',
    edits: [
      { find: UA_FIND, replace: UA_REPLACE },
    ],
  },
];
// For scripts/builtin-mods-tests.js (not part of patches.json).
Object.defineProperty(module.exports, 'UA', { value: { find: UA_FIND, replace: UA_REPLACE }, enumerable: false });
