# Theme format

A theme is one folder inside `themes\`. The folder's name is the theme's **id**:
letters, digits, `.`, `_` and `-`, starting with a letter or digit (and not
`original`, which means "no theme"). Folders whose names start with `_` or `.`
are ignored, so you can keep work in progress there.

```
themes\
  my-theme\
    theme.json        the manifest (below)
    custom.css        the stylesheet
    palette.json      optional: recolours the game's green panels
    sounds.json       optional: replaces game sounds with the theme's files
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

## Packaging (planned)

A later version of the app will be able to install a theme from a single
`<id>.theme` file. That file will simply be a zip of the theme folder's
contents (with `theme.json` at the top level), so any folder that follows
this layout will already work.

## How a theme is applied

- `custom.css` is added to the page. Plain rules compete with the game's own
  on equal terms; rules marked `!important` win over everything the game has.
  Put variable overrides under `html:root`, not plain `:root`.
- `palette.json` moves the game's own panel colours to a new hue. See the
  mods folder's README for its fields.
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
