'use strict';
/* discovery-sync: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   game_web_app.js "discovery-cache": every position update (every frame) runs
   syncIdentityToWS(), which read the discovered-regions list from
   localStorage, merged it and wrote it back. That block is skipped while
   everything it reads is the same as when it last ran (including the stored
   text), so its result would be the same. offKey "discoveryCache".

   Moved word for word from src/game-patches.js (DC_*). */
const { OFF, lines } = require('../patch-helpers.js');

// ---- game_web_app.js "discovery-cache". syncIdentityToWS() runs before every
// position update the engine sends (Module.linkEnsureInit, every frame). Its
// world-discovery block read the discovered-regions list from localStorage
// (thousands of regions), merged it with the server's copy, marked the current
// region and its neighbours, and wrote it back. Run again with the same inputs
// it gives an equal list and writes the same text. It is skipped while all of
// these are the same objects or values as right after it last ran: the world
// graph (and its node list and length), the state object and its
// worldDiscovery, the discovery object it produced (and its zones object), the
// storage key, the current region, the neighbour list (and its length), and the
// stored text itself (read from localStorage each time and compared).
const DC_FIND = lines(
  '        configureFieldGuide();',
  '        if (ak_worldGraphState.data)',
  '        {',
  '          ak_worldGraphState.discovery = mergeWorldDiscoveryStates(',
  '            (ak_wsState.authoritativeState && ak_wsState.authoritativeState.worldDiscovery) || null,',
  '            loadWorldDiscoveryState()',
  '          );',
  '          updateWorldDiscoveryFromCurrentZone();',
  '          persistWorldDiscoveryState();',
  '        }',
);
const DC_REPLACE = lines(
  '        configureFieldGuide();',
  '        if (ak_worldGraphState.data)',
  '        {',
  '          var alDcLook = null;',
  `          if (!${OFF('discoveryCache')}) try {`,
  '            var alDcGraph = ak_worldGraphState.data, alDcStore = worldDiscoveryStorageKey(alDcGraph.world_id), alDcState = ak_wsState.authoritativeState || null;',
  '            alDcLook = { graph: alDcGraph, nodes: alDcGraph.nodes, nodeCount: Array.isArray(alDcGraph.nodes) ? alDcGraph.nodes.length : -1,',
  '              state: alDcState, auth: (alDcState && alDcState.worldDiscovery) || null, key: alDcStore, zone: String(ak_wsState.currentZoneId || \'\'),',
  '              neighbors: ak_wsState.zoneNeighbors, neighborCount: Array.isArray(ak_wsState.zoneNeighbors) ? ak_wsState.zoneNeighbors.length : -1,',
  '              raw: window.localStorage ? window.localStorage.getItem(alDcStore) : null };',
  '          } catch (alDcErr) { alDcLook = null; }',
  '          var alDcLast = window.__asciilandsDiscoveryMemo, alDcOut = ak_worldGraphState.discovery;',
  '          if (!(alDcLook && alDcLast && alDcOut && alDcLast.out === alDcOut && alDcLast.zones === alDcOut.zones &&',
  '            alDcLast.graph === alDcLook.graph && alDcLast.nodes === alDcLook.nodes && alDcLast.nodeCount === alDcLook.nodeCount &&',
  '            alDcLast.state === alDcLook.state && alDcLast.auth === alDcLook.auth && alDcLast.key === alDcLook.key && alDcLast.zone === alDcLook.zone &&',
  '            alDcLast.neighbors === alDcLook.neighbors && alDcLast.neighborCount === alDcLook.neighborCount && alDcLast.raw === alDcLook.raw))',
  '          {',
  '          window.__asciilandsDiscoveryMemo = null;',
  '          ak_worldGraphState.discovery = mergeWorldDiscoveryStates(',
  '            (ak_wsState.authoritativeState && ak_wsState.authoritativeState.worldDiscovery) || null,',
  '            loadWorldDiscoveryState()',
  '          );',
  '          updateWorldDiscoveryFromCurrentZone();',
  '          persistWorldDiscoveryState();',
  '          // What this block read and made, as it is now that it has run.',
  '          if (alDcLook) try {',
  '            var alDcNow = ak_wsState.authoritativeState || null, alDcMade = ak_worldGraphState.discovery;',
  '            alDcLook.state = alDcNow; alDcLook.auth = (alDcNow && alDcNow.worldDiscovery) || null;',
  '            alDcLook.out = alDcMade; alDcLook.zones = alDcMade && alDcMade.zones;',
  '            alDcLook.raw = window.localStorage ? window.localStorage.getItem(alDcLook.key) : null;',
  '            window.__asciilandsDiscoveryMemo = alDcMade ? alDcLook : null;',
  '          } catch (alDcErr2) { window.__asciilandsDiscoveryMemo = null; }',
  '          }',
  '        }',
);

module.exports = [
  { id: 'discovery-cache', file: 'game_web_app.js', edits: [{ find: DC_FIND, replace: DC_REPLACE }] },
];
