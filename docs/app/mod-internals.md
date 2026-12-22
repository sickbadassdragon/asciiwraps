# How mods run inside the app

For people working on the app. Mod makers want [Making mods](../making-mods/README.md).

## Where things are kept

`userData` is `%APPDATA%\Asciilands Desktop` (or `--user-data-dir=`).

| Path | What it holds |
|---|---|
| `mods\<id>\` | An installed mod: any folder there with a `manifest.json`. It sits beside the player's `custom.css`, `palette.json`, `assets\` and `themes\`. |
| `mods\mods.json` | Which mods are on and what was approved. |
| `mod-storage\<id>.json` | A mod's `asciiwraps.storage`. Not the game's `localStorage`, which the game and other mods share. |
| `share-inbox.json` | Accepted share-link items a mod hasn't taken yet. |
| `device-signing-key.json` | This PC's signing key. |

The ids `themes` and `assets` are reserved for the mods folder itself (`mod-folder.js`).

Older versions kept mods in `scriptmods\` and `scriptmods.json`. The app moves them into `mods\`
once, and removes the old folder only when every mod was copied.

Installed folders are read when the app starts (and again when Developer mode changes).

## Mods that come with the app

`builtin-mods\<id>\` are put into the mods folder at every start, before the launcher shows
(`seedBuiltins`, `mod-folder.js`):

- One that isn't there is copied in, on if its manifest says `"defaultEnabled": true`. An old
  **Game performance patches** switch that was off turns the optimizations ported from it off the
  first time (all of them except `instant-panels`), and an old **Open panels instantly** switch that
  was off turns `instant-panels` off.
- One the player hasn't changed is brought up to date with the app, keeping its on or off.
- One the player changed is left as it is, with a note in Configure.
- One the player deleted is not put back.

A bundled mod that is unchanged was approved with the app, so Configure turns it on and off
without asking. The same goes for a mod as the mod index installed it.

### System mods

`"system": true` marks a bundled mod as part of the app. It is honoured only when the mod comes
with the app, is signed with the official key, and the installed copy is exactly the bundled one.
Otherwise the flag does nothing. A system mod:

- is not listed in the launcher (mod list, counts, Browse, Logs);
- is always on, with no approval, and its game code runs also with **Enable mods** off;
- can't be switched off or deleted; a folder deleted or changed outside the app is put back at
  the next start;
- is never removed, replaced or listed by the mod index, and nothing else can be installed under
  its id;
- ships in every release (`scripts/build.js`);
- can't have `main`, `worker` or `network`, needs `patches`, `page` or `css`, and has no `offKey`.

System mods are listed openly in [game-changes.md](game-changes.md). There is one: `asciiwraps-report`, which adds
" Asciiwraps/<app version>" to the user agent in the report `/fpsreport` sends.

## The script runtime

Each mod that is on and approved gets its own isolated world in the game page
(`scriptmod-runtime.js`). Two scripts run there, one after the other: the app's prelude, then the
mod's main file wrapped as `function (asciiwraps) { ... }`. The prelude takes the bridge that
`preload.js` exposed (once), replaces the network functions, and defines `asciiwraps`. A second
injection into the same document does nothing. Its messages go to the page console with
`[asciimod <id>]` in front.

The broker (`mod-broker.js`) checks the sender of every call and that the mod runs; the mod's id
is built into its bridge. A worker's `net` and `storage` calls pass through the mod's world.

The state feed reads only what is on screen: the position readout's attribute
(`position-reader.js`, in the game's own world); the camera view and indoors, which the same
reader takes from `window.akCameraInspect`, `#camera-telescope-mask` and
`BrowserlandsInterior.state().active` and writes to `data-asciiwraps-view`; the world clock
(`#zone-clock`); `body.game-menu-open`; and the window size. Changes to the two attributes are
watched; the clock, menu and size are checked 4 times a second while a mod subscribes.

### Public API

Every `net.fetch` to the three API hosts takes the public-API route (`public-api.js`), Verified
mod or not, whatever its manifest lists. The mod's headers are replaced by
`Accept: application/json` and a URL fragment is dropped. The shared limits (8 per 10 s, 25 per
60 s over all hosts) sit under the game's own limit of 10 per 10 s and 30 a minute per address.
A refused request gets an error, never another host's answer.

## Isolation and its limits

An isolated world has its own JavaScript globals but shares the DOM. A mod can read and change the
page, create synthetic clicks and keys, and add a `<script>` element or inline handler that runs
in the game's own world. The prelude doesn't stop that. What stops data leaving is the game's
Content Security Policy and the backstop: while a script mod runs and the game page is shown, the
app cancels requests from the game window to hosts other than the game's own, Cloudflare's page
insights and Discord's sign-in (`mod-policy.js`), and shows the player any link before it opens in
the browser. Neither stops a mod from acting in the game. That is why unsigned mods need two
explicit steps, and why a mod that does any of this is not signed.

## Game code

`scriptmods.activePatches()` gives the patches of every mod whose game code runs, in mod id order;
`mods.js` puts the app's own always-on patches (`game-patches.js`, `BUILTIN_PATCHES`) first and
applies them as the scripts load. `page`, `css`, `pageOff` and the off keys go in through the
registry in `mods.js`. Every new game page starts with the `offKey`s of mods that aren't running
set in `window.__asciilandsPerfOff`.

### Data folders

