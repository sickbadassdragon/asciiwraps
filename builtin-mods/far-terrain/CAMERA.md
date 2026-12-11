# Camera (far-terrain 1.9.0)

A second telescope for photos. The telescope (F8) is for looking around and stays as it was: the
oval view. The camera is its own key and shows the whole window as the view, with four small
corner marks and a one-line hint at the bottom. Another key takes a photo at 1 to 4 times the
glyph density and pixel size of the screen.

## Keys

| Key (default) | What | Controls row |
|---|---|---|
| F7 (hold) | Camera up while held, like F8 for the telescope | Camera (hold; far-terrain) |
| Space | Take a photo (only with the camera up) | Camera: take photo |
| `[` / `]` | Photo scale down / up (1x to 4x; default 2x; kept between runs) | Camera: smaller photo / larger photo |

All four are rows on the game's own Controls page (Settings > Controls) and rebind there like the
game's own keys (saved by the game in `browserlands.actionBindings.v1`). F7 is a world row, so the
Controls page warns of a clash. Space, `[` and `]` are context rows: they only act with the camera
up, so they may share a key with world controls, but a key that a world control also uses is taken
by that control first; the hint then says so (Minus and Equal, for example, are the game's spell
level keys). Esc or Tab put the camera down, as with the telescope; F8 does nothing in the camera.

The hint reads, for example, `Space: photo 2x   [ ]: scale`. If the GPU cannot hold the chosen
scale it shows the largest it can: `photo 3x (4x is over this GPU's limit)`.

## How it works

- **Camera mode** is the telescope's own mode (camera-lab mode 1, the patch `far-terrain-camera`)
  with a rectangle in place of the oval: the same mask element draws only the corner marks, and
  everything that works for the telescope (far land, buildings, torches, night sky, the
  slow-readback trial and misdraw exemptions, parity) works the same. Telescope with the patch off,
  or with far-terrain off: exactly as before.
- **A photo:** if far-terrain is still loading land for the view, it waits (8 s at most). Then
  for one capture it raises the canvas's pixel size and the glyph density together by the scale
  (the game's own render resolution ratio and graphics detail; the cell size stays what it is on
  screen in device pixels, so there are scale x scale as many cells), always from Full resolution
  (Half is raised to Full, never lowered). It waits until the canvas has the new size, at least 3
  frames have been drawn, the far land was drawn in a mesh pass of the new size and the torches
  were read at it (12 frames or 6 s at most), reads the whole composited picture in the same task
  as the last draw (the world viewport only), and puts everything back as it was. A worker turns
  the pixels into a PNG; the app saves it.
- Only the canvas is read: the HUD, nameplates, chat, the region label, the camera's corner marks
  and hint and every other page element are HTML over it and never in a photo.
- **Stars, torches, shooting stars:** at scale G the compositor draws them in G x G super cells
  (same positions, count and apparent size as on screen) with the glyph shape smoothly upscaled
  from the font, so a photo has the night sky of the screen, sharper, not more and tinier stars.
  Lava lights and everything else the game draws simply get the extra density.
- **Limits:** the photo's sides are capped by the GPU's largest texture, renderbuffer and viewport,
  and the whole by 64 million pixels; the scale is lowered to fit (the hint says so).
- While a photo is taken `window.__asciiwrapsCameraBusy` is true: far-terrain-trial and
  far-terrain-parity then start no slow-readback trial and count no misdraw.
- Putting the camera down during a photo does not spoil it: the photo is finished and saved (the
  view goes back to normal at once or when the capture ends, 20 s at most). A watchdog restores everything after 30 s whatever happens. A failure restores and shows
  an error toast; success shows `Photo saved: W x H (n MB), Pictures\Asciilands\<name>`.

## Where photos go

`Pictures\Asciilands\Asciilands_<yyyy-mm-dd>_<hh-mm-ss>.png` (local time, `_2`... if taken; never
overwritten), through the app channel `asciiwraps:save-photo` (`src/photo-save.js`; see
`docs/script-mod-format.md`, Photos): PNG bytes only, from the game page only, while far-terrain's
game code runs. Run from source, `ASCIIWRAPS_PHOTO_DIR` names another folder (tests).

## Measured (11 Dec 2026, guest, 1769 x 1057 canvas at device pixel ratio 1.75, GPU limit 16384)

| Scale | Photo | PNG | Time at raised size | Longest frame | Encode (worker) |
|---|---|---|---|---|---|
| 1x | 1760 x 1050 | 0.4 MB | 24 ms | 17 ms | 37 to 66 ms |
| 2x | 3530 x 2110 | 1.4 MB | 248 to 283 ms | 100 to 117 ms | 97 to 244 ms |
| 3x | 5300 x 3170 | 3.2 MB | 445 ms | 217 ms | 227 ms |
| 4x | 7070 x 4220 | 5.2 MB | 791 to 968 ms | 367 to 409 ms | 476 to 611 ms |

"Time at raised size" is from raising to restoring (the game keeps drawing, slower); the
read is 10 to 150 ms of it, the restore 8 to 18 ms. Saving took 8 to 38 ms. The first 4x photo
of a session grows the game's wasm heap once (407 to 488 MB here); it does not shrink again.
The game's once-a-minute render report could include a photo's slow frames.
