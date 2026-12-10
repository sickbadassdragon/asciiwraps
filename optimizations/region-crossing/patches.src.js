'use strict';
/* region-crossing: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   game_web_app.js:
   "travel-push"   the region state that arrives with a crossing put every
                   structure and resource node into the engine, and the map
                   load that follows clears them and puts them all in again.
                   When a map load follows, the first set is left out; when
                   none follows (or something goes wrong) they are put in as
                   the game does. offKey "travelPush".
   "minimap-defer" a minimap rebuild asked for by the zone panel (thousands of
                   building marks on arrival) runs in the next frame.
                   offKey "minimapDefer".
   (The appended helpers' comments say "see game-patches.js": that is where
   they were written; they are kept word for word.)

   Moved word for word from src/game-patches.js (TP_*, TRAVEL_PUSH, MD_*, MINIMAP_DEFER). */
const { OFF, lines } = require('../patch-helpers.js');

// ---- game_web_app.js "travel-push". A crossing's travel_result carries the new
// region's state. applyAuthoritativeStatePayload(msg.state, true) clears the
// engine's structures and resource nodes and puts in every one of the new
// region's (5,970 structures took 233 ms). Then the map load is requested; when
// it finishes, akOnLoadReady runs reapplyAuthoritativeStateToWasm('map-ready'),
// which clears them all again and puts every one in again (the load itself also
// empties the engine's building instances). With this patch, when a map load
// will follow (worked out before the state is applied, from the map and region the
// message names, with the same tests maybeRequestZoneMapLoad makes), the pushes
// made while it is applied are kept in a list instead; when none will follow,
// nothing is kept and the game's own path runs unchanged. A kept list:
//   - when, after maybeRequestZoneMapLoad('travel_result'), a map load is
//     requested or pending, waits; the next clear of the engine's
//     structures or nodes (the map-ready reapply, or any other full state message)
//     drops it, since everything in it is put in again from the state then;
//   - when no map load was asked for after all (the load call failed), is put
//     in at once, in the same task;
//   - if applying it throws, is put in at once, as far as it got;
//   - if the crossing ends without such a clear (failure, disconnect), or 10 s
//     pass, is put in from the current state (each id's current row; ids
//     removed since, and ids a later state message pushed itself, are skipped).
// Only the engine calls (and what pushAuthoritative*ToWasm does with them) move;
// the state itself is set exactly as before.
const TP_APPLY_FIND = lines(
  '          applyAuthoritativeStatePayload(msg.state, true);',
  '        if (!msg || !msg.ok)',
);
const TP_APPLY_REPLACE = lines(
  '        {',
  '          var alTp = msg.ok && window.__asciilandsTravelPush ? window.__asciilandsTravelPush.begin(msg) : null, alTpDone = false;',
  '          try { applyAuthoritativeStatePayload(msg.state, true); alTpDone = true; }',
  '          finally { if (alTp) alTp.hold(!alTpDone); }',
  '        }',
  '        if (!msg || !msg.ok)',
);
const TP_DECIDE_FIND = "        maybeRequestZoneMapLoad('travel_result');";
const TP_DECIDE_REPLACE = lines(
  TP_DECIDE_FIND,
  '        if (window.__asciilandsTravelPush) window.__asciilandsTravelPush.decide();',
);
const TP_NODE_FIND = lines(
  '              pushAuthoritativeNodeToWasm(node);',
  '          }',
  '        }',
  '        for (const removed of statePayload.removed_structures || []) {',
);
const TP_NODE_REPLACE = lines(
  "              (window.__asciilandsTravelPush && window.__asciilandsTravelPush.keep(node, 'node')) || pushAuthoritativeNodeToWasm(node);",
  '          }',
  '        }',
  '        for (const removed of statePayload.removed_structures || []) {',
);
const TP_STRUCT_FIND = lines(
  '            pushAuthoritativeStructureToWasm(st);',
  '        }',
  '        var towns = Array.isArray(statePayload.towns) ? statePayload.towns : [];',
);
const TP_STRUCT_REPLACE = lines(
  "            (window.__asciilandsTravelPush && window.__asciilandsTravelPush.keep(st, 'structure')) || pushAuthoritativeStructureToWasm(st);",
  '        }',
  '        var towns = Array.isArray(statePayload.towns) ? statePayload.towns : [];',
);
const TP_RESET_S_FIND = lines(
  '      function resetAuthoritativeStructuresInWasm()',
  '      {',
);
const TP_RESET_S_REPLACE = lines(
  TP_RESET_S_FIND,
  "        if (window.__asciilandsTravelPush) window.__asciilandsTravelPush.cleared('structure');",
);
const TP_RESET_N_FIND = lines(
  '      function resetAuthoritativeNodesInWasm()',
  '      {',
);
const TP_RESET_N_REPLACE = lines(
  TP_RESET_N_FIND,
  "        if (window.__asciilandsTravelPush) window.__asciilandsTravelPush.cleared('node');",
);
const TRAVEL_PUSH = `
;(function () {
  'use strict';
  // asciiwraps "travel-push": see game-patches.js.
  var off = function () { var o = globalThis.__asciilandsPerfOff; return !!(o && (o.all || o.travelPush)); };
  var list = { structure: [], node: [] }, taking = false, timer = 0, rel = null;
  // Ids a later state message pushed itself while the list waited (the engine has those
  // as the game left them, so they are not put in again).
  var since = { structure: {}, node: {} };
  function drop() { list = { structure: [], node: [] }; since = { structure: {}, node: {} }; stopTimer(); }
  var stats = { held: 0, notHeld: 0, dropped: 0, pushedNow: 0, pushedLater: 0, last: '' };
  function stopTimer() { if (timer) { clearTimeout(timer); timer = 0; } }
  // Whether maybeRequestZoneMapLoad('travel_result') will ask for a map load (or wait
  // for one), worked out before the state is applied as it will be after it: the same tests on
  // the map and region the message names (applyZoneStateFromMessage), read without
  // side effects. When it says no, nothing is kept and the game's path runs unchanged.
  function loadFollows(msg) {
    try {
      if (typeof RequestMapLoad !== 'function') return false;
      var target = normalizeRuntimeAssetRel(msg && msg.map_rel ? String(msg.map_rel) : (ak_wsState.currentMapRel || ''));
      if (!target.length) return false;
      var loaded = typeof GetCurrentMapRel === 'function' ? String(GetCurrentMapRel() || '') : '';
      if (loaded !== target) return true;
      var zone = msg && msg.zone_id ? String(msg.zone_id) : (msg && msg.destination_zone_id ? String(msg.destination_zone_id) : String(ak_wsState.currentZoneId || ''));
      return !!ak_wsState.loadedZoneId && !!zone && ak_wsState.loadedZoneId !== zone && typeof Module._AK_ForceNextMapLoad === 'function';
    } catch (err) { return false; }
  }
  // Puts the kept rows in: the rows themselves (same task), or each id's current row.
  function putIn(current, why) {
    var nodes = list.node, structures = list.structure, pushed = since;
    drop();
    if (!nodes.length && !structures.length) return;
    stats.last = why + ':' + nodes.length + '/' + structures.length;
    var state = ak_wsState.authoritativeState || {};
    // A node's look comes from the map named in currentMapRel when it is pushed; the
    // game pushed these before the message moved currentMapRel to the new map.
    var nowRel = ak_wsState.currentMapRel, swap = rel !== null && rel !== nowRel;
    if (swap) ak_wsState.currentMapRel = rel;
    try {
      for (var i = 0; i < nodes.length; i++) {
        var nid = String(nodes[i].id || '');
        var node = !current ? nodes[i] : pushed.node[nid] ? null : (state.resourceNodes || {})[nid];
        if (node) pushAuthoritativeNodeToWasm(node);
      }
    } finally { if (swap && ak_wsState.currentMapRel === rel) ak_wsState.currentMapRel = nowRel; }
    for (var j = 0; j < structures.length; j++) {
      var sid = String(structures[j].id || '');
      var row = !current ? structures[j] : pushed.structure[sid] ? null : (state.structures || {})[sid];
      if (row) pushAuthoritativeStructureToWasm(row);
    }
    if (current) stats.pushedLater++; else stats.pushedNow++;
  }
  var api = {
    stats: stats,
    pending: function () { return list.structure.length + list.node.length; },
    // Before the travel_result state is applied: keep its engine pushes, when a map load will follow.
    begin: function (msg) {
      if (off()) return null;
      // A list still waiting from an earlier crossing: applying this state clears the engine's
      // structures and nodes and puts its own in, so the old list has nothing left to do.
      if (list.structure.length || list.node.length) { stats.dropped++; drop(); }
      if (!loadFollows(msg)) { stats.notHeld++; return null; }
      taking = true;
      rel = ak_wsState.currentMapRel;
      return api;
    },
    // Called for every structure or node push from a state message: kept while taking,
    // otherwise only noted (when a list waits) and pushed by the game as usual.
    keep: function (row, kind) {
      if (!taking) { if (list[kind].length) since[kind][String((row && row.id) || '')] = true; return false; }
      list[kind].push(row);
      return true;
    },
    // After the state is applied. If it threw, what it got to goes in now.
    hold: function (threw) {
      taking = false;
      if (threw) { putIn(false, 'error'); return; }
      if (list.structure.length || list.node.length) { stopTimer(); timer = setTimeout(function () { timer = 0; putIn(true, 'timeout'); }, 10000); }
    },
    // After maybeRequestZoneMapLoad: without a map load to follow, in now.
    decide: function () {
      if (!list.structure.length && !list.node.length) return;
      if (off() || !(ak_wsState.mapLoadRequestedRel || ak_wsState.pendingMapReload)) putIn(false, 'no-load');
      else stats.held++;
    },
    // The engine's structures (or nodes) were cleared: what was kept goes in again from the state anyway.
    cleared: function (kind) {
      if (taking || !list[kind].length) return;
      stats.dropped++;
      stats.last = 'cleared:' + kind + ':' + list[kind].length;
      list[kind] = []; since[kind] = {};
      if (!list.structure.length && !list.node.length) stopTimer();
    },
  };
  window.__asciilandsTravelPush = api;
  // A crossing that ends without the map-ready clear (failed, disconnected).
  window.addEventListener('browserlands-zone-transfer', function (event) {
    if (event.detail && event.detail.active) return;
    if (list.structure.length || list.node.length) putIn(true, 'transfer-end');
  });
})();
`;