`asciiwraps-theme://mod/<id>/<folder>/<file>` is served to the game page only (GET and HEAD),
only while that mod's game code runs, from the bytes read and checked at start. A file changed on
disk later is not served until the mods are read again.

One app-made file uses the same scheme:
`asciiwraps-theme://mod/far-terrain/buildings/<realm>.bin`, the players' buildings that the app
fetches from the wiki's public map feed and bakes (`far-buildings.js`, see
[BUILDINGS.md](../../builtin-mods/far-terrain/BUILDINGS.md)), with the torches likely lit. Since
far-terrain 1.7.0 the app also reads the wiki's public towns feed in the same check and keeps a
record of first-seen torches beside its cache. It is served only to far-terrain, only while the
officially signed copy's game code runs. The mod gets no network access from this: the app
chooses the host, the schedule (at most hourly) and what is sent.

## The Screenshot camera's photo channel

One channel, `asciiwraps:save-photo`, only for the `screenshot-camera` mod
([CAMERA.md](../../builtin-mods/screenshot-camera/CAMERA.md)). It is not part of the mod API.

- The preload gives the game page's main world `window.__asciiwrapsPhoto.save(bytes)`, which takes
  a `Uint8Array` of PNG bytes and nothing else. It answers `{ ok: true, name, width, height, bytes }`
  or `{ error }`.
- `photo-save.js` refuses it unless the sender is the game window's main frame on the game's
  address and screenshot-camera's officially signed game code runs.
- The bytes must be a whole PNG: signature, an `IHDR` first with a right CRC, 1 to 16384 pixels
  each way and at most 120 million in all, 8 bits a channel, RGB or RGBA, not interlaced, `IEND`
  last, at most 256 MB. One photo at a time, at most one a second.
- It writes `Pictures\Asciilands\Asciilands_<yyyy-mm-dd>_<hh-mm-ss>.png` (local time; `_2`, `_3`
  if taken; never overwritten) and answers with the file name only.
- Run from source only, `ASCIIWRAPS_PHOTO_DIR` names another folder for tests.
- The game's own scripts share the main world, so they could call it too, with the same checks.
- While the camera is up, `page.js` lists its keys in the root element's
  `data-asciiwraps-camera-keys`. The preload, whose key listener comes before the game's, keeps
  those keys (no Ctrl, Alt or Meta, not in a text field) from the page and hands each press back as
  an `asciiwraps-camera-key` event (the code in `data-asciiwraps-camera-key`). Nothing goes to the
  app.

## Share links

See [share links](../making-mods/share-links.md) for what a mod sees.

- The link's route comes from the signed `index/uri.json` ([mod-index.md](mod-index.md)). The
  owner adds one per sharing mod, and it never changes. A route the app doesn't know makes it
  fetch the list once more. A mod the index lists but the player lacks is offered with
  **Browse mods** (the index is fetched again first if the copy in use doesn't list it).
- `<data>` is base64url (no padding) of UTF-8 JSON `{"v":1,"from":"<name>","d":{...}}`, at most
  1500 characters. The app reads the sender's character name from the game page.
- The app registers `asciiwraps://` for itself at every start (not with `--user-data-dir=` or
  `ASCIIWRAPS_QUIET=1`); Uninstall removes it. It takes only an argument that is exactly
  `asciiwraps://uri/<route>/<data>` (one trailing `/` allowed).
- If the app isn't running, a link starts it in a link-only mode. Otherwise the running app
  handles it. Links that arrive while one is handled wait (at most 3).
- The inbox holds at most 50 items per mod. Items are checked against the mod's `share` again
  when taken, and go when the mod is deleted.
- A handler (`share-handler.js`) runs in a hidden page made for one run: every request cancelled
  and its proxy pointing nowhere, a page policy that allows no frames, workers or `eval`, no Node,
  files, browser storage, windows, dialogs or navigation. 5 seconds; the first 50 console lines
  go to the app's log. If it fails, the item goes to the inbox.

## Signing, the app's side

Only the public key in `src/mod-signing-key.js` is official. Run from source only,
`ASCIIWRAPS_TEST_MOD_PUBKEY` names a test key that is also trusted. The signed message is in
[the signature format](../making-mods/signing.md#the-signature-format).

**Approval** is stored as the hash of the signed message (unsigned mods have one too), with
whether the mod was Verified and which key signed it (`official`, `device` or none).

**This PC's key.** The first start makes an Ed25519 pair in `device-signing-key.json`; the private
half is encrypted with Electron's `safeStorage`, or kept as plain PEM, with a log note, where that
isn't available. **Copy signing key** puts it on the clipboard as PKCS#8 PEM from the main
process; it never reaches the launcher page. A device-signed mod is never official: bundled mods
and the mod index check only the official key, an index update never replaces it, and it never
gets a shipped approval.

**The maintainer signs** with `npm run sign-mod -- <folder> [out.asciimod]`. The key is read from
the file named by `ASCIIWRAPS_MOD_KEY`, else `%USERPROFILE%\.asciiwraps\mod-signing-key.pem`. It is
never printed or in the repository, and the leak check fails a build that holds a private key. The
script reads the file back, verifies it, and prints the approval hash and whether the key was the
official one.

`npm run sign-builtin-mods` writes each `builtin-mods\<id>\patches.json` from `patches.src.js`,
then each `signature.txt`. `npm run check` and the build fail, saying to run it, when a
`patches.json` isn't what its source makes or a signature doesn't verify.
`ASCIIWRAPS_ALLOW_UNSIGNED_BUILTINS=1` turns the signature part into a warning.
