# Screenshot camera (screenshot-camera 1.2.0)

A second telescope for photos. The telescope (F8) is for looking around and stays as it was: the
oval view. The camera is its own key and shows the whole window as the view, with four small
corner marks and a one-line hint at the bottom. Another key takes a photo at 1 to 4 times the
glyph density and pixel size of the screen.

Until far-terrain 2.0.0 this was part of far-terrain (its 1.9.0 camera). It is its own mod now
(Interface, Experimental, on by default, off key `screenshotCamera`) and needs no other mod; with
far-terrain on, its photos look exactly as the 1.9.0 ones did (see [With far-terrain](#with-far-terrain)).

## Keys

| Key (default) | What | Controls row |
|---|---|---|
| F7 (hold) | Camera up while held, like F8 for the telescope (1.1.0 toggled; held again since 1.2.0) | Camera (hold; screenshot camera) |
| Space | Take a photo (only with the camera up) | Camera: take photo |
| `[` / `]` | Photo scale down / up (1x to 4x; default 2x; kept between runs) | Camera: smaller photo / larger photo |
| `-` / `=` (also Num - / Num +, Shift+=) | Zoom out / in (1.1.0; 0.25x to 4x, 1.25x a press; not in the free camera, 1.2.0) | Camera: zoom out / zoom in |

Holding F7 works from play, from the telescope and from the free camera:
- **From play:** the telescope's view with the corner marks.
- **From the telescope (F8 held):** the oval is redrawn as the corner marks; letting go of F8 then
  leaves the camera up.
- **From the free camera** (camera-lab mode 2, F9). In the live client of 13 Dec 2026 (build
  4b156bd0c5b3) it is open to everyone who turns on Options > Gameplay > "Free camera on F9" (off
  by default), on a 12 m leash that stops at walls, roofs and terrain, not indoors, and it ends when
  the player takes damage; accounts with debug tools get it without the leash: its key list and the HUD are hidden and it stays free (WASD,
  PgUp/PgDn and the mouse still fly it). Letting go goes back to it as it was.

Letting go of F7 puts the camera away (back to play, or to the free camera); a photo being taken
delays that until it is done (20 s at most), in the free camera too. Esc or Tab put it away as with
the telescope, and so do blur, a crossing, the menu and a combat down; F8 does nothing in it. The
release is caught twice, by the game's Controls row and by camera-lab.js's key-up listener
(whichever sees it first; in 4b156bd0c5b3 action-bindings.js loads before camera-lab.js); the second
does nothing.

**Zoom** is the engine's photo zoom scale (`AK_SetPhotoZoomScale`, the free camera's wheel zoom),
in steps of 1.25x on its own grid (1x is always on the way back), 0.25x to 4x. It starts at 1x
each time and the next change of mode puts it back (natively, as the telescope does). The hint
shows it. In the free camera (1.2.0) the camera has no zoom: `-`, `=` and the numpad's keys are
not the camera's there (not kept from the game, no `AK_SetPhotoZoomScale`), and the free camera
keeps its own wheel and numpad zoom.

All six are rows on the game's own Controls page (Settings > Controls) and rebind there like the
game's own keys (saved by the game in `browserlands.actionBindings.v1`). F7 is a world row, so the
Controls page warns of a clash. The others are context rows: they only act with the camera up (the
zoom rows not in the free camera), and
then they are the camera's, even when a world control uses the same key (Minus and Equal, for
example, are the game's spell level keys): the game sees none of them while the camera is up, and
all of them again once it is put away. How: camera-lab.js's key hook comes right after Esc and Tab
(before F8, F9, F10 and the free camera's keys), and since the game's Controls see a key before
camera-lab.js does, the app's preload (`src/preload.js`, job 5), whose listener comes before every
script of the game's, keeps the listed keys (`data-asciiwraps-camera-keys` on the root element, set
by page.js only while the camera is up, plain key codes, no Ctrl, Alt or Meta, not in a text field)
from the page and hands them to page.js (the `asciiwraps-camera-key` event).

The rows keep the ids far-terrain 1.9.x used (`asciiwrapsCamera`, `asciiwrapsCameraShot`,
`asciiwrapsCameraBigger`, `asciiwrapsCameraSmaller`), so a rebind made then still holds; 1.1.0
adds `asciiwrapsCameraZoomIn` and `asciiwrapsCameraZoomOut`. The scale
is kept in `localStorage` as `asciiwraps.screenshotCamera.scale`; on its first run the mod takes
the scale far-terrain 1.9.x kept (`asciiwraps.farTerrain.cameraScale`), writes it under its own key
and removes the old one.

The hint reads, for example, `Space: photo 2x   [ ]: scale   - =: zoom 1x` (no zoom in the free camera). If the GPU cannot hold the chosen
scale it shows the largest it can: `photo 3x (4x is over this GPU's limit)`.

## How it works

- **Camera mode** is the telescope's own mode (camera-lab mode 1, the patch
  `screenshot-camera-view`, until far-terrain 2.0.0 `far-terrain-camera`) with a rectangle in place
  of the oval: the same mask element (`#camera-telescope-mask`) draws only the corner marks. With
  the patch off, or the mod off: the telescope is exactly as before, and F7 does nothing. In the
  free camera (1.1.0) the camera is that mode with its key list and the HUD hidden; the mask stays
  hidden there, so far-terrain (2.1.0) sees the free camera and follows it.
