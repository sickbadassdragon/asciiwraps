# The night sky (far-terrain 1.8.0, 1.8.1)

## How the game draws its sky

The engine (wasm) draws the sky as rows of glyphs: a dithered gradient with its own clouds and a few
stars. It marks every cell in the light map's alpha: under 120 sky (the value is the height in the
sky gradient), 120 to 127 the sun or the moon, 128 to 191 the unloaded backdrop (the engine's own far
mountain silhouettes, which fade to the horizon colour), 192 to 254 surface haze, 255 land. The
compositor (`browserlands/scene-effects.js`, one fragment shader on the game canvas) colours the sky
cells from `skyTop` and `skyHorizon` (from `visual-environment.js`, by the hour) times the glyph's
shade, then grades everything (desaturation and a blue night gain).

The far land of this mod fades into `skyColour()` (page.js), the colour the engine hazes far land
toward.

## What the mod changes

Patch `far-terrain-sky` (patches.src.js) on scene-effects.js:

- The compositor's fragment shader gets the sky's GLSL by replacing four of its lines at runtime
  (each must be there once). The new shader is compiled once on its own first; if anything is missing
  or it fails to compile, the game's own shader is used and a `[debug]` console line says why.
- Each frame the compositor asks `window.__asciiwrapsFarTerrain.sky()` for the sky's uniforms. By
  day, with the mod off or indoors it returns null: the uniform `awA` is 0 and the sky branch is the
  game's own expression. No texture lookups run then.
- Sky cells: `mix(game sky, night sky, night level)`; the night level is 0 at day 0.35 and 1 at
  night (environment().day). The moon's halo cells fade into the dark horizon colour. Backdrop cells
  (not surface haze) fade nearly all the way into the night sky, a little darker, as a far range's
  silhouette. Surface haze, land, buildings and characters are untouched.
- page.js `skyColour()` at night returns the colour the grade turns into the night horizon colour
  (`ungraded()`), so the far land's fade meets the sky without a band.
- 1.8.1: with the far land drawn (telescope up; `awFar`, `stats.sky.far`) backdrop cells are the
  night sky itself (`awNight`, stars and all, the engine's dither of its silhouette left out). The
  backdrop is the engine's stand-in for unloaded land; with the far land drawn it stands only over
  ground the far land shows or over open sea, and as a dark silhouette it ringed the island like
  walls from a mountain (the user's report). The far sea also reaches the horizon now (page.js
  `SEA_E`). With the telescope down the backdrop is the 1.8.0 silhouette.
- 1.8.1: the far torches' glyphs (BUILDINGS.md, Torches, as warm stars): `awTor`, the mask on unit
  11, drawn over the finished cell before the game's plant bloom, also from dusk while the sky is
  still the game's (then `awA` is 0).

## The effects

All are evaluated once per text cell (at the cell's centre), with the game's own camera model
(`skyView`: the telescope pass's sample grid and centre, `state.focal`), so they sit in the game's
cell grid and turn with the camera. The engine's dither in the cell is kept as a texture (45 %).

- **Sky colour:** a dark blue-black top, a teal-green airglow peaking about 2.5 degrees up, a
  horizon colour that is 30 % the game's own horizon (so it meets the haze). Overcast greys it like
  the game's sky; clouds over 15 % fade out stars, Milky Way and aurora (gone at 70 %).
- **Stars:** a cube texture (6 x 160 x 160) with at most one star per cell: jitter, magnitude
  (number brighter than m grows as 10^(0.42 m), from -1 to 8), colour class (blue-white to red),
  more stars near the galactic plane. 109,372 stars. The shader looks at the 3 x 3 star cells around
  the cell's direction, projects each star back to the screen and keeps the brightest landing in this
  text cell, so a star is drawn in exactly one cell. Extinction near the horizon (airmass). Glyph by
  magnitude so it survives glyph fitting: `*` under 1.8, `+` under 3.6, bullet under 5.0, dot under
  7.0 (the game's own CP437 12x12 font, the one its snow uses; a round dot if it is not loaded yet).
  Brightness falls with magnitude; a gentle twinkle, stronger near the horizon.
- **Milky Way:** a 6 x 128 x 128 linear cube texture baked once while idle: the band in galactic
  coordinates (wider toward the centre, a bulge), clumpy star clouds (fBm), dark lanes and the Great
  Rift, a warmer core. The sky turns with the hour: latitude 45 (south edge of the world) to 60
  degrees (north edge), local sidereal time so that the galactic centre is due south at midnight. At
  these latitudes the core stays low in the south, which is where the telescope (8 to 18 degrees of
  pitch: only the lowest few degrees of sky) can see it.
- **Shooting stars:** time (wall clock) in 2.2 s slots; 90 % of slots hold one, wholly inside the
  slot, 0.3 to 1 s long, anywhere in azimuth, 2 to 18 degrees up, falling at up to 70 degrees from
  vertical, 5 to 18 degrees long. Most are out of view; in the telescope one shows about every 50 s
  (simulated: 73 an hour). Drawn as a streak of `-`, `/`, `|` or `\` by its slope on screen, brighter
  toward the head, with `*` or `+` at the head. The same at every frame (no state).
- **Aurora:** green curtains with a wavy lower edge 1 to 4 degrees up, drifting rays, a purple-red
  top, toward the north (fading out beyond about 45 to 75 degrees of azimuth from north). Decision:
  not every night. A stable activity per real UTC day (a game night is about 10 real minutes, so
  "tonight" would flicker), needing less activity the farther north the player is in the world: at
  the south edge few days (about 1 in 10), at the north edge about half. Stronger days are taller and
  redder. `stats.sky.aurora` says today's strength.

## Checking

`window.__asciiwrapsFarTerrain.stats.sky`: night level, ready (textures built), aurora, meteor (a
shooting star on screen now), buildMs. `skyTest({ off: true })` turns the sky off,
`skyTest({ aurora: 1, red: 1 })` forces an aurora, `skyTest(null)` back to normal.

Cost (Dec 11, guest, region 20,-11, client clock at midnight, RTX 3070, 1769 x 1057, timer queries
around the compositor's draw, sky on and off every 30 frames, about 600 frames each, medians):
south 0.397 against 0.386 ms (+0.011), north with an aurora 0.405 against 0.387 (+0.017), normal
view 0.389 against 0.378 (+0.011), by day 0.378 both. Build: stars about 30 ms, Milky Way about 70 ms
in idle callbacks, one face each; 2 cube textures, about 1 MB of GPU memory.

The walls (1.8.1), measured: the same views (spawn bearing 262, the snowfields peak bearing 285 by
the camera override) by night and day for 1.5.1, 1.6.0, 1.6.1, 1.7.0, 1.8.0: by day all alike, by
night 1.5.1 to 1.7.0 alike (the backdrop a pale band), 1.8.0 a dark band from the sea's end up to
the backdrop's flat tops. From the peak (pixel rows, mean RGB): 1.8.0 sea's end at row 276, the
band 234 to 270 at (7, 10, 14) under sky at (8, 13, 17); 1.8.1 sea to row 258, the sky above it
smooth (9, 15, 20 down to the sea).

Offline tests: `scripts/far-terrain-tests.js` (star field stable and its magnitude, colour and band
spread; the sky camera's ray and projection; the sky rotation; the shooting-star schedule; the
aurora; the far land's night colour).
