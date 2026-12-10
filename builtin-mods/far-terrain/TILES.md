# Far-terrain tiles (FTT1, FTT2)

The players' buildings (1.5.0: feed, fetching, the baked FTB1 format, drawing)
are in BUILDINGS.md.

## Changes from the agreed format (read first)

1. **Heights are in game z units, not metres.** `hMin`, `hMax` (header and
   index.json) and the decoded heights use the unit of the game's own z:
   `readCameraPoseSafe().z`, `GetTerrainHeightAt(x, y)`, the water levels
   (`BrowserlandsBaseWaterLevel()`, lake `surface_level`). That unit is the raw
   map value, **1/16 m**: metres = z / 16 (`index.json` `"zPerMetre": 16`).
   x and y are metres. Evidence: `GetTerrainHeightAt` casts its ray down from
   z = 65536; lake surfaces (e.g. 1053) sit just above lake beds (~1001) in
   the raw map; the client puts name labels at `posZ + 120` and checks fishing
   depth against `water - 24`. The wiki's metre heights are matched by raw / 16
   (see Checks).
2. **`readCameraPoseSafe()` x, y are region-local, not world.** They are metres
   from the centre of the region the player is in (`ak_wsState.currentZoneId`),
   x east, y north, the same numbers as the map's local coordinates. The tile
   header and index.json give each region's centre in *world* coordinates;
   world = centre of the current region + pose (see Coordinates).
3. **Tiles are deflated** (zlib, `DecompressionStream('deflate')`), whole file,
   still named `<region-id>.bin`. A file starting with `FTT1` is uncompressed
   (the baker writes those with `--raw`); anything else is inflated first.
   index.json says `"compression": "deflate"`. 2.9x smaller (3.1 MB instead
   of 8.9 MB for the first 107 tiles; 15.6 MB for all 889).
4. index.json has extra fields (ignore them if not needed): top level
   `compression`, `zUnit`, `zPerMetre`, `colour`; per region `hexMin`,
   `hexMax` (height range inside the hex only), `name`, `biome`, `map` (the
   source map file).
5. **FTT2 (Dec 9, far-terrain 1.2.0):** the same tile with two vegetation
   grids appended (biome id, foliage density) and the biome table in
   index.json (`vegetation`); see Vegetation. Every shipped tile is FTT2.
   Readers of FTT1 read FTT2 by its first 24 + 5·N² bytes.

## Files

- `tiles/<region-id>.bin`: one tile per region with a map of its own (966, the whole world), FTT2.
- `tiles/index.json`: every baked region, plus open-sea regions with
  `"sea": true` and no `.bin`.
- Made by `scripts/bake-far-terrain.js` (FTT1) and
  `scripts/bake-far-vegetation.js` (FTT2), checked by
  `scripts/check-far-terrain.js` (none shipped).

## Tile layout (after inflating), little-endian

| offset | type | field |
|---|---|---|
| 0 | char[4] | `FTT1` |
| 4 | u16 | N = 129 |
| 6 | u16 | reserved, 0 |
| 8 | f32 | centreX: world X of the region centre (m) |
| 12 | f32 | centreY: world Y of the region centre (m) |
| 16 | f32 | hMin (game z units) |
| 20 | f32 | hMax (game z units) |
| 24 | u16[N·N] | heights, row-major |
| 24 + 2N² | u8[N·N·3] | sRGB colour, same order |
| 24 + 5N² | u8[N·N] | FTT2 only: biome id (index into index.json `vegetation.biomes`) |
| 24 + 6N² | u8[N·N] | FTT2 only: foliage density, 0..255 |

FTT1: magic `FTT1`, offset 6 = 0, total 24 + 5·N² = 83,229 bytes. FTT2:
magic `FTT2`, offset 6 = number of u8 layers after the colours (2), total
24 + 7·N² = 116,511 bytes. Point (i, j), i = column, j = row, 0..128:
local x = −1024 + 16·i, local y = −1024 + 16·j (row 0 is the **south** edge,
y grows north). Height = hMin + value / 65535 · (hMax − hMin). The f32 range in
the header is what the values were quantised against (step (hMax − hMin) /
65535, at most 0.16 game units = 1 cm in the current tiles).

