# Far terrain in the world style Etched

Etched ("quiet" in the game's code: `browserlands/quiet-world.js`, `scene-effects.js`) shows no glyph cells of the land.
It draws the engine's triangles into a picture of the window's size, with its own depth, and the compositor grades that
picture. The Terminal's way (far land drawn into the mesh pass, `page.js draw()`) shows nothing there but flat blocks in
the light map, so `draw()` returns at once in Etched, and the far land goes into the style's own picture.

## Where it hooks in

| Patch | File | What |
| --- | --- | --- |
| `far-terrain-etched` | `quiet-world.js` | after `land(upperOnly(camera))`: `etched.draw(...)`; `etched.key()` in the test that keeps the last picture; `etched.clear()` for the clear colour at night |
| `far-terrain-sky` | `scene-effects.js` | the lines with `awEt`, `awQ`, `awH`, `awK`, `awS`: distance, air and torches. Without `quiet` they do nothing |

`quiet-world.js` is loaded from `<template id="quiet-scripts">` when the style is first chosen, by an ordinary script tag.

## The picture (page.js, the part headed Etched)

- **Context.** The buffers live in the game's main WebGL 2 context (`noteGl(gl, 'etched')`), in the Terminal in the mesh
  pass's. A change of style frees one set and loads the other. WebGL 1: no far land.
- **Camera.** The style's own matrix (`AK_QuietFrame`), so near and far meet in one depth buffer. `etchedView` takes the
  eye and the bearings in view from it, `etchedSky` the night sky's camera.
- **Land and sea.** The style's fragment shader with the lines of `LAND_EDITS` changed. If one is not there exactly once,
  no far land is drawn and `stats.etched.error` names it.
- **Colours.** Etched's ground carries (3 paper + ink) / 4 of a material at shade 13, the tiles its paper at shade 15.
  The worker turns one into the other (`pigmentOf`, a table read from region maps; an unknown colour gets the mean change).
- **Trees, buildings.** The Terminal's vertex shaders with this projection, lit as the style lights its models.
- **Lights.** Points with the glyphs of the style's letter sheet, alpha 253.
- **Alpha.** 251 down to 192: the style's haze, as the game's land. 192 down to 25: the air toward the sky (`FADE_AIR`,
  `FADE_TO`). 0: nothing drawn. One falling scale, so smoothed edges come out in between.

Not done: the far land is not in the water's reflections.

## Checking

`__asciiwrapsFarTerrain.stats.etched`: `draws`, `skipped` (why not), `glError`, `error`, `trees`, `buildings`, `torches`,
`cpuMs`. WebGL's error is read for the first five pictures, for all with `__asciiwrapsFarTerrain.etched.check = true`.
