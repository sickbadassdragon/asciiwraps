'use strict';
/* pose-calls (PATCHES.md on main): the source of patches.json
   (node scripts/build-builtin-mods.js writes it; never edit patches.json by
   hand). offKey "poseCalls" for both.

   "pose-receive" (game_web_app.js handleRemotePose and applyPeerBoat): each
   other player's pose (20 a second each) made 4 Module.ccall calls, each
   with a new list of argument types and a new list of arguments. With only
   numbers in and no value back, the engine's ccall (index.js) does nothing
   but look up Module["_" + name] and call it with the arguments as they are
   (its own cwrap hands back that same function for such calls), so the patch
   calls Module._AK_CoopReceivePose and the three AK_SetPeer* directly, with
   the same arguments worked out the same way. Where a function is missing,
   the game's ccall runs (and fails) as before.
   "pose-send-key" (game_web_app.js sendPose): every frame the game turned the
   pose into JSON text only to compare it with the text of the pose last
   sent. The fields of the pose last sent (names in order, and values, when
   all are plain numbers, strings, booleans, null or undefined) are now kept
   with it; when the new pose has the same names in the same order and the
   same values, its JSON text is exactly the text kept from that send, so it
   is used as it is instead of being made again. Any difference, or any other
   kind of value, makes the text as the game does. While the player is down
   the game sends its last pose again with the text kept from before, and a
   correction from the server may have moved that pose since, so a send with
   the same text keeps the fields that text was made from instead of reading
   the pose again. Whether, when and what is
   sent is decided by the game's own code from that same text: no send is
   skipped, added or changed. */
const { OFF, lines } = require('../patch-helpers.js');
const off = OFF('poseCalls');

// ------------------------------------------------------------ receiving
const RECV_FIND = lines(
  "        Module.ccall('AK_CoopReceivePose', 'void',",
  "          ['number','number','number','number','number','number','number','number','number','number','number'],",
  '          [id,',
  '           pose.sprite | 0,',
  '           pose.action | 0,',
  '           pose.mount | 0,',
  '           pose.anim | 0,',
  '           pose.frame | 0,',
  '           pose.posX || 0,',
  '           pose.posY || 0,',
  '           pose.posZ || 0,',
  '           pose.dir || 0,',
  '           pose.clr | 0]);',
);
const RECV_REPLACE = lines(
  `        if (!${off} && typeof Module._AK_CoopReceivePose === 'function')`,
  '          Module._AK_CoopReceivePose(id, pose.sprite | 0, pose.action | 0, pose.mount | 0, pose.anim | 0, pose.frame | 0,',
  '            pose.posX || 0, pose.posY || 0, pose.posZ || 0, pose.dir || 0, pose.clr | 0);',
  '        else',
  RECV_FIND,
);

const BOAT_FIND = lines(
  "        Module.ccall('AK_SetPeerVessel', 'void', ['number','number'], [id, pose.vessel | 0]);",
  "        Module.ccall('AK_SetPeerSail', 'void', ['number','number'], [id, pose.sail | 0]);",
  '        var deckOn = Number.isInteger(pose.deckP) && Number.isFinite(pose.deckA) && Number.isFinite(pose.deckC) && Number.isFinite(pose.deckH);',
  "        Module.ccall('AK_SetPeerDeck', 'void', ['number','number','number','number','number'],",
  '          [id, !deckOn ? -1 : pose.deckP === ak_wsState.playerId ? -2 : pose.deckP, deckOn ? pose.deckA : 0, deckOn ? pose.deckC : 0, deckOn ? pose.deckH : 0]);',
);
const BOAT_REPLACE = lines(
  `        var asciiwrapsDirect = !${off} && typeof Module._AK_SetPeerVessel === 'function' && typeof Module._AK_SetPeerSail === 'function' && typeof Module._AK_SetPeerDeck === 'function';`,
  '        if (asciiwrapsDirect) Module._AK_SetPeerVessel(id, pose.vessel | 0);',
  "        else Module.ccall('AK_SetPeerVessel', 'void', ['number','number'], [id, pose.vessel | 0]);",
  '        if (asciiwrapsDirect) Module._AK_SetPeerSail(id, pose.sail | 0);',
  "        else Module.ccall('AK_SetPeerSail', 'void', ['number','number'], [id, pose.sail | 0]);",
  '        var deckOn = Number.isInteger(pose.deckP) && Number.isFinite(pose.deckA) && Number.isFinite(pose.deckC) && Number.isFinite(pose.deckH);',
  '        if (asciiwrapsDirect) Module._AK_SetPeerDeck(id, !deckOn ? -1 : pose.deckP === ak_wsState.playerId ? -2 : pose.deckP, deckOn ? pose.deckA : 0, deckOn ? pose.deckC : 0, deckOn ? pose.deckH : 0);',
  "        else Module.ccall('AK_SetPeerDeck', 'void', ['number','number','number','number','number'],",
  '          [id, !deckOn ? -1 : pose.deckP === ak_wsState.playerId ? -2 : pose.deckP, deckOn ? pose.deckA : 0, deckOn ? pose.deckC : 0, deckOn ? pose.deckH : 0]);',
);

