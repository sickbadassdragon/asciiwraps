'use strict';
/* page-flags: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/page-flags.js "modal-flag": the game works out three body
   classes after every change to the page. One of them searched the whole page
   for a shown .ui-modal each time. The patch keeps the browser's own live
   list of .ui-modal elements and checks those. */
const { OFF } = require('../patch-helpers.js');

module.exports = [
  {
    id: 'modal-flag',
    file: 'browserlands/page-flags.js',
    edits: [{
      find: "['ak-modal-open', () => !!document.querySelector('.ui-modal:not([hidden])')],",
      replace: `['ak-modal-open', (c => () => { if (${OFF('pageFlags')}) return !!document.querySelector('.ui-modal:not([hidden])'); for (let i = 0; i < c.length; i++) if (!c[i].hasAttribute('hidden')) return true; return false; })(document.getElementsByClassName('ui-modal'))],`,
    }],
  },
];
