# The manifest and the .asciimod file

Every script mod has a `manifest.json`. It is JSON: names and values inside `{ }`. JSON allows no
comments and no comma after the last item.

A smallest example:

```json
{
  "format": 1,
  "id": "where-am-i",
  "name": "Where am I",
  "version": "1.0.0",
  "author": "you",
  "main": "mod.js"
}
```

## Fields for every mod

| Field | Needed? | Rules |
|---|---|---|
| `format` | Yes | The number `1`, or `2` for [the extra fields](#format-2). |
| `id` | Yes | 2 to 48 lower-case letters, digits, `_` or `-`, starting with a letter or digit. Not `themes` or `assets`, and not a Windows device name (`con`, `prn`, `aux`, `nul`, `com0` to `com9`, `lpt0` to `lpt9`). |
| `name` | Yes | Up to 80 characters. |
| `version` | Yes | Up to 32 characters. |
| `author` | Yes | Up to 80 characters. |
| `description` | No | Up to 1000 characters. |
| `license` | No | Up to 80 characters. |
| `homepage` | No | Up to 200 characters. |
| `main` | Yes in format 1 | Your main script, a `.js` file. |
| `worker` | No | A second script, a `.js` file. Needs `main`, and must have a different name. See [workers](api.md#asciiwrapsworker). |
| `network` | No | Up to 16 [addresses](#network-addresses). Only Verified mods can use them. |
| `share` | No | What players can [send by link](share-links.md). Verified mods only. |

Text is trimmed. It may hold tabs and line breaks, but no other control characters. A field the
app doesn't know is refused. In format 1, the format 2 fields are refused too.

**File names** are 1 to 48 letters, digits, `_` or `-`, starting with a letter or digit, then the
ending in lower case (`.js`, `.json` or `.css`). No Windows device names.

## Format 2

`"format": 2` allows these fields as well.

| Field | Needed? | Rules |
|---|---|---|
| `type` | Yes | `"Game Optimization"`, `"Interface"`, `"Utility"` or `"Other"`. The mod list is grouped by it. A format 1 mod counts as `"Other"`. |
| `details` | No | Up to 4000 characters. Shown under **Details**. |
| `experimental` | No | `true` or `false`. Shows an **Experimental** badge. |
| `defaultEnabled` | No | `true` or `false`. Only used for mods that come with the app. |
| `patches` | No | A `.json` file of [changes to the game's scripts](game-code.md#patches). |
| `page` | No | A `.js` file that runs in [the game's own page](game-code.md#page-css-and-pageoff). |
| `pageOff` | No | A short script (text, up to 4000 characters) run when the mod is switched off. Needs `page`. |
| `css` | No | A `.css` file added to the game's page. |
| `offKey` | No | The name your patched code checks to see it is [switched off](game-code.md#switching-off-offkey). 1 to 41 letters and digits, starting with a lower-case letter, not `all`. Or a list of up to 8 different names. |
| `data` | No | A folder of [data files](game-code.md#data-folders). Needs `patches`, `page` or `css`. Not possible in a `.asciimod` file. |
| `system` | No | Only for parts of the app itself. It does nothing in your mod. |

A format 2 mod names at least one of `main`, `patches`, `page` and `css`. A mod that names
`patches`, `page` or `css` must be [signed](signing.md).

```json
{
  "format": 2,
  "id": "clock-highlight",
  "name": "Clock highlight",
  "version": "1.0.0",
  "author": "you",
  "type": "Interface",
  "description": "Makes the world clock easier to read.",
  "offKey": "clockHighlight",
  "page": "page.js",
  "pageOff": "window.__clockHighlight && window.__clockHighlight.stop();",
  "css": "style.css"
}
```

## Network addresses

Each entry in `network` is an **origin**: the start of a web address, with nothing after the host.

```json
{
  "format": 1,
  "id": "town-board",
  "name": "Town board",
  "version": "1.0.0",
  "author": "you",
  "main": "mod.js",
  "network": ["https://api.example.com", "wss://live.example.com:8443"]
}
```

- It starts with `https://` (for `net.fetch`) or `wss://` (for `net.socket`). List both if you use
  both.
- Lower case. No path, query or user name. A `/` at the end is allowed.
- A port only if it isn't the normal one. Write `https://api.example.com`, not
  `https://api.example.com:443`.
- At most 200 characters.
- Not the game's own servers (`asciilands.io`, `asciilands.com` or any address under them). The
  [public API](api.md#the-games-public-api) needs no entry.
- Not a local or private address: `localhost`, a name without a dot, names ending in `.local`,
  `.localhost`, `.internal`, `.localdomain` or `.home.arpa`, or a private or reserved IP address.

## The .asciimod file

A `.asciimod` is a zip with these files **at its top**:

| File | What it is |
|---|---|
| `manifest.json` | Always. |
| The files the manifest names | `main`, `worker`, `patches`, `page`, `css`, `share.handler`. |
| `signature.txt` | Only in [signed](signing.md) mods. |

Limits:

- No folders, and no other files. A file the manifest doesn't name is refused. So leave your
  notes and pictures out.
- At most 8 files. No name twice, even with different capitals.
- `manifest.json`: at most 64 KB, UTF-8.
- Each other file: UTF-8 text, at most 2 MB. Together at most 4 MB.
- `signature.txt`: at most 1 KB.
- A normal zip: no password, "stored" or "deflate" compression, not zip64.

The app checks the scripts for syntax mistakes when you install the mod and at every start.
`main` is read as the body of a function, the others as ordinary scripts.

Next: [What a mod can use](api.md)
