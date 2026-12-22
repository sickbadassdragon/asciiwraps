# Changing the game's code

A format 2 mod can change the game itself: edit the game's scripts as they load, and add a script
and a stylesheet to the game's page. This is powerful, and it can break with any game update.

> [!WARNING]
> Only [signed](signing.md) mods may do this: Verified ones, or ones signed with your own PC's key
> for testing. Anything else that names `patches`, `page` or `css` is not installed.

Your changes must only affect what the player's own computer does. Keep to the
[house rules](README.md#the-house-rules).

The parts, all optional (name at least one of `main`, `patches`, `page`, `css`):

| Part | What it does |
|---|---|
| `patches` | Replaces exact pieces of the game's script text. |
| `page` | A script in the game's page, with the game's own variables and functions in reach. |
| `css` | A stylesheet for the game's page. |
| `main` | A normal mod script, in its own world. See [the API](api.md). |

A working example with `page` and `css` is [clock-highlight](../../examples/clock-highlight/manifest.json).
For patches, read the mods in [builtin-mods](../../builtin-mods/) in the source.

## Patches

`patches` names a `.json` file with a list of patches:

```json
[
  {
    "id": "shorter-toast",
    "file": "game_web_app.js",
    "edits": [
      { "find": "exact text copied from the game's script", "replace": "what goes there instead" }
    ],
    "append": "// optional text added at the end of the script"
  }
]
```

| Field | Rules |
|---|---|
| `id` | 1 to 48 lower-case letters, digits or `-`. Each once in the file. |
| `file` | `game_web_app.js`, or `browserlands/<name>.js`. |
| `edits` | 1 to 64. Each has a `find` (not empty, at most 64 KB) and a `replace` (at most 512 KB). |
| `append` | Optional, at most 512 KB. |

At most 64 patches, and no other fields.

When the game's script loads:

1. A patch is applied only if **every** `find` in it appears **exactly once**.
2. If not, the whole patch is skipped. That script runs as the game sent it, and the app notes
   `<id>: target ... not found in <file>; left as it is` (or `found 2 times`).
3. Patches run in order: the app's own first, then mods in order of their id, then each mod's
   patches in the order of its file.

### Patches that survive game updates

- Make `find` short, but long enough to appear only once.
- Start and end it at something meaningful: a function's name, a condition, a call.
- Change as little as you can. Put your own code in `page` or `append` and call it from a one-line
  replacement.
- Split unrelated changes into separate patches, so one failing doesn't stop the others.
- Put edits that need each other in the **same** patch, so they are all applied or none.
- After each game update, check the app's notes for "left as it is". The notes are printed by
  the app itself. To see them, start it from Command Prompt and send its output to a file:

  ```bat
  "C:\path\to\Asciilands Desktop.exe" > "%USERPROFILE%\Desktop\app-log.txt" 2>&1
  ```

  Look for lines starting `game patches:`.

## page, css and pageOff

`page` runs in the game's own page each time it loads, while your mod is on. It can run again if
the player switches the mod back on, so make it safe to run twice.

```js
(() => {
  if (window.__myTag) return;              // already there
  const tag = document.createElement('div');
  tag.textContent = 'My mod is on';
  tag.style.cssText = 'position: fixed; left: 8px; bottom: 8px; color: white;';
  document.body.appendChild(tag);
  window.__myTag = { stop() { tag.remove(); delete window.__myTag; } };
})();
```

`pageOff` is a short script, written in the manifest, that runs when the mod is switched off
while the game is open. Use it to undo what `page` did:
`"pageOff": "window.__myTag && window.__myTag.stop();"`.

`css` is added while the mod is on and removed when it is switched off. Rules may need
`!important` to win over the game's.

## Switching off: offKey

A patch can't be taken out of a running game. So your patched code asks first: am I switched off?
Give your mod an `offKey`, such as `"shorterToast"`, and put this check before your own code:

```js
const off = globalThis.__asciilandsPerfOff;
if (off && (off.all || off.shorterToast)) {
  // switched off: do exactly what the game's own code did
} else {
  // your code
}
```

The app sets the name the moment the mod is switched off, and on every new game page while it is
off. So switching off works without a reload. Switching on a patch needs a reload, and the app
offers one. Two mods may use the same name: it is set only while none of them is running.

## Data folders

A mod can name a folder of data files (tables, map tiles and the like) with `"data": "tiles"`.
The files are never run as code.

> [!NOTE]
> A `.asciimod` file can't hold folders, so you can't share a mod with data this way. Only a mod
> installed as a folder can have one, such as the mods that come with the app.

- The folder name is 1 to 32 lower-case letters, digits, `_` or `-`.
- Files only, no folders inside. A name is a letter or digit, then letters, digits, `_` or `-`
  (at most 64), with an optional ending of up to 8 letters or digits.
- At most 1024 files, 4 MB each, 64 MB together.
- Every file is part of the signature.

The game's page reads a file from `asciiwraps-theme://mod/<mod id>/<folder>/<file>`, with `fetch`,
while the mod is running.

## When the game updates

Format 1 mods only use `asciiwraps`, so they keep working. A patch whose text changed is skipped
and needs a new version of your mod. `page` and `css` that rely on the game's names or elements
can also stop working, so test them after updates.

Next: [Signing](signing.md)
