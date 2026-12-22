# Themes

A theme changes how the game looks, and if you like how it sounds. It needs no code and no
signing. It can never contain scripts.

> [!NOTE]
> An online theme creator is coming soon at https://asciiwraps.com/theme/. Until then, you make
> a theme by hand, as described here.

Start from [minimal-theme](../../examples/minimal-theme/theme.json).

## The folder

A theme is one folder. Its name is the theme's **id**: letters, digits, `.`, `_` and `-`,
starting with a letter or digit, at most 64 characters, and not `original` or `none`.

```
my-theme\
  theme.json        name and author (needed to install)
  custom.css        your stylesheet
  palette.json      recolours the game
  sounds.json       replaces game sounds
  music.json        your own music
  assets\
    theme\          pictures, sounds and music only your theme uses
    modfonts\       fonts, named in custom.css
    ...             a file at a game file's path replaces it
  licences\         licence texts
```

All files but `theme.json` are optional. Folders whose names start with `_` or `.` are ignored.

## theme.json

```json
{
  "format": 1,
  "id": "my-theme",
  "name": "My Theme",
  "author": "you",
  "version": "1.0.0",
  "description": "One or two sentences shown to players.",
  "license": "CC0-1.0"
}
```

| Field | Meaning |
|---|---|
| `format` | `1`. |
| `id` | The folder it installs to. Use the folder's name. |
| `name` | Shown in the theme list. The id if left out. |
| `author`, `description` | Shown to players. |
| `version` | Text such as `"1.2.0"`, or a number. |
| `license` | What others may do with your files. |

Fields the app doesn't know are ignored.

## Install and try it

Drop your theme folder onto the game window, check the box and press **Install**, then
**Switch now**.

While you work, edit the installed copy. It is in
`%APPDATA%\Asciilands Desktop\themes\my-theme\`; in the game, press **Ctrl+Shift+M** and choose
**Mods > Theme > Open themes folder**. Changes show when you save. Fonts and `assets\theme\`
pictures update at once; other replaced pictures need a reload (**Ctrl+Shift+R**).

## custom.css

A stylesheet added to the game's page. A plain rule competes with the game's own on equal terms.
A rule marked `!important` always wins. Put colour variables under `html:root` (plain `:root`
loses to the game's rules).

The game's panels read their colours from variables:

| Variables | Used for |
|---|---|
| `--hud-accent`, `--hud-ink`, `--hud-bg`, `--hud-bg-strong`, `--hud-line`, `--hud-line-strong` | The in-world display: highlights, text, panel backgrounds, borders |
| `--menu-surface`, `--menu-ink`, `--menu-paper`, `--menu-muted`, `--menu-gold`, `--menu-edge` | Menus: backgrounds, text, dim text, accent, borders |
| `--menu-font` | Menu font |
| `--ui-accent`, `--ui-accent-warm`, `--g-gold`, `--sf-gold` | Other accent colours |

Ideas to copy, each on its own:

```css
/* Colour grading on the game world */
#browserlands_canvas { filter: saturate(1.25) contrast(1.08) brightness(1.03); }

/* Sepia */
#browserlands_canvas { filter: sepia(0.7) contrast(1.05); }

/* Screen lines */
html::after {
  content: ""; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
  background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0 2px, rgba(0,0,0,0.22) 2px 3px);
}

/* Fade the minimap */
#minimap-panel { opacity: 0.55; }
#minimap-panel:hover { opacity: 1; }

/* Move the region panel to the bottom */
#zone-panel { top: auto !important; bottom: 12px !important; }

/* The position readout under the minimap */
#position-readout { --position-readout-size: 14px; --position-readout-color: #ffffff; }
```

Other parts you can style: `#ingame-compass-panel`, `#ui-action-bar`, `#inventory-hotbar`,
`#field-guide-dock`, `#resource-quick-panel`, `#fps-counter`, `#player-tags`.

### What your stylesheet may load

A theme must not make the game contact another website. In `url()` and `image-set()` you may use:

