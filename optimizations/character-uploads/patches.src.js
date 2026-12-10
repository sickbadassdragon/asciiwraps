'use strict';
/* character-uploads (CHANGES.md, Experimental optimizations fix 4): the source of
   patches.json (node scripts/build-optimizations.js writes it; never edit
   patches.json by hand). Experimental, off by default.

   browserlands/character-renderer.js draw(): every frame, for every visible
   character, the game sends its art texture, rebuilds an RGBA mask from the
   engine's single-channel mask in a JavaScript loop, and sends that too. Each
   draw slot now keeps a copy of the bytes it last sent (art: w*h*4, mask:
   mw*mh). When the engine's bytes are the same as that copy (compared in
   full, byte for byte, not sampled), the slot's texture already holds them
   and the upload is skipped (for the mask, the RGBA rebuild too). A size
   change, a new slot or the mod turned off always sends, as the game does.
   The planned R8 (single-channel) mask is left out: the game chose RGBA on
   purpose ("single channel formats are emulated on some backends"), and the
   context may be WebGL 1, so that change cannot be shown to be exact.
   offKey "characterUploads": set, every upload is made, as the game does. */
const { OFF, lines } = require('../patch-helpers.js');

// true when the slot's texture must be sent: heap[off .. off+n) differs from
// the copy kept in s[key] (the copy is then made equal), or there is no copy.
const FRESH = (off) => lines(
  '(heap,off,n,s,key)=>{',
  `    if(${off}){s[key]=null;return true;}`,
  '    let c=s[key];',
  '    if(c&&c.length===n){let i=0;while(i<n&&heap[off+i]===c[i])i++;if(i===n)return false;c.set(heap.subarray(off+i,off+n),i);return true;}',
  '    c=s[key]=new Uint8Array(n);c.set(heap.subarray(off,off+n));return true;}',
);

const CU_STATE_FIND = '  let maskBytes=new Uint8Array(0);';
const CU_STATE_REPLACE = lines(
  CU_STATE_FIND,
  '  // asciiwraps character-uploads: a slot\'s texture is sent only when its bytes changed.',
  `  const asciiwrapsFresh=${FRESH(OFF('characterUploads'))};`,
);

const CU_ART_FIND = '      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,s.art);if(s.artWidth!==w||s.artHeight!==h){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);s.artWidth=w;s.artHeight=h;}gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,heap.subarray(i32[p+5],i32[p+5]+w*h*4));';
const CU_ART_REPLACE = "      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,s.art);if(s.artWidth!==w||s.artHeight!==h){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);s.artWidth=w;s.artHeight=h;s.asciiwrapsArt=null;}if(asciiwrapsFresh(heap,i32[p+5],w*h*4,s,'asciiwrapsArt'))gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,heap.subarray(i32[p+5],i32[p+5]+w*h*4));";

const MASK_SRC = '      const src=heap.subarray(i32[p+10],i32[p+10]+mw*mh);if(maskBytes.length<mw*mh*4)maskBytes=new Uint8Array(mw*mh*4);';
const MASK_LOOP = '      for(let k=0;k<mw*mh;k++){const v=src[k];maskBytes[k*4]=v;maskBytes[k*4+1]=v;maskBytes[k*4+2]=v;maskBytes[k*4+3]=v;}';
const MASK_UP = '      gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,s.mask);if(s.maskWidth!==mw||s.maskHeight!==mh){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,mw,mh,0,gl.RGBA,gl.UNSIGNED_BYTE,null);s.maskWidth=mw;s.maskHeight=mh;}gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,mw,mh,gl.RGBA,gl.UNSIGNED_BYTE,maskBytes.subarray(0,mw*mh*4));';
const CU_MASK_FIND = lines(MASK_SRC, MASK_LOOP, MASK_UP);
const CU_MASK_REPLACE = lines(
  "      if(s.maskWidth!==mw||s.maskHeight!==mh)s.asciiwrapsMask=null;const asciiwrapsMaskUp=asciiwrapsFresh(heap,i32[p+10],mw*mh,s,'asciiwrapsMask');",
  '      if(asciiwrapsMaskUp){',
  MASK_SRC,
  MASK_LOOP,
  '      }',
  MASK_UP.replace('}gl.texSubImage2D(', '}if(asciiwrapsMaskUp)gl.texSubImage2D('),
);

module.exports = [
  {
    id: 'character-uploads',
    file: 'browserlands/character-renderer.js',
    edits: [
      { find: CU_STATE_FIND, replace: CU_STATE_REPLACE },
      { find: CU_ART_FIND, replace: CU_ART_REPLACE },
      { find: CU_MASK_FIND, replace: CU_MASK_REPLACE },
    ],
  },
];
// For scripts/optimizations-tests.js (not part of patches.json): the helper
// with its off check given as an expression.
Object.defineProperty(module.exports, 'FRESH', { value: FRESH, enumerable: false });