// ---- game_web_app.js "minimap-defer". refreshZonePanel() ends with
// refreshZoneMinimap(show), which on arrival in a region (or after a building
// change) builds a mark for every building on the minimap (about 6,000 SVG
// elements, 142 ms, inside the map-ready frame). When that call would rebuild
// the buildings (the map is shown, its 200 ms throttle has passed, and the
// buildings changed or the map's layers are new), it runs in the next frame
// instead, once for any number of asks; whether the map is shown is then worked
// out as the game's own minimap timer does. Every other call runs at once.
const MD_FIND = lines(
  '        refreshBuildModeDock(show);',
  '        refreshZoneMinimap(show);',
);
const MD_REPLACE = lines(
  '        refreshBuildModeDock(show);',
  `        if (${OFF('minimapDefer')} || !window.__asciilandsMinimapDefer || !window.__asciilandsMinimapDefer(show)) refreshZoneMinimap(show);`,
);
const MINIMAP_DEFER = `
;(function () {
  'use strict';
  // asciiwraps "minimap-defer": see game-patches.js.
  var raf = 0, stats = { deferred: 0, asks: 0, ran: 0 };
  function run() {
    raf = 0;
    stats.ran++;
    refreshZoneMinimap(isRuntimePlayable() && !ak_uiState.inGameMenuVisible);
  }
  window.__asciilandsMinimapDefer = function (show) {
    if (raf) {
      // Hidden now: cancel and let this call hide it at once.
      if (!show) { cancelAnimationFrame(raf); raf = 0; return false; }
      stats.asks++;
      return true;
    }
    if (!show || typeof requestAnimationFrame !== 'function') return false;
    var panel = document.getElementById('minimap-panel'), svg = document.getElementById('minimap-svg');
    if (!panel || !svg) return false;
    if (svg._mapRefreshAt && performance.now() - svg._mapRefreshAt < 200) return false;
    var cache = svg._mapLayers;
    if (cache && cache.structureRevision === minimapStructureRevision && cache.buildings && cache.buildings.parentNode === svg) return false;
    stats.deferred++;
    raf = requestAnimationFrame(run);
    return true;
  };
  window.__asciilandsMinimapDefer.stats = stats;
})();
`;

module.exports = [
  {
    id: 'travel-push',
    file: 'game_web_app.js',
    // In file order.
    edits: [
      { find: TP_APPLY_FIND, replace: TP_APPLY_REPLACE },
      { find: TP_DECIDE_FIND, replace: TP_DECIDE_REPLACE },
      { find: TP_RESET_S_FIND, replace: TP_RESET_S_REPLACE },
      { find: TP_RESET_N_FIND, replace: TP_RESET_N_REPLACE },
      { find: TP_NODE_FIND, replace: TP_NODE_REPLACE },
      { find: TP_STRUCT_FIND, replace: TP_STRUCT_REPLACE },
    ],
    append: TRAVEL_PUSH,
  },
  { id: 'minimap-defer', file: 'game_web_app.js', edits: [{ find: MD_FIND, replace: MD_REPLACE }], append: MINIMAP_DEFER },
];
