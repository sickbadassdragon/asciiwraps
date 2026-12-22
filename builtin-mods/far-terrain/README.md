# Far terrain

With the telescope up (F8) or in freecam, the land beyond your region's map shows where the game
shows only sky: hills, forests, coasts, the sea and players' towns, out to 60 km. It is drawn in the
game's own glyphs and fades into the sky. At night lava glows, torches show as warm points and the sky
gets stars, the Milky Way, shooting stars and, some nights, an aurora.

It is an Interface mod, not an optimization: it adds to what is drawn. It is not in the app's
download; get it under **Browse mods**. Off key: `farTerrain`. With the telescope down and no freecam,
nothing changes. Nothing sent to the game's server changes.

More detail: [TILES.md](TILES.md) (terrain data), [BUILDINGS.md](BUILDINGS.md) (towns, lights,
torches), [SKY.md](SKY.md) (night sky), [ETCHED.md](ETCHED.md) (the Etched world style).

## How it works

### Land

- **Data:** one baked tile per region in `tiles/` (966 regions; open sea is one flat plane), shipped
  with the mod and covered by its signature. A Web Worker reads them.
- **Detail by distance:** 16 m points within 1.5 km, then 32, 64 and 128 m, and 256 m from 15 km. Each
  region is cut to its own hexagon and hangs a skirt, so there are no overlaps or cracks.
- **Only outside the game's map.** The game draws its own region's whole 2048 m square. The far land
  is cut there, so the two never cover the same ground.
- **Look:** a fake forest canopy, instanced trees in the first 1.2 km past the square, a detail
  texture per region and ground noise fixed to the land. Ground is lit as the game lights its own.
- **Air:** the far edge melts into the sky colour of the moment, wholly sky from 45 to 60 km. The sea
  plane reaches the horizon.
- **Loading:** built only while the view is up, in view and nearest first. What is built is kept.
  Each frame draws only the bearing sectors in view.

### Drawing

In the Terminal world style the far land is drawn into the samples of the game's GPU mesh pass
("far-terrain-pass" on `gpu-renderer.js`), with the pass's own depth rule, never for a reflection. The
engine then fits glyphs, haze and light to it like any other surface, and nearer things stay in front.
The camera is read from a tree's instance matrix in the pass, or from the engine's camera values when
no tree is in it. In the Etched style it is drawn into that style's own picture instead
([ETCHED.md](ETCHED.md)).

Other patches:

| Patch | What |
| --- | --- |
| `far-terrain-still` | One fresh frame when the far land becomes ready while the camera is still. |
| `far-terrain-trial` | Telescope frames start no slow-readback trial of the mesh pass and count in none. |
| `far-terrain-parity` | No GPU terrain misdraw check while the far land is in the frame. |
| `far-terrain-sky` | The night sky and torch glyphs, in the compositor's shader. |
| `far-terrain-etched` | The far land in Etched. |

The last three keep the game from turning its own GPU renderer off because of frames the far land is
in.

### Freecam

The same rules as the telescope, in any direction. Because freecam moves, the camera's position is
searched for: the mod draws only when at least 60 % of the engine's own terrain points land back on
the ground, and checks again every few seconds.

### Towns, lights and the sky

The app (not the mod) downloads the wiki's public map feed for your realm, at most once an hour, bakes
it, and serves the result only to this mod. It also reads the wiki's towns feed to predict which
torches are lit. No cookies or anything about you is sent. See [BUILDINGS.md](BUILDINGS.md) and
[SKY.md](SKY.md).

### With the Screenshot camera

Both mods work alone. With both on, photos show the far land and night sky; see
[CAMERA.md](../screenshot-camera/CAMERA.md#with-far-terrain).

## Limits

- Needs the game's GPU renderer with its mesh pass (Settings > Video).
- Far lakes and rivers beyond what the tiles hold, creatures, players, campfires and stations are not
  drawn. Buildings come from an hourly feed.
- Which torches are lit is a prediction: about the right number, not always the right ones.
- In Etched the far land is not in the water's reflections.
- `window.__asciiwrapsFarTerrain.stats` shows what it is doing.

## Evidence

All on an RTX 3070. Figures are the cost of this mod's own drawing per frame.

Measured in the world:

| What | When | Result |
| --- | --- | --- |
| Land with canopy and trees, telescope | 9 Dec 2026 | GPU 0.08 ms (canopy), 0.22 ms with 8,609 trees; page script about 0.1 ms |
| Detail textures | 9 Dec 2026 | GPU median 0.22 to 0.26 ms; 32 MB of GPU memory |
| Ground noise | 10 Dec 2026 | GPU median 0.04 to 0.06 ms added at most |
| Buildings | 10 Dec 2026 | +0.02 to +0.03 ms |
| Night sky (compositor) | 11 Dec 2026 | +0.011 to +0.017 ms |
| Torches as glyphs | 11 Dec 2026 | GPU median 0.139 to 0.163 ms |
| Etched, after a change of style | 22 Dec 2026, client 46e6e38c2069 | land back in about 2 s; telescope, freecam and photos by night and day |

The camera projection matches the engine's own terrain points (86 % within 1 m).

Checked offline only (`scripts/far-terrain-tests.js`, `scripts/far-buildings-tests.js`): freecam's
full range of directions, and buildings feeds arriving while playing.

Not tried: a real night (night was tested by setting the client's clock), a natural aurora, realms
other than Europe, integrated or AMD graphics.