// ------------------------------------------------------------ sending
// Exported for the tests: the two helpers, as they go into the page.
const SEND_HELPERS = lines(
  '      // asciiwraps pose-calls: the fields of the pose last sent, to know an unchanged pose without making its JSON text again.',
  '      function asciiwrapsPlain(v)',
  '      {',
  "        var t = typeof v;",
  "        return v === null || t === 'number' || t === 'string' || t === 'boolean' || t === 'undefined';",
  '      }',
  '      function asciiwrapsRememberPose(sent, pose, previous)',
  '      {',
  '        // The same text as the last send: it was made from the fields kept then (a downed pose can have moved since).',
  '        if (sent && previous && previous.key === sent.key)',
  '        {',
  '          sent.asciiwrapsKeys = previous.asciiwrapsKeys;',
  '          sent.asciiwrapsValues = previous.asciiwrapsValues;',
  '          return;',
  '        }',
  "        if (!sent || !pose || typeof pose !== 'object') return;",
  '        var keys = Object.keys(pose), values = [];',
  '        for (var i = 0; i < keys.length; i++)',
  '        {',
  '          var v = pose[keys[i]];',
  '          if (!asciiwrapsPlain(v)) return;',
  '          values.push(v);',
  '        }',
  '        sent.asciiwrapsKeys = keys;',
  '        sent.asciiwrapsValues = values;',
  '      }',
  '      function asciiwrapsSamePose(sent, pose)',
  '      {',
  '        var keys = sent && sent.asciiwrapsKeys;',
  "        if (!keys || !pose || typeof pose !== 'object' || typeof sent.key !== 'string') return false;",
  '        var now = Object.keys(pose);',
  '        if (now.length !== keys.length) return false;',
  '        for (var i = 0; i < now.length; i++)',
  '        {',
  '          var v = pose[now[i]];',
  '          if (now[i] !== keys[i] || v !== sent.asciiwrapsValues[i] || !asciiwrapsPlain(v)) return false;',
  '        }',
  '        return true;',
  '      }',
);
const SEND_DEF_FIND = lines(
  '      function sendPose(pose)',
  '      {',
);
const SEND_DEF_REPLACE = lines(SEND_HELPERS, SEND_DEF_FIND);

const SEND_KEY_FIND = '        var now = performance.now(), key = JSON.stringify(pose), previous = poseTransmission;';
const SEND_KEY_REPLACE = `        var now = performance.now(), previous = poseTransmission, key = (!${off} && asciiwrapsSamePose(previous, pose)) ? previous.key : JSON.stringify(pose);`;

const SEND_SENT_FIND = '            key: key, sent: now, action: pose.action, pose: pose };';
const SEND_SENT_REPLACE = lines(SEND_SENT_FIND, '          asciiwrapsRememberPose(poseTransmission, pose, previous);');

module.exports = [
  {
    id: 'pose-receive',
    file: 'game_web_app.js',
    edits: [
      { find: RECV_FIND, replace: RECV_REPLACE },
      { find: BOAT_FIND, replace: BOAT_REPLACE },
    ],
  },
  {
    id: 'pose-send-key',
    file: 'game_web_app.js',
    edits: [
      { find: SEND_DEF_FIND, replace: SEND_DEF_REPLACE },
      { find: SEND_KEY_FIND, replace: SEND_KEY_REPLACE },
      { find: SEND_SENT_FIND, replace: SEND_SENT_REPLACE },
    ],
  },
];
// For scripts/builtin-mods-tests.js (not part of patches.json).
Object.defineProperty(module.exports, 'SEND_HELPERS', { value: SEND_HELPERS, enumerable: false });
