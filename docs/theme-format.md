# Theme format

A theme is one folder inside `themes\` (installed themes are in
`%APPDATA%\Asciilands Desktop\themes\`, the ones that come with the app in its
`resources\themes\`). The folder's name is the theme's **id**:
letters, digits, `.`, `_` and `-`, starting with a letter or digit (and not
`original`, which means "no theme"). Folders whose names start with `_` or `.`
are ignored, so you can keep work in progress there.

```
themes\
  my-theme\
    theme.json        the manifest (below)
    custom.css        the stylesheet
    palette.json      optional: recolours the game's own colours
    sounds.json       optional: replaces game sounds with the theme's files
                      (format in the mods folder's README; a sound pack,
                      docs/sound-pack-format.md, uses the same)
    music.json        optional: the theme's own music
    assets\           optional: images, fonts and sounds
      theme\...       files only the theme's CSS and sound lists use
      modfonts\...    fonts, named in custom.css
      <game path>     a file at the same path as one of the game's own files
                      (under https://asciilands.io/play/) replaces it
    licences\         licence texts for anything that needs one
    README.txt        optional: what the theme is and how to tune it
```

Every file is optional. A folder with just a `custom.css` is already a theme.

## theme.json

```json
{
  "format": 1,
  "id": "my-theme",
  "name": "My Theme",
  "author": "Your name or handle",
  "version": "1.0.0",
  "description": "One or two sentences shown to players.",
  "license": "What others may do with it (for example CC-BY-4.0)."
}
```

| Field         | Meaning |
|---------------|---------|
| `format`      | Version of this manifest format. Currently `1`. |
| `id`          | Should match the folder name. If they differ, the folder name wins. |
| `name`        | Shown in **Mods > Theme**. Defaults to the id. |
| `author`      | Who made it. |
| `version`     | A string such as `"1.2.0"` or a whole number. Older themes use numbers. |
| `description` | A short description. |
| `license`     | Optional. The terms the theme's own files are under. |

Unknown fields are ignored, so later versions can add more.

## The .theme file

A theme is shared as one `<id>.theme` file: a zip of the theme folder's
contents, with `theme.json` at the top. The theme creator
(**Mods > Open theme creator**) makes one; any zip tool can too.

To install one, use **Mods > Install theme, sound pack or script mod...**,
**Add files...** in Configure themes and mods, or drop the file onto the game
window. A plain `.zip` works as well, with `theme.json`
at its top or inside its one top-level folder, and so does a dropped theme
folder. Before anything is written the app shows the theme's name, author,
version, size and the folder it goes to (`themes\<id>\`); if that theme is
already installed you can replace it or cancel. Afterwards it offers to
switch to it.

The id comes from `theme.json`'s `"id"`, else the top-level folder's name,
else the file's name. `theme.json` is required for installing.

Installing is careful:

- Only these file types are written: css, json, txt, md, png, jpg, jpeg,
  gif, webp, avif, woff, woff2, ttf, otf, ogg, mp3, wav, m4a, aac, opus,
  flac, webm. Anything else (scripts, web pages, SVG, programs) is left out
  and listed.
- The whole file is refused if it is encrypted, uses compression other than
  stored or deflate, is zip64, holds more than 2,000 entries or more than
  300 MB unpacked, or has a file name that is absolute, contains `..`, a
  drive letter, a backslash or a colon, or appears twice.
- It is unpacked into a temporary folder first and only moved into place
  when everything has worked; a theme it replaces is kept until then.
- The checks the app makes when it uses a theme run once more, and what
  they find (for example a stylesheet rule that loads an outside file) is
  shown after installing.

## How a theme is applied

- `custom.css` is added to the page. Plain rules compete with the game's own
  on equal terms; rules marked `!important` win over everything the game has.
  Put variable overrides under `html:root`, not plain `:root`.
- `palette.json` changes the game's own colours, which a stylesheet alone
  cannot reach (the game marks most of them `!important`). Two parts, used
  alone or together; see the mods folder's README for every field:
  - the hue fields (`panelHue` and others) move the game's green panels to
    a new hue;
  - `"colors"` swaps single game colours, for example
    `{ "colors": { "#111c16": "#3a1460" } }`. Keys match by RGB, ignoring
    alpha, and keep the game's alpha unless the value gives its own. Swaps
    are made before the hue rule, and a swapped colour is not moved again.
    A palette with only `"colors"` changes nothing else; `"hue": false`
    turns the hue part off explicitly.
- Files under `assets\` are served in place of the game's files at the same
  path. Only images, fonts and sounds can be replaced, never scripts or data.
- Players can override any file of your theme without editing it, by putting
  a file at `mods\themes\<id>\<same path>`. Their own `mods\custom.css` is
  applied on top of your theme.

## What a theme's stylesheet may load

A theme's `custom.css` may only load files the app answers from disk, so a
theme never makes the game window contact another site (or ask the game's
server for something it does not have). Allowed in `url()` and `image-set()`:

- `data:` URLs;
- references inside the page, such as `url(#filter-id)`;
- addresses under the two folders a theme's assets are served at, written in
  full or relative to the page:
  - `https://asciilands.io/play/theme/...` or `theme/...` for `assets\theme\`
  - `https://asciilands.io/play/modfonts/...` or `modfonts/...` for
    `assets\modfonts\`

Anything else is left out when the theme is applied: every `@import`, and
each whole declaration that names another address (for example
`background: url(https://example.com/x.png) no-repeat` goes entirely, as does
a font's `src` that lists any outside file). Each thing left out is noted once
in the console when the theme loads. This also applies to a theme's
`custom.css` replaced from `mods\themes\<id>\`. The player's own
`mods\custom.css` is not limited.

A file under `theme/` or `modfonts/` that the theme does not have gets "not
found" from the app; the request never reaches the game's server.

## Sharing a theme

Only share what you are allowed to share. Artwork, music, sounds and fonts
taken from other games or sites usually may not be redistributed. Put the
licence of every third-party file in `licences\` and credit it in your README.
