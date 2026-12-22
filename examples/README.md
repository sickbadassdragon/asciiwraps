# Examples

Small, complete examples you can copy. Each folder is one thing.

| Example | What it shows | Needs signing? |
|---|---|---|
| [where-am-i](where-am-i/mod.js) | The smallest script mod: a panel and your position | No |
| [notes](notes/mod.js) | Saving data, a button, a text box | No |
| [walk-meter](walk-meter/mod.js) | A [worker](walk-meter/worker.js) | No |
| [public-api-fetch](public-api-fetch/mod.js) | Reading the game's public API | No |
| [share-pin](share-pin/mod.js) | Share links with a [handler](share-pin/on-share.js) | **Yes**: Verified only |
| [clock-highlight](clock-highlight/manifest.json) | Format 2: a page script and a stylesheet | **Yes**: Verified, or signed on your own PC |
| [minimal-theme](minimal-theme/theme.json) | A theme: colours only | No |
| [minimal-sound-pack](minimal-sound-pack/sounds.json) | A sound pack with one sound, made by [make-chime.js](make-chime.js) | No |

## Trying a script mod

1. Open the example's folder. Select all the files in it.
2. Right-click, **Compress to ZIP file**.
3. Rename the zip so it ends in `.asciimod`.
4. In Asciiwraps, open **Themes and mods**, turn on **Allow unsigned mods**, choose **Add files…**
   and pick your file.

The full steps are in [Your first mod](../docs/making-mods/first-mod.md).

## Trying a theme or sound pack

Drop its folder onto the game window.

## The two that need signing

- **clock-highlight** changes the game's own page. Sign it with your own PC's key:
  [signing on your own PC](../docs/making-mods/signing.md#sign-on-your-own-pc-developer-mode).
- **share-pin** works only as a Verified mod, with a link name added by the maintainer:
  [share links](../docs/making-mods/share-links.md).