- `data:` addresses;
- references inside the page, such as `url(#filter-id)`;
- `theme/...` or `https://asciilands.io/play/theme/...`, which is your `assets\theme\`;
- `modfonts/...` or `https://asciilands.io/play/modfonts/...`, which is your `assets\modfonts\`.

```css
@font-face {
  font-family: "MyFont";
  src: url("https://asciilands.io/play/modfonts/myfont.ttf");
}
html:root { --menu-font: "MyFont", monospace; }
```

Everything else is left out: every `@import`, and each whole rule line that names another address.
A file in `theme/` or `modfonts/` that your theme doesn't have is simply "not found".

## palette.json

Changes the game's own colours, which CSS often can't reach.

```json
{
  "panelHue": 208,
  "panelSaturation": 1,
  "brightHue": 165,
  "colors": { "#111c16": "#3a1460", "#59664a": "rgba(208, 92, 255, 0.8)" }
}
```

| Field | Meaning | If left out |
|---|---|---|
| `enabled` | `false` keeps the game's own colours. | `true` |
| `panelHue` | The new hue (0 to 360) for dark greens, grey-greens and browns. The game's own green is about 130. | 252 |
| `panelSaturation` | Makes those colours stronger or weaker. | 1.3 |
| `panelMinSaturation` | The least strength they get. | 0.22 |
| `panelLightness` | Makes them lighter or darker. | 1 |
| `brightHue` | The new hue for bright greens (success, leaves). | 165 |
| `colors` | Swaps single colours. | none |
| `hue` | `false` turns the hue changes off, `true` on. | on, unless the file has only `colors` |

`colors` details:

- Write colours as `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()` or a name.
- A key matches by red, green and blue only. The game's transparency is kept unless your value
  has its own.
- Swaps happen first; a swapped colour is not changed again by the hue fields.
- Fully see-through colours are never swapped. At most 1000 entries. Bad ones are skipped.
- Only colours in the game's stylesheets change, not ones its scripts draw.

## Pictures and other files

A file under `assets\` answers the game's request for the same path under
`https://asciilands.io/play/`. For example `assets\fonts\cp437_16x16.png` replaces the game's
`fonts/cp437_16x16.png`. Only `png`, `webp`, `jpg`, `gif`, `svg`, `woff`, `woff2`, `ttf`, `otf`,
`ogg`, `mp3`, `wav`, `m4a`, `aac`, `opus` and `flac` can be replaced, never scripts or game data.

> [!NOTE]
> `svg` files are not installed from a `.theme` file or a dropped folder.

## Sounds and music

Add `sounds.json` and `music.json`, with the files in `assets\theme\sounds\` and
`assets\theme\music\`. They work the same as in [sound packs](sound-packs.md#soundsjson).
Players can keep your look and switch the audio off with **Mods > Theme sounds and music**.

## What players can change

Players may replace any file of your theme by putting their own at
`mods\themes\<your id>\<same path>`. Their own `mods\custom.css` is applied on top of yours. A
replaced `custom.css` follows the same [loading rules](#what-your-stylesheet-may-load) as yours;
`mods\custom.css` does not have them.

## Share your theme

Zip the contents of the folder (with `theme.json` at the top) and rename it `my-theme.theme`.
Players add it with **Add files…** or drop it onto the game window. A plain `.zip` works too,
also if everything is inside one folder. The theme installs under the `id` in `theme.json`, else
the folder's name, else the file's name. An installed theme with the same id can be replaced.

- Installed file types: `css`, `json`, `txt`, `md`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`,
  `woff`, `woff2`, `ttf`, `otf`, `ogg`, `mp3`, `wav`, `m4a`, `aac`, `opus`, `flac`, `webm`.
  Others are left out and listed.
- The zip is refused if it has a password, uses compression other than "stored" or "deflate", is
  zip64, has more than 2000 entries or 300 MB, or has unsafe or doubled file names.

> [!WARNING]
> Share only what you may share. Art, music, sounds and fonts from other games or sites usually
> may not be passed on. Put each licence in `licences\` and give credit.

Next: [Sound packs](sound-packs.md)
