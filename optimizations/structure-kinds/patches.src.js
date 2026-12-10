'use strict';
/* structure-kinds: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/interiors.js "kind-by-type": the room code asks for a
   structure's kind (its type without "wood_" or "stone_") for every structure,
   many times per update, and kept the answer per structure in a WeakMap. The
   kind depends only on the type text, so the patch keeps it per type instead:
   a handful of entries, and a much cheaper lookup. A type that is not text
   goes the game's own way. */
const { OFF, lines } = require('../patch-helpers.js');

module.exports = [
  {
    id: 'kind-by-type',
    file: 'browserlands/interiors.js',
    edits: [{
      find: lines(
        '  const kind=row=>{',
        '    const type=row.structure_type,hit=kinds.get(row);',
        '    if(hit&&hit.type===type)return hit.kind;',
        "    const value=String(type||'').replace(/^(wood|stone)_/,'');",
        '    kinds.set(row,{type,kind:value});return value;',
        '  };'),
      replace: lines(
        '  const __alKinds=new Map();',
        '  const kind=row=>{',
        '    const type=row.structure_type;',
        `    if(typeof type!=='string'||${OFF('structureKinds')}){const hit=kinds.get(row);if(hit&&hit.type===type)return hit.kind;const value=String(type||'').replace(/^(wood|stone)_/,'');kinds.set(row,{type,kind:value});return value;}`,
        '    let v=__alKinds.get(type);',
        "    if(v===undefined){v=type.replace(/^(wood|stone)_/,'');__alKinds.set(type,v);}",
        '    return v;',
        '  };'),
    }],
  },
];
