'use strict';
/* world-effects: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/world-effects.js:
   "effects-emitters" every glyph of a fire asked the engine for its own depth
                      test. A fire's flame, smoke and sparks now share one test
                      above the flame (as torches already do), and its low glow
                      shares the fire's own ground test. Projections unchanged.
   "rune-glow"        the glow around carved runes used a canvas shadow blur; it
                      is drawn as wide faint strokes instead.
   offKey "effects": set, the game's own code runs.

   Moved word for word from src/game-patches.js (FX_*, RG_*). */
const { OFF, lines } = require('../patch-helpers.js');

// ---- browserlands/world-effects.js "effects-emitters": one depth test per fire
// instead of one per glyph, as torches already do. Each glyph of a fire called
// point(), which asked the engine for a depth test (_AK_EffectVisible) and then
// projected it. The fire's flame, smoke and sparks now share one test just above
// the flame, and its low glow shares the game's own ground test (which also sets
// its depth for characters in front). Every glyph is still projected exactly as
// before. The engine's projection returns the centre of a character cell, so a
// frame fitted to a few projections could not place glyphs within half a pixel
// of the game's own; projections are not touched. (Re-setting ctx.font was looked
// at too: each emitter sets two different sizes in turn, so it is never set to
// the text it already holds.)
const FX_POINT_FIND = lines(
  ' function point(x,y,z,seen){',
  '  if(!seen&&!Module._AK_EffectVisible?.(x,y,z))return null;',
);
const FX_POINT_REPLACE = lines(
  ' const __fx={on:false,vis:false,lowVis:false,lowZ:0,stats:{fires:0}};',
  ' globalThis.__asciilandsFx=__fx;',
  ' function __fxBegin(vis,lowVis,lowZ){',
  `  __fx.on=!${OFF('effects')};if(!__fx.on)return;`,
  '  __fx.vis=vis;__fx.lowVis=lowVis;__fx.lowZ=lowZ;__fx.stats.fires++;',
  ' }',
  ' function point(x,y,z,seen){',
  '  if(__fx.on&&!seen){if(!(z<=__fx.lowZ?__fx.lowVis:__fx.vis))return null;seen=true;}',
  '  if(!seen&&!Module._AK_EffectVisible?.(x,y,z))return null;',
);
const FX_FIRE_FIND = lines(
  '   const ground=point(fire.x,fire.y,fire.z),depth=ground?ground[1]:-1e9;',
  "   const base=fire.z+(meteor?64:lava?8:fire.structure_type==='stove'?58:big?128:24),intensity=meteor?.38:lava?.9:busy?1:.65;",
);
const FX_FIRE_REPLACE = lines(
  '   __fx.on=false;',
  FX_FIRE_FIND,
  '   __fxBegin(!!Module._AK_EffectVisible?.(fire.x,fire.y,base+8),!!ground,fire.z+8);',
);
const FX_CALLS_FIND = lines(
  '  }ctx.globalAlpha=1;',
  '  torchFlames(x,y,now,reducedMotion,hidden);',
);
const FX_CALLS_REPLACE = lines(
  '  }__fx.on=false;ctx.globalAlpha=1;',
  '  torchFlames(x,y,now,reducedMotion,hidden);',
);
const FX_DRAW_FIND = "draw(c,f){ctx=c;canvas=f;frame(f.now,f.reducedMotion);}";
const FX_DRAW_REPLACE = 'draw(c,f){ctx=c;canvas=f;__fx.on=false;try{frame(f.now,f.reducedMotion);}finally{__fx.on=false;}}';

// ---- browserlands/world-effects.js "rune-glow": the soft glow around a carved
// rune was a stroke with a canvas shadow blur of 7 line widths, and the mark
// itself had a blur of 2. A canvas blur is a separate filter pass for every
// stroke drawn. The glow is drawn instead as three wide, faint strokes under
// the original glow stroke, with no blur; colours, the breathing and the
// underwater fade are unchanged.
// The three wide strokes, widest first: width in line widths and share of the glow's
// alpha. Fitted to the blurred original in an offline render (mean difference 0.5 of
// 255 per channel, against 1.4 with no glow at all).
const RG_GLOW = [[12, 0.06], [8, 0.06], [5, 0.12]];
const RG_FIND = lines(
  "      ctx.globalAlpha=memo.alpha*breathe*.8*depth;stroke(paths,'rgba('+tint+',.6)',w*2.6,w*7);   // the soft glow",
  "      ctx.globalAlpha=memo.alpha*breathe*depth;stroke(paths,'rgba('+tint+',.85)',w,w*2);       // the mark",
);
const RG_REPLACE = lines(
  `      if(${OFF('effects')}){`,
  RG_FIND,
  '      }else{const glow=memo.alpha*breathe*.8*depth;',
  ...RG_GLOW.map(([width, share]) => "      ctx.globalAlpha=glow*" + share + ";stroke(paths,'rgba('+tint+',.9)',w*" + width + ",0);"),
  "      ctx.globalAlpha=glow;stroke(paths,'rgba('+tint+',.6)',w*2.6,0);",
  "      ctx.globalAlpha=memo.alpha*breathe*depth;stroke(paths,'rgba('+tint+',.85)',w,0);}",
);

const FILE = 'browserlands/world-effects.js';
module.exports = [
  {
    id: 'effects-emitters',
    file: FILE,
    edits: [
      { find: FX_POINT_FIND, replace: FX_POINT_REPLACE },
      { find: FX_FIRE_FIND, replace: FX_FIRE_REPLACE },
      { find: FX_CALLS_FIND, replace: FX_CALLS_REPLACE },
      { find: FX_DRAW_FIND, replace: FX_DRAW_REPLACE },
    ],
  },
  { id: 'rune-glow', file: FILE, edits: [{ find: RG_FIND, replace: RG_REPLACE }] },
];