- **A photo:** if far-terrain is there and still loading land for the view, it waits (8 s at most).
  Then for one capture it raises the canvas's pixel size and the glyph density together by the
  scale (the game's own render resolution ratio and graphics detail; the cell size stays what it is
  on screen in device pixels, so there are scale x scale as many cells), always from Full
  resolution (Half is raised to Full, never lowered). It waits until the canvas has the new size and
  at least 3 frames have been drawn (with far-terrain also until the far land was drawn in a mesh
  pass of the new size and the torches were read at it; 12 frames or 6 s at most), reads the whole
  composited picture in the same task as the last draw (the world viewport only), and puts
  everything back as it was. A worker turns the pixels into a PNG; the app saves it.
- Only the canvas is read: the HUD, nameplates, chat, the region label, the camera's corner marks
  and hint and every other page element are HTML over it and never in a photo.
- **Limits:** the photo's sides are capped by the GPU's largest texture, renderbuffer and viewport,
  and the whole by 64 million pixels; the scale is lowered to fit (the hint says so).
- **The game's checks:** while a photo is taken `window.__asciiwrapsCameraBusy` is true. This mod's
  patch `screenshot-camera-checks` (gpu-renderer.js) then feeds the slow-readback guard nothing (no
  trial starts), sets a running trial aside (no verdict, the mesh pass back on), starts no GPU
  terrain misdraw check (again 5 s later) and drops one that was asked for before the photo and
  read after it (`window.__asciiwrapsCameraShots`, photos begun, changed). far-terrain's
  `far-terrain-trial` and `far-terrain-parity` read the same flag; with both mods on either is
  enough. Each patch has its own anchors: neither edits the other's text.
- Putting the camera down during a photo does not spoil it: the photo is finished and saved (the
  view goes back to normal at once or when the capture ends, 20 s at most). A watchdog restores
  everything after 30 s whatever happens. A failure restores and shows an error toast; success
  shows `Photo saved: W x H (n MB), Pictures\Asciilands\<name>`.
- Turned off in Configure: the hint, toast and encoder go and F7 does nothing (the patch checks the
  off key); the patch itself goes at the next reload. Turned on again: the same camera starts again.

## With far-terrain

The camera is the telescope's mode, so far-terrain's far land, buildings, torches and night sky show
in it as in the telescope. The two page scripts share a small contract on `window`; each side reads
the other's part only if it is there, so neither mod needs the other:

