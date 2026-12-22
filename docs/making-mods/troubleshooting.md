# Troubleshooting

To see your mod's own errors, see [See errors](first-mod.md#4-see-errors). A mod that can't run
shows **Not running:** and the reason in **Themes and mods**.

## Installing a script mod

| Message | Fix |
|---|---|
| `There is no manifest.json at its top, so it is not a script mod.` | Zip the files, not the folder around them. |
| `"..." is in a folder; an .asciimod keeps its files at the top.` | Same: no folders in the zip. |
| `... is not allowed in an .asciimod (only manifest.json, the files it names and signature.txt).` | Take the extra file out. |
| `... is a script the manifest does not name; only the files it names (...) are allowed.` | Name it in the manifest, or remove it. |
| `The manifest names ..., which is not in it.` | Add the file, or fix its name. |
| `"..." is in it twice.` | Two files with the same name. |
| `manifest.json is not valid UTF-8 JSON: ...` | Look for a missing comma or quote, a comment, or a comma after the last item. |
| `... is not UTF-8 text.` | Save the file as UTF-8. |
| `manifest.json has a field this app does not know: "...".` | Check the spelling. Format 2 fields need `"format": 2`. |
| `manifest.json needs a "...".` | Add that field. |
| `manifest.json: "id" must be 2 to 48 lower-case letters, digits, "_" or "-", starting with a letter or digit.` | Change the id. |
| `The id "..." is kept for the mods folder's own files; it was not installed.` | Don't use `themes` or `assets`. |
| `manifest.json: network address "..." ...` | See [network addresses](manifest.md#network-addresses). |
| `... has a syntax error: ...` | Fix the typing mistake in that file. |
| `... is larger than ... KB.` | Make the file smaller. |
| `Only Verified mods may change the game's code: it names "...", but it is not signed with a trusted key. It was not installed.` | [Sign it](signing.md). |
| `It carries a signature that does not match: it was changed after it was signed, or signed by someone else. It was not installed.` | Sign it again, or delete `signature.txt` to make it unsigned. |
| `It was signed on this PC with its own signing key, which is trusted only while Developer mode is on (Recommended settings). It was not installed.` | Turn on **Developer mode**. |
| `The manifest names a data folder ("..."), which only a mod installed as a folder can have.` | Remove `data`. |

## Turning a mod on

| Message | Fix |
|---|---|
| `It is unsigned. Turn on "Allow unsigned mods" first.` | Turn it on under **Settings**. |
| `it is unsigned, and "Allow unsigned mods" is off` | The same. |
| `Its manifest says id "...", but it is installed as "...".` | The folder must be named like the id. |
| `Its signature does not match: it was changed after it was signed, or signed with another key.` | Install a freshly signed copy. |

## While it runs

| What happens | Fix |
|---|---|
| Nothing appears | Check the mod is on, then reload the game. A newly installed mod may need a restart. |
| It was switched off after an update | The files changed. Turn it on and approve it again. |
| `... is not available to script mods; use asciiwraps.net (signed mods only).` | Use [`asciiwraps.net`](api.md#asciiwrapsnet). |
| `unsigned mods have no network access, except GET https://api.asciilands.io/v1/public/... (or api-na., api-ap.)` | Only signed mods reach other addresses. |
| `... is not one of the addresses the mod's signed manifest lists` | Add the origin to `network`. |
| `the game's public API is not at asciilands.io/api/; use https://api.asciilands.io/v1/public/...` | Use the new address. |
| `the public API takes GET requests only` | Use `GET`, with no body. |
| `at most 3 public API requests every 5 seconds that are not in the cache; try again in ... s` | Ask less often. |
| `the public API answered with a redirect, which is not followed` | Use the address the API lists. |
| `at most 8 requests at a time` | Wait for some to finish. |
| `the socket is not open` | Send from `onopen` or later. |
| `the mod's storage is full (256 KB per mod)` | Save less. |
| `a storage key is text of 1 to 128 characters` | Fix the key. |
| `the value must be JSON (not undefined or a function)` | Save plain data. |
| `this mod has no worker (manifest "worker")` | Add `worker` to the manifest. |
| `already running; reload the game to start it again` | Reload the game. |
| Typing in your panel triggers game keys | Put text boxes on the page, as in [notes](../../examples/notes/mod.js). |

## Share links

| Message | Fix |
|---|---|
| `share links are for Verified mods whose manifest declares "share"` | Only the [Verified](share-links.md) copy can use them. |
| `this mod has no link name yet (it is not in the app's list of share links, uri.json)` | Ask the maintainer for one. |
| `at most one link a second can be copied` | Wait a moment. |
| `the link would be too long (... of at most 1500 characters).` | Share less. |
| `"..." is not something this mod shares.` / `... is missing.` | `data` must hold exactly your fields. |
| `the spot is outside its region.` | Check `q`, `r`, `x` and `y`. |

## Themes and sound packs

| Message | Fix |
|---|---|
| `There is no theme.json or pack.json at its top (or inside its one top-level folder), so it is neither a theme nor a sound pack.` | Add the file, or zip the right level. |
| `This sound pack has no sounds.json or music.json at its top.` | Add one. |
| `The sound pack's sounds.json and music.json give nothing to play (see the warnings in the sound editor).` | Check the JSON and the ids. |
| `It has no usable id: ...` | Give `theme.json` or `pack.json` an `id`. |
| `... names ..., which is not in assets/theme/sounds/; that entry plays nothing.` | Put the file there, with the same spelling. |
| `custom.css: left out when the theme is applied ...` | See [what your stylesheet may load](themes.md#what-your-stylesheet-may-load). |
| `palette.json is not valid JSON, so it is ignored.` | Fix the JSON. |
| A picture doesn't change | Press **Ctrl+Shift+R**. |

Back to [the start](README.md)
