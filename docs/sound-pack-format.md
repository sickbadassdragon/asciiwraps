# Sound pack format

A sound pack replaces game sounds (and, if you like, the music) without
changing how the game looks. It works with any theme, or with none: choose
it in **Mods > Sound pack**. **None** turns it off.

An installed pack is one folder inside `%APPDATA%\Asciilands Desktop\sounds\`. The
folder's name is the pack's **id**: letters, digits, `.`, `_` and `-`,
starting with a letter or digit (and not `none` or `original`).

```
sounds\
  my-pack\
    pack.json                  the manifest (below)
    sounds.json                which game sounds to replace, and with what
    music.json                 optional: music that replaces the theme's
    assets\theme\sounds\...    the files sounds.json names
    assets\theme\music\...     the files music.json names
    licences\                  licence texts for anything that needs one
    README.txt                 optional
```

A pack needs `sounds.json` or `music.json` (or both).

## The .asciisound file

A pack is shared as one `<id>.asciisound` file: a zip of the folder's
contents, with `pack.json` at the top. The sound editor
(**Mods > Open sound editor**) makes one. To install it, use
**Mods > Install theme, sound pack or script mod...**, **Add files...** in
Configure themes and mods, or drop it onto the game window.

## pack.json

```json
{
  "format": 1,
  "id": "my-pack",
  "name": "My Pack",
  "author": "Your name or handle",
  "version": "1.0.0",
  "description": "One or two sentences shown to players.",
  "license": "What others may do with it (for example CC-BY-4.0)."
}
```

| Field         | Meaning |
|---------------|---------|
| `format`      | Version of this format. Currently `1`. |
| `id`          | The folder name it installs to. |
| `name`        | Shown in **Mods > Sound pack**. Defaults to the id. |
| `author`, `version`, `description`, `license` | Shown before installing. Optional. |

## sounds.json

The same format as a theme's `sounds.json` (see the mods folder's
`README.txt`). File names are relative to `assets\theme\sounds\`.

```json
{
  "volume": 1,
  "sounds": {
    "ui_tick": "click.ogg",
    "wood": { "files": ["chop1.ogg", "chop2.ogg", "chop3.ogg"], "volume": 0.8 },
    "quill_stroke": { "files": ["s1.ogg", "s2.ogg", "s3.ogg"], "order": "sequence" },
    "beast_*": "roar.ogg",
    "denied": false
  }
}
```

An entry with several files plays one of them each time. `"order"` says
which:

- `"random"` (the default): any file but the one played last.
- `"sequence"`: the files in the order listed, round and round, for each
  sound id.

`false` keeps the game's own sound for that id, even if the theme replaces
it.

## music.json

Optional. The same format as a theme's `music.json`. File names are relative
to `assets\theme\music\`. When a pack has one, it replaces the theme's music
completely; without one, the theme's music (if any) plays as before.

## How a pack and a theme combine

- For every sound id the pack's `sounds.json` covers, the pack's entry is
  used. A key with `*` covers every id it matches, so `"beast_*"` in the pack
  also replaces a theme's `"beast_roar"`.
- Ids the pack does not cover keep the theme's sound (or the game's).
- The pack's top-level `volume` applies only to the pack's entries, and the
  theme's only to the theme's.
- **Mods > Theme sounds and music** switches off the theme's audio only; the
  pack keeps playing. **Mods > Enable mods** switches off both.

## What can be in a pack

Only these file types are installed: css, json, txt, md, png, jpg, jpeg,
gif, webp, avif, woff, woff2, ttf, otf, ogg, mp3, wav, m4a, aac, opus, flac,
webm. Anything else is left out (and listed when installing). Sounds and
music themselves must be ogg, mp3, wav, m4a, aac, opus or flac.

A pack (like a theme) is refused if its zip is encrypted, uses compression
other than stored or deflate, is zip64, holds more than 2,000 entries or
more than 300 MB unpacked, or has a file name that is absolute, contains
`..`, a drive letter, a backslash or a colon, or appears twice.

## Sharing a pack

Only share sounds you are allowed to share. Sounds and music taken from
other games usually may not be redistributed. Put the licence of every
third-party file in `licences\` and credit it in your README.