| Name | Set by | Read by | What |
|---|---|---|---|
| `window.__asciiwrapsCameraGlyph` | this mod, only while a dense photo is taken (deleted after) | far-terrain `camGlyph()` | The glyph scale G (2 to 4). far-terrain's stars, shooting stars and far torches are then drawn in glyph cells of G x G cells (the sky shader's `awT.z`, `awTor.z`), so a photo has the screen's sky, sharper, not more and tinier stars. Absent: 1, as in play. |
| `window.__asciiwrapsCameraBusy` | this mod, from raising to putting back | the gpu-renderer patches of both mods | Those frames start no slow-readback trial, count in none, and no misdraw check uses them. |
| `window.__asciiwrapsCameraShots` | this mod (photos begun) | `screenshot-camera-checks` | A misdraw check that a photo fell in is dropped. |
| `window.__asciiwrapsFarTerrain.photo` | far-terrain 2.0.0 | this mod (`farLink()`) | `loading()` (`{ done, chunks }` while the far land of this view loads, else null), `begin()` (what is drawn at the photo's start), `ready(b, raised)` (far land and torches at the raised size), `redraw()` (a fresh frame with a still camera). Absent (no far-terrain, far-terrain 1.x, or stopped): nothing to wait for. |

Without far-terrain a photo is the game's own world at the raised density: no far land and the
game's own sky (the game draws its own sky glyphs at the higher density). Lava lights and
everything else the game draws simply get the extra density, with or without far-terrain.

`scripts/far-terrain-tests.js` checks both sides of the contract (no camera: far-terrain's glyph
scale is 1; a camera's scale is honoured; no far-terrain: the camera's link waits for nothing).

## Where photos go

`Pictures\Asciilands\Asciilands_<yyyy-mm-dd>_<hh-mm-ss>.png` (local time, `_2`... if taken; never
overwritten), through the app channel `asciiwraps:save-photo` (`src/photo-save.js`; see
`docs/script-mod-format.md`, Photos): PNG bytes only, from the game page only, while this mod's game
code runs (until far-terrain 2.0.0: while far-terrain's did). Run from source,
`ASCIIWRAPS_PHOTO_DIR` names another folder (tests).

## Evidence

Measured in the world with far-terrain 1.9.0, where this camera was part of far-terrain; the code
of a photo is the same, with far-terrain's parts now reached through the contract above. As its
own mod, with or without far-terrain: Not yet measured in the world. (The split is checked
offline: `scripts/far-terrain-tests.js`, `scripts/builtin-mods-tests.js`.)

1.1.0 (F7 toggles, zoom, the keys override, telescope and free camera) and 1.2.0 (F7 held again,
no zoom in the free camera): checked offline only, by `scripts/far-terrain-tests.js` and a stub-DOM
run of the patched camera-lab.js of 11 Dec 2026 and of client 4b156bd0c5b3 (public free camera)
with page.js. Whether `AK_SetPhotoZoomScale` zooms the telescope's mode (it is the free camera's
zoom) is not in the scripts: Not yet measured in the world.

Measured (11 Dec 2026, far-terrain 1.9.0, guest, 1769 x 1057 canvas at device pixel ratio 1.75,
GPU limit 16384):

| Scale | Photo | PNG | Time at raised size | Longest frame | Encode (worker) |
|---|---|---|---|---|---|
| 1x | 1760 x 1050 | 0.4 MB | 24 ms | 17 ms | 37 to 66 ms |
| 2x | 3530 x 2110 | 1.4 MB | 248 to 283 ms | 100 to 117 ms | 97 to 244 ms |
| 3x | 5300 x 3170 | 3.2 MB | 445 ms | 217 ms | 227 ms |
| 4x | 7070 x 4220 | 5.2 MB | 791 to 968 ms | 367 to 409 ms | 476 to 611 ms |

"Time at raised size" is from raising to restoring (the game keeps drawing, slower); the
read is 10 to 150 ms of it, the restore 8 to 18 ms. Saving took 8 to 38 ms. The first 4x photo
of a session grows the game's wasm heap once (407 to 488 MB here); it does not shrink again.
The game's once-a-minute render report could include a photo's slow frames. Canvas size, detail,
cells and the busy flag were restored every time; HUD and labels were never in the photo; the same
stars at every scale. `window.__asciiwrapsScreenshotCamera.state().last` has the figures of the last
photo (until far-terrain 2.0.0: `window.__asciiwrapsFarTerrain.stats.photo`).