Heights are the true terrain height at each point (the map's 2 m height grid;
16 m points fall exactly on its corners, so no averaging). Colour is the
dominant material of the 16 m cell centred on the point (mode over its 256
1 m cells, clipped at the square's edge), coloured as below.

## Vegetation (FTT2)

Made by `scripts/bake-far-vegetation.js` from the tiles alone (no maps, no
downloads): `node scripts/bake-far-vegetation.js` rewrites every tile as FTT2
and adds `vegetation` to index.json (and `foliage`, the mean density, per
region); `--check` measures instead (below). Run it again after
`bake-far-terrain.js`, which writes FTT1 tiles (it keeps `vegetation` in the
index and says so).

1. **Material from colour.** The tile colour is the full-light colour of the
   dominant material of the cell, from that map's own table, and the tables
   differ between maps; but the whole world uses only 94 colours. The
   script's PALETTE names each: the material id(s) where a table on disk has
   it, else its family (taiga, tundra, mist forest, jungle, mangrove, meadow
   shades, savanna shades, ...), read from the region labels it occurs in, and
   a foliage density of that ground (forest floors 1, taiga 0.8 to 1,
   mangrove 0.3 to 0.6, savanna 0.35 to 0.6, light grass 0.45, meadow 0.15,
   tundra 0.05 to 0.15; rock, sand, snow, salt, ash, bed 0). A colour not in
   the palette (a new map) counts as foliage when green-dominant.
   **Measured** on the 24 maps still on disk (399,384 points, 2 table
   variants): the colour names the right id among the ids it names for
   100.0% of points; a single id (exact) for 68.0% (the rest are three pairs
   of temperate greens sharing a colour: 12/20, 17/20, 3/11, and 0/1/12 in the
   other variant); family and density right for 100%. Colours from tables not
   on disk (46 of 94, 20% of all points) have no id, only the family.
2. **Biome per point**: the classifier of the sound research
   (`asciiwraps-research/audio/tools/biome-core.js`, DESIGN.md 2.5.2 steps 1
   and 5) with the palette entries as tokens: signatures from the cores of
   the cleanest hexes of each label (all 966 tiles), candidates = the labels
   of the hex a point lies in, its neighbours and their zones' base biomes,
   ln 4 margin in a 3-point window, 5 × 5 majority, water and shore neutral;
   then the grassland rule (plains / savanna / thorn scrub only where meadow,
   savanna or scrub ground shows within 160 m; plain temperate green is
   forest). **Measured** against the 83 cached 16 m grids of the research
   (cell i against point i, 8 m apart): raw biome the same for 94.2% of
   cells (96.1% inside the hexes); zone after the grassland rule against
   their blob zones 95.3% (97.1%). Worst grids: savanna / thorn scrub edges
   (p21-p17 76%, p17-m6 77%).
3. **Foliage density**: the ground's density times the biome's `trees`,
   blurred (5 × 5 points, 1-2-3-2-1) so forest edges feed out, 0 at or below
   the sea surface + 0.5 m. 0..255.

`vegetation.biomes[id]`: `name`, `trees` (tree density of the biome, 0..1),
`tree` (shape: conifer, broadleaf, palm, bamboo, none), `treeM` (tree height,
m), `canopyM` (height of the far canopy, m), `canopy` (canopy colour, full
light like the ground colours), `trunk`. Id 0 is `none`. Canopy colours: the
game's own forest at a distance is its foliage glyph's dark green (the "!"
of elevation set 1: 0,92,0 on 28,140,0) and measured on screen at about
0.45 of its meadow's brightness; the canopy greens are set to match.

Size: 966 FTT2 tiles 18.95 MiB deflated (as FTT1 15.71 MiB: +3.24 MiB,
about 3.4 KiB a tile), index.json 0.57 MiB.

## Coordinates

Pointy-top hexes, axial (q, r) as in `world_graph.v1.json` `coord`, inradius
736 m, region id `explore-<p|m>q-<p|m>r` (p = +, m = −):

    centreX = 1472 · (q + r/2)
    centreY = −1472 · (√3/2) · r   (= −1274.7895 · r)

Each map is the 2048 × 2048 m square around its centre (local −1024..1024),
the hex plus 288 m beyond its flat sides. For a tile T while the player is in
region C at pose (px, py, pz):

    position of tile point (i, j) relative to the player, in metres:
      dx = (T.cx − C.cx) − 1024 + 16·i − px
      dy = (T.cy − C.cy) − 1024 + 16·j − py
    in C's local frame (the frame of readCameraPoseSafe):
      x = T.cx − C.cx − 1024 + 16·i,  y = T.cy − C.cy − 1024 + 16·j
    height in the same unit as pz: z = hMin + v/65535·(hMax − hMin)

Checked: the lakes' `world_center` in the maps' `.assets.json` equals centre
+ local `center` (explore-p19-m12: 19136 − 466.84 = 18669.16), lake centres
are the local coordinates the client compares with `GetCameraPosX/Y`, and the
lake beds lie at those local map coordinates. East-west neighbours are 92 grid
steps apart (exact), other neighbours 46 steps in x and 79.67 in y (not on the
grid).

**Draw each tile only inside its own hex** (plus a small skirt). Neighbouring
maps agree at the shared hex side (heights within 0.15 m at p95) but their
outer margins drift apart (p95 2 m, single points up to tens of metres) and
the materials differ there too.

## Colour

Source: the region map itself. After the 65,536 patches every `.a3d` carries
its material table, 256 materials × 4 elevation sets × 16 shades × 8 bytes
(fg r, g, b, glyph, bg r, g, b, flags), 131,072 bytes + 8: the table the
engine uploads as `u_mat` (browserlands/gpu-glyphs.js: "Material: 4 x 16
shade cells of 8 bytes"). The tables differ between maps (5 variants among the
first 83), so each tile uses its own map's table. The tile colour is the **bg
colour at elevation set 3, shade 15**: the full-light ground colour, the one
the engine itself uses as a material's reference colour
(`meadowPalette(matBg(mat, 3, 15))`). It is not the a3d-materials.js false
colour and not the minimap.

In the game the shade index is the sample's diffuse light / 17 and the table
steps down in about four levels (rock: 202 → 152 → 101 → 51 grey; temperate
green 12: (48,162,0) → (0,108,0) → (0,54,0)), then the light map (sun, fog)
is applied. So treat the tile colour as albedo and light it; drawn unlit it
looks brighter than the game's ground on slopes facing away from the sun.

Water is not in the tiles: sea and river beds show their bed material (mostly
4, a sandy brown) at their bed height (about 151 = 9.4 m). The game draws
water at the zone's water level, which the server sends per zone; comparing
the minimaps' water with the map heights puts the sea surface at about
**440 game units (27.5 m)** in every region checked (p18-m11, p18-m12,
p19-m12, p19-m13, p21-m10). The minimap's water colour is (64, 116, 150).
Lakes are ellipses in each map's `.assets.json` (not baked).

## Sea regions

Regions on the shared open-ocean map
(`worlds/hidden/expansion-232f5628….a3d`, used by 1,339 "Open Sea" regions
and 465 named deep seas such as "Sunlit Sea", "Western Deep", "Emerald Sea",
"Ice Sea") are listed with `"sea": true`, q, r, cx, cy and no tile: flat sea
bed, 10.9 m in the wiki for every one of them; draw open water there. Every
other region, including the 77 "Open Sea" regions with a map of their own or
one shared by only 2–3 regions (some hold small islands), has a tile like any
other region. Per-region `mapSha1` in index.json is the SHA-1 of the source map.

## Coverage

The whole world graph (2,770 regions, baked 2026-12-09): 966 tiles (every
region not on the shared ocean map), 1,804 sea entries (1,339 "Open Sea" +
465 named seas on the shared ocean map), 2,770 index entries. About 19 MB of
tiles plus index.json. The open-sea islands are included (explore-p32-m26 up
to 44 m, explore-p32-m25 up to 29 m).

More: `node scripts/bake-far-terrain.js --around <region-id> --rings N`
downloads missing maps (sequentially, into
`%LOCALAPPDATA%\asciiwraps-bake-cache\`, with the world graph) and re-bakes;
`--from <dir>` adds folders of maps already downloaded. index.json is merged,
so the set only grows.

Whole world: `node scripts/bake-far-terrain.js --all --delete-after`.

- `--all`: every region of the world graph (sea regions as above).
- `--delete-after`: delete each map this run downloaded as soon as it is
  baked (maps already in the cache or a `--from` folder stay), so the ~10 GB
  of maps never sit on disk at once.
- Resumable: a region is skipped when its tile exists and its index entry
  names the same map (file name; also `mapSha1` when the map is local);
  `--rebake` bakes them again anyway. index.json is rewritten (temp file +
  rename) after every map, so a stopped run loses nothing.
- Downloads are one at a time, `--pause S` seconds apart (default 2), up to
  4 tries 10 / 30 / 90 s apart. HTTP 401 / 403 / 429 / 503, or 5 maps in a
  row failing, stops the run with exit code 2; run the same command later to
  resume.

## Checks (scripts/check-far-terrain.js)

- Wiki heights (`wiki.asciilands.io/terrain/terrain.json`, metres, per hex):
  baked hex min/max / 16 against all 889: median difference 0.04 m (min) and
  0.14 m (max), p90 0.74 / 1.54 m (the wiki samples a 16 m raster). 51 regions
  differ by more than 3 m, at most 12.4 m (explore-p20-p9 max 403.8 vs
  391.4), nearly all a higher baked max on narrow peaks.
  explore-p19-m12 27.7–118.2 (wiki 27.6–118.1), explore-p20-m12 77.1–391.3
  (wiki 77–390).
- Seams: within 32 m of each shared hex side, 517,289 points, |dh| median
  0.001 m, p95 0.17 m, p99 0.62 m (first 107 tiles: 38,062 points, median
  0.01, p95 0.15, p99 0.41 m). Worst pairs over the whole overlap are
  around explore-p27-m16 (mean 4 m, p95 14 m), all diagonal.
- Wiki world relief (16 m/px; pixel = ((X + 23104)/16, (59664 − Y)/16)):
  rendered mosaics of the home area and the Briar Bracken Dunes desert edge
  line up with it (coasts, ridges, rivers, sand/forest edges); so does a
  whole-world mosaic at 64 m/px.
