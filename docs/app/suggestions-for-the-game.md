# Suggestions for the game

Performance ideas for Asciilands' developer. They come from reading the public client (9 to 22 Dec
2026), its decompiled engine and the open-source Asciicker engine it is based on. "Offline" figures
are timings of the game's own JavaScript or of the same algorithm in Node; the latter are upper bounds
for the WebAssembly build.

What the app already changes is in [game changes](game-changes.md); the numbers are in
[measurements](measurements.md). The app's patches are free to copy.

## What would help most

Roughly in order of time saved for the effort. The app works around the first three.

1. **`ground-wear.js` `sync()`** copies and compares the region's whole worn-ground map every frame
   while a trail fades: about 3 ms a frame while walking. Skipping it when `appliedKey` and `version`
   are unchanged gives the same result.
2. **Crossing into a region** pushes every structure into the engine at `travel_result`, then the map
   load clears them and the map-ready reapply pushes them again: about 250 ms of the freeze in a large
   town.
3. **The Dollhouse mask** looks every room piece up in the hidden list with `includes`, works out open
   edges every frame and redraws when nothing moved. It reached about 54 ms a frame under a large roof.
4. **`_AK_GroundWearApply`** costs about 12 ms a call whatever its size, and a whole region on arrival
   takes about 184 ms in one call. A cheaper apply would shorten every crossing.
5. **HUD bridge setters** (`Module.hudOverlay`) rewrite the DOM every frame; 90-94 % of the calls
   change nothing. A check in each setter, or in the engine before calling, fixes it.

## Engine

### Water noise at sea

Water shimmer is Perlin noise computed on the CPU for every water cell every frame, with 1, 2 or 4
octaves by the Water setting, also with the GPU glyph pass. Offline: 57 / 110 / 255 ns a call, so a
screen full of water could be about 6 ms a frame at 2 octaves and 15-21 ms at 4 (WebAssembly perhaps
2-3 times faster). Options, cheapest first: noise per 2×2 cells or at a lower rate; a tiling noise
texture; shimmer in the glyph shader. Medium size.

### Lakes and reflections

- With a lake in view the engine renders the world a second time, full screen once a lake cell shows a
  reflection (which buildings beside it cause), without the main render's still-camera caches. It
  takes about 9-10 ms of terrain walk, 8 ms of mesh passes and 7.7 ms of cell fitting a frame.
- Near water the GPU mesh pass runs twice: a second upload, a second readback and a second copy. Drawing
  the reflected meshes in the same pass (a second viewport, one readback), or mirroring the main pass's
  samples at lower detail, would remove one of them.

### Mesh readback

The mesh pass uses a blocking `gl.readPixels` every frame. The game now offers **Async readback**
(Settings > Video, off by default, one frame late). Running the mesh pass in the main WebGL context
would let both passes share one texture, which also drops the second upload of the sample buffer, and
let the engine take the result without the lag.

### Other

- **Character draws:** `character-renderer.js` now compares art and mask before uploading. A version
  number per draw record from the engine would save the comparison.
- **Sun shadows:** `AK_UpdateSunShadows` gets 0.8 to 2 ms a frame by preset. If shadows converge,
  spend it only while the sun or camera moves. Measure first.
- **SIMD:** the build has no WebAssembly SIMD. With `-msimd128` and hand-written loops for the sample
  clear, water and light map, High and Ultra would gain most. The flag alone does little.
- **Hidden-piece list:** `AK_InteriorHide` stops at 8,192 ids, so very large towns may not hide every
  piece in Dollhouse.

## Scripts

- **The map-ready reapply** runs in one task (285 ms in a large town). It could skip pieces whose row
  has not changed since the last push, or the native load could keep them. Splitting it from outside
  is not safe: the game uses the engine calls' return values at once.
- **Small actions** (`build_delete`, harvest resync, a denied build) reapply every structure.
  Removing or adding the one piece would do.
- **State messages:** `publishBrowserlandsState` tells about 26 subscribers about every change. Most
  callers could pass only what changed.
- **Close menus** runs every closer, each syncing the backdrop and refreshing its panel. Check the open
  flags first and sync once.
- **The Dollhouse zoom** resizes the render target on each enter and leave. Keep the allocation and
  change only the view, or debounce.
- **Environment settings** are sent to the engine again every 100 ms (`scene-effects.js`), which also
  overwrites any outside change. Send only what changed.
- **Character sprite sheets** are authored on the main thread with a JavaScript CRC32. A worker, a
  cache or a native CRC would keep frames free.
- **Many small timers** (50-150 ms intervals and per-module rAF loops) each do a little DOM work. One
  scheduler with change checks would cut wake-ups.

## For players

- **Presets:** High and Ultra raise Glyph density to 1.5 and 2 without saying so, which draws 2.25 to
  4 times as many cells on the CPU. A readout of the real grid under the setting would help.
- **The forge** drops a fourth queued press silently, and a refused action clears the whole queue with
  no message. A short note would explain the missing blows.
- **Synthetic input:** a script mod shares the page with the game. If the game wants a firm line
  against synthetic clicks and keys, its input handlers can check `event.isTrusted`.

## Checked, not needed

The live build already handles these:

- Rasterizer edge functions already step by addition per pixel.
- 746 of 995 integer divides in the cell resolve are by constants.
- The 8-corner culling in double is branch-free and cheap.
- The float/double conversions, sprite `qsort` and initial memory size have no measurable cost.
- Reflections are already skipped when no water is on screen.
