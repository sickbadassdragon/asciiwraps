'use strict';
/* Runs recolor.buildDetailed off the main process's thread, so building the
   recolour (half a second or more for the game's full set of stylesheets)
   never holds up input, menus or the image overrides. One job at a time:
   { id, sheets, palette, context } in, { id, result } or { id, error } out. */
const { parentPort } = require('worker_threads');
const recolor = require('./recolor.js');

parentPort.on('message', ({ id, sheets, palette, context }) => {
  try {
    parentPort.postMessage({ id, result: recolor.buildDetailed(sheets, palette, context || null) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err && err.stack || err) });
  }
});
