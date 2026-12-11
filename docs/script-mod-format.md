# Script mod format

A script mod is a small add-on for Asciilands Desktop, shared as one `.asciimod` file. It runs in
the game page, apart from the game's own code, and can show its own display over the game, read
the player's own region and position, and (if it is Verified) talk to servers its manifest lists.
It can't call the game's code or reach the game's servers.

Mods must keep to the game developer's rule: no AFK resource automation and nothing that harms the
game's economy. Only mods that do are signed (see [Signing](#signing)).

A mod can also be a **game optimization** (format 2, [below](#format-2-type-and-game-code)):
small, exact changes to the game's own scripts as they load, a script and a stylesheet in the
game's page. Only Verified mods may do that.

Installed mods live in the mods folder, `%APPDATA%\Asciilands Desktop\mods\<id>\` (any folder
there holding a `manifest.json`), beside the player's own `custom.css`, `palette.json`, `assets\`
and `themes\`. Which ones are on and what the player approved is in `mods\mods.json`. (Versions
before this kept them in `scriptmods\` and `scriptmods.json`; the app moves them into `mods\` once,
and removes the old folder only when every mod was copied.) The ids `themes` and `assets` are
kept for the mods folder's own use.

The mods that come with the app (the game optimizations, `builtin-mods\` in the source) are put
into the mods folder when the app starts, before the launcher shows:

- one that isn't there is copied in, on if its manifest says `"defaultEnabled": true` (an old
  **Game performance patches** switch from earlier versions that was off turns every optimization
  but `instant-panels` off the first time, an old **Open panels instantly** switch that was off
  turns `instant-panels` off);
- one the player hasn't changed is brought up to date with the app, keeping its on/off;
- one the player changed is left as it is, with a note in Configure;
- one the player deleted (or removed in Configure) is not put back.

## The .asciimod file

A zip with these files at its top, and nothing else:

```
manifest.json     the manifest (below)
mod.js            the main script (the manifest's "main")
worker.js         optional: the worker script (the manifest's "worker")
patches.json      format 2, optional: patches to the game's scripts ("patches")
page.js           format 2, optional: a script for the game's own page ("page")
style.css         format 2, optional: a stylesheet for the game's page ("css")
signature.txt     optional: the signature (signed mods only)
```

- No folders, and no other files. A file the manifest doesn't name is refused. At most 7
  entries; the same name twice (in any case) is refused.
- `manifest.json`: UTF-8 JSON (a BOM is allowed), at most 64 KB.
- Each file: UTF-8 text, at most 2 MB; the files together at most 4 MB.
- `signature.txt`: at most 1 KB.
- The zip itself is read with the same reader and checks as themes (no encryption, stored or
  deflate only, no zip64, no absolute names or `..`).
- The scripts are syntax-checked when the mod is installed and at every start: the main script
  as a function body, the worker as a script.

Any zip tool can make one; `npm run sign-mod` makes a signed one (below).

## manifest.json

```json
{
  "format": 1,
  "id": "where-am-i",
  "name": "Where am I",
  "version": "1.0.0",
  "author": "you",
  "description": "Shows your region and position in a corner.",
  "main": "mod.js"
}
```

| Field | Required | Rules |
|---|---|---|
| `format` | yes | The number `1`, or `2` for the fields in [Format 2](#format-2-type-and-game-code). |
| `id` | yes | 2 to 48 characters: lower-case letters, digits, `_` and `-`, starting with a letter or digit. Not a Windows device name (`con`, `prn`, `aux`, `nul`, `com0`-`com9`, `lpt0`-`lpt9`). The mod installs to `scriptmods\<id>\`. |
| `name` | yes | Text, at most 80 characters. |
| `version` | yes | Text, at most 32 characters. |
| `author` | yes | Text, at most 80 characters. |
| `description` | no | Text, at most 1000 characters. |
| `license` | no | Text, at most 80 characters. |
| `homepage` | no | Text, at most 200 characters. |
| `main` | yes (format 1) | The main script's file name: 1 to 48 letters, digits, `_` or `-`, starting with a letter or digit, then `.js`. Optional in format 2 for a mod that names `patches`, `page` or `css`. |
| `worker` | no | The worker script's file name, same rules. Must differ from `main` (also in case). |
| `network` | no | Up to 16 addresses the mod may connect to (Verified mods only). |

Text fields are trimmed and may not hold control characters (tabs and line breaks are allowed).
Any other field is refused (in format 1, so are the format 2 fields).

### Format 2: type and game code

`"format": 2` adds these fields (all covered by the signature, like every field):

| Field | Required | Rules |
|---|---|---|
| `type` | yes | One of `"Game Optimization"`, `"Interface"`, `"Utility"`, `"Other"`. Configure groups mods under these headings. A format 1 mod reads as `"Other"`. |
| `details` | no | Longer text, at most 4000 characters: what it changes. Shown under **Details** in Configure. |
| `defaultEnabled` | no | `true` or `false` (default). Only used for the mods that come with the app: whether one is on when it is first put in the mods folder. |
| `experimental` | no | `true` or `false` (default). Configure shows an **Experimental** badge. |
| `offKey` | no | The name its patched code checks in `window.__asciilandsPerfOff` (1 to 41 letters and digits, starting with a lower-case letter, not `all`), or a list of up to 8 such names, so turning it off works at once (below). Mods may share a name: it is set only while none of the mods using it runs. |
| `patches` | no | A `.json` file name: the patches (below). |
| `page` | no | A `.js` file name: a script run in the game's own page (its main world) at every load while the mod is on. |
| `pageOff` | no | Needs `page`. Text, at most 4000 characters: a short script run in the game's page when the mod is turned off while the game runs (to stop what `page` started). |
| `css` | no | A `.css` file name: a stylesheet put into the game's page while the mod is on. |
| `data` | no | Needs `patches` or `page`. The name of a folder of data files (1 to 32 lower-case letters, digits, `_` or `-`): see [Data folders](#data-folders). Only for a mod installed as a folder, never in an `.asciimod` file. |

A format 2 mod names at least one of `main`, `patches`, `page` and `css`; `worker` needs `main`.
File names follow the same rule as `main`, with their own extension (lower case).

**Only Verified mods may change the game's code.** A mod that names `patches`, `page` or `css`
must carry a signature that verifies with a trusted key ([Signing](#signing)). Any other such mod
is refused when it is installed ("Only Verified mods may change the game's code"), and an
installed one whose signature no longer matches never runs those parts, even with **Allow
unsigned mods** on.

`patches.json` is a list (1 to 64) of:

```json
{ "id": "lazy-state", "file": "game_web_app.js",
  "edits": [{ "find": "exact text in the game's script", "replace": "what goes there instead" }],
  "append": "optional text added at the end of the script" }
```

- `id`: 1 to 48 lower-case letters, digits or `-`, once per file. `file`: `"game_web_app.js"` or
  `"browserlands/<name>.js"` (letters, digits, `_`, `-`). No other fields.
- `edits`: 1 to 64, each with a `find` that isn't empty (at most 64 KB) and a `replace` (at most
  512 KB); `append` at most 512 KB.
- When the game's script loads, each patch is applied only if every one of its `find` texts occurs
  in it **exactly once**; otherwise the whole patch is left out and the script runs as the game
  sent it (the console notes `<id>: target ... not found ...; left as it is`). Patches of the
  enabled mods are applied in mod id order, each mod's in its own order.
- Patched code should check `window.__asciilandsPerfOff` before its own code, as
  `(globalThis.__asciilandsPerfOff && (globalThis.__asciilandsPerfOff.all || globalThis.__asciilandsPerfOff.<offKey>))`,
  and run the game's own code when it is set. The app sets each `<offKey>` the moment the mod is turned
  off, and on every new game page while it is off (before the game's scripts run, since the
  browser may keep a patched copy), so turning it off works without a reload. Turning a patch on
  needs a reload; Configure offers one.

Each `network` entry is an origin, written exactly the way the app writes it:

- `https://` (for `net.fetch`) or `wss://` (for `net.socket`), then the host, and a port only if
  it isn't the default: `"https://api.example.com"`, `"wss://live.example.com:8443"`.
- Lower case, no path, query or user name. A trailing `/` is allowed. `"https://api.example.com:443"`
  is refused; write `"https://api.example.com"`.
- Never the game's own servers (`asciilands.io`, `asciilands.com` or any subdomain), a local name
  (`localhost`, a name without a dot, or one ending in `.local`, `.localhost`, `.internal`,
  `.localdomain`, `.home.arpa`), or a private, loopback, link-local, shared, multicast or reserved
  IP address.

A mod that fetches and opens a socket to the same server lists both origins.

## What a mod runs with

When the game page loads, each mod that is on and approved gets its own isolated world in that
page (never the game's own world). Two scripts run there, one after the other: the app's prelude,
then the mod's main script. The main script is wrapped as the body of
`function (asciiwraps) { ... }`, so `asciiwraps` is in scope (it is also a global in the mod's
world).

- The mod's world has its own JavaScript globals: it can't see the game's variables or functions.
  It does share the page itself (`document`), see [Limits](#limits).
- It runs again on every load of the game page. Switching a mod on or off takes effect at the next
  load; the app offers to reload the game. A mod installed after the game window was opened needs
  a restart of the app.
- Errors and warnings from the prelude are logged to the page's console with
  `[asciimod <id>]` in front.

### asciiwraps

```js
asciiwraps.id        // the mod's id
asciiwraps.signed    // true when the mod is Verified
asciiwraps.state     // { get, subscribe }
asciiwraps.net       // { fetch, socket }
asciiwraps.worker    // function
asciiwraps.ui        // { panel }
```

Every object is frozen.

### asciiwraps.state

`state.get()` returns a frozen copy of:

```js
{
  inWorld: true,              // false on the title screen, while loading, with the game's big menu open, during a region crossing
  region: "explore-p19-m12",  // the game's region id (the hex at 19, -12), or null
  x: 312,                     // metres from the region's centre, east positive, whole numbers, or null
  y: -46,                     // metres from the region's centre, north positive, whole numbers, or null
  theme: "arcane"             // the id of the theme in use, or null for Original
}
```

`state.subscribe(fn)` calls `fn(copy)` whenever any of these changes, and returns a function that
unsubscribes. It is not called once at the start: call `state.get()` for that. The position is
read at most 4 times a second, and only a change of the rounded numbers counts.

This is all of the game's state a mod gets: the player's own position and region, the same as the
position readout under the minimap shows.

### asciiwraps.net (Verified mods only)

Unsigned mods get an error from every call: `unsigned mods have no network access`.

`net.fetch(url, { method, headers, body })` returns a promise of a frozen:

```js
{ status: 200, statusText: "OK", headers: { "content-type": "application/json" }, text: "...", url: "https://..." }
```

- `url`: an `https://` URL whose origin is in the manifest's `network`.
- `method`: `GET` (the default), `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE` or `OPTIONS`.
- `headers`: an object of names and text values. `Authorization` and other ordinary headers are
  kept. `Cookie`, `Host`, `Origin`, `Referer`, `Connection`, `Content-Length`, `Sec-*`,
  `Proxy-*` and the like are dropped (and logged), as is anything with a line break or over 8 KB;
  at most 50 are read.
- `body`: text, at most 1 MB. It is dropped for `GET` and `HEAD`.
- The answer's `headers` have lower-case names, several values joined with `", "`, and no
  `Set-Cookie`. `text` is the body read as UTF-8; binary answers are not supported.
- An HTTP error status (404, 500) is an ordinary answer. The promise rejects with an `Error` whose
  message says why when the request is refused or fails.
- No cookies, no cache, no referrer: each request goes out from the app, not from the page.
- Redirects are followed, at most 5, and only to origins in the manifest. A 303, or a 301/302
  after a `POST`, becomes a `GET` without a body.
- Limits: 10 MB answer, 30 seconds in all (redirects included), 8 requests at a time per mod.

`net.socket(url)` opens a WebSocket to a `wss://` URL whose origin is in the manifest, and returns
at once:

```js
const s = asciiwraps.net.socket('wss://live.example.com/feed');
s.onopen = () => s.send('hello');
s.onmessage = e => console.log(e.data, e.binary);   // binary messages arrive as base64 text, binary: true
s.onerror = e => console.warn(e.message);
s.onclose = e => console.log(e.code, e.reason);
// s.readyState: 0 connecting, 1 open, 2 closing, 3 closed
// s.url
// s.send(text): text only; throws if the socket is not open
// s.close(code, reason): code 1000 or 3000-4999 (anything else becomes 1000), reason up to 120 characters
```

- A refused or failed connection calls `onerror`, then `onclose` with code 1006.
- At most 4 sockets per mod, and 1 MB per message either way; a larger incoming message closes
  the socket (code 1009).
- Sockets are closed when the game page reloads or navigates away.

### asciiwraps.worker()

Starts the manifest's `worker` script as a Web Worker named `asciimod-<id>` and returns the
`Worker`. Throws if the manifest has no `worker`. Talk to it with `postMessage` and `onmessage` as
usual. Each call starts a new one.

Inside the worker, the same network functions are taken away, and `asciiwraps` is:

```js
{ worker: true, net: { fetch, socket } }
```

`net.fetch` and `net.socket` work as above (sockets have no `url` there); their requests go
through the mod's world, so the same rules apply. There is no `state` or `ui` in the worker: send
what it needs from the main script.

### asciiwraps.ui.panel()

Adds a new element to the page for the mod's own display and returns its closed `ShadowRoot`.
The element (`<div data-asciimod="<id>">` on `<html>`) is fixed at the top left, has no size and
sits above the game (`z-index` 2147483000), so give what you put in it its own position, for
example `position: fixed; right: 12px; top: 12px`. Styles inside the shadow root don't touch the
game's, and the game's don't touch them. Each call makes a new panel.

### What is blocked

In the mod's world these throw a `TypeError`: `fetch`, `XMLHttpRequest`, `WebSocket`,
`WebSocketStream`, `EventSource`, `Worker`, `SharedWorker`, `RTCPeerConnection`,
`webkitRTCPeerConnection`, `WebTransport`, `importScripts`, `window.open`, `navigator.sendBeacon`,
`navigator.serviceWorker.register`, `Cache.prototype.add` and `addAll`. The `contentWindow`,
`contentDocument` and `getSVGDocument` of frames, objects and embeds give `null`. The worker loses
the same network functions.

While any script mod is running, the app also:

- cancels every request the game window makes to a host other than the game's own, Cloudflare's
  page insights and Discord's sign-in, so an `<img src>` or similar can't send data elsewhere;
- shows the player any link the page opens in the browser before it opens.

### Data folders

A format 2 mod that changes the game's code may name a folder of data files its page script reads:
pre-made tables, terrain tiles and the like, never run as code (`"data": "tiles"`, for the folder
`tiles/` beside `manifest.json`).

- Only mods installed as a folder (the mods that come with the app) can have one; an `.asciimod`
  file has no folders, and a manifest naming one is refused there.
- Files only, no folders below it. Names: a letter or digit, then letters, digits, `_` or `-` (at
  most 64), with one extension. At most 1024 files, each at most 4 MB, 64 MB together.
- Every file is covered by the signature (below), and only a Verified mod may change the game's
  code, so only a Verified mod has a data folder that is used.
- The game's page reads a file at `asciiwraps-theme://mod/<id>/<folder>/<file>` (`fetch`, from the
  page or a worker it starts). The app serves it only while that mod's game code runs (on,
  approved, Verified), only to the game's page, and from the bytes it read and checked at start:
  a file changed on disk later is not served until the app reads the mods again.
- One app-made file, not a data folder file: `asciiwraps-theme://mod/far-terrain/buildings/<realm>.bin`
  is the players' buildings that the app itself fetches from the wiki's public map feed and bakes
  (`src/far-buildings.js`; see `builtin-mods/far-terrain/BUILDINGS.md`), with the torches likely lit
  (since far-terrain 1.7.0: the app also fetches the wiki's public towns feed in the same check and
  keeps a record of first-seen torches beside its cache; the route is unchanged), served on the same terms
  (game page, only while far-terrain's game code runs) and only for that mod. Mods get no network
  access from this: the app chooses the host, the schedule (at most hourly) and what is sent.

### Photos (far-terrain's camera)

One app channel, `asciiwraps:save-photo`, for far-terrain's camera (since far-terrain 1.9.0; see
`builtin-mods/far-terrain/CAMERA.md`). It is not part of the mod API: no other mod can use it.

- On the game page only, the app's preload gives the page's main world (where a format 2 `page`
  script runs) `window.__asciiwrapsPhoto.save(bytes)`: a `Uint8Array` of PNG bytes, nothing else
  (no path, name, folder or format). It answers `{ ok: true, name, width, height, bytes }` or
  `{ error }`.
- The app (`src/photo-save.js`) refuses it unless the sender is the game window's own page (its
  main frame, on the game's address) and far-terrain's game code runs (on, approved, Verified);
  the bytes must be a whole PNG: the signature, an `IHDR` first with a right CRC, 1 to 16384
  pixels each way and at most 120 million in all, 8 bits a channel, RGB or RGBA, not interlaced,
  and an `IEND` last; at most 256 MB. One photo at a time and at most one a second.
- It writes `Pictures\Asciilands\Asciilands_<yyyy-mm-dd>_<hh-mm-ss>.png` (local time; `_2`, `_3`
  ... if that name is taken; never overwritten), making the folder if needed, and answers with the
  file name only, never a path. Nothing about the player goes into the name.
- Run from source (never in a packaged app), `ASCIIWRAPS_PHOTO_DIR` names another folder, for
  test runs.
- Since the page's main world is shared with the game's own scripts, the game's code could call it
  too: it would get the same checks, the same folder and names, PNGs only.

## Limits

An isolated world has its own JavaScript globals but shares the page's DOM with the game. A mod
can therefore read and change what the page shows, create synthetic clicks and key events, and
put a `<script>` element or an inline event handler into the page, which then runs in the game's
own world with the game's own functions. The app's prelude doesn't stop that; the backstop only
stops data leaving to new hosts. That is why unsigned mods need two explicit steps and a warning,
and why Verified mods must not do any of it: a mod that acts in the game for the player, or reaches
into the game's world, is not signed.

## Signing

A mod is **Verified** when `signature.txt` holds a valid Ed25519 signature by the maintainer's key.
Only the public key in `src/mod-signing-key.js` is trusted (and, run from source only, a test key
named by `ASCIIWRAPS_TEST_MOD_PUBKEY`). A mod signed with any other key installs nowhere else.

The signed message is the UTF-8 text:

```
asciimod-v1                                   (asciimod-v2 for a format 2 manifest)
<sha256 of the canonical manifest JSON>
<file name>\t<sha256 of the file's bytes>
...
```

- Each line ends in `\n`, the last one included. Hashes are lower-case hex.
- The canonical manifest JSON is `manifest.json` as written, with the keys of every object sorted
  (by UTF-16 code unit) and no whitespace; arrays keep their order, strings and numbers are written
  as `JSON.stringify` writes them. So the whole manifest is covered, the `network` list included.
- One line per file the manifest names (`main`, `worker`, `patches`, `page`, `css`, whichever it
  has), sorted by file name. So in format 2 every file is covered, `patches.json` included.
- With a data folder (`"data": "tiles"`), also one line per file in it, named `tiles/<file>`,
  sorted with the others. A file added to, changed in or taken from the folder breaks the signature.

`signature.txt` is the 64-byte signature in base64 (88 characters, ending in `==`); surrounding
whitespace is ignored.

The maintainer signs with:

```
npm run sign-mod -- <mod folder> [out.asciimod]
```

The folder holds `manifest.json` and the files it names; anything else in it is left out. The
manifest is checked the way the app checks it, the file is written (by default beside the folder,
as `<id>-<version>.asciimod`), read back and verified. The private key (Ed25519, PEM) is read from
the file named by `ASCIIWRAPS_MOD_KEY`, else `%USERPROFILE%\.asciiwraps\mod-signing-key.pem`; it is
never printed, never in the repository, and the leak check fails a build that holds any private
key. The script prints the approval hash and whether the key was the official one.

The mods that come with the app are signed the same way, in place: `npm run sign-builtin-mods`
writes each `builtin-mods\<id>\patches.json` from its readable `patches.src.js`, then each
`signature.txt`. `npm run check` (and the build) fail when a bundled mod's `patches.json` isn't
what its source makes or its signature doesn't verify with the app's key, with "run npm run
sign-builtin-mods". While they aren't signed yet, `ASCIIWRAPS_ALLOW_UNSIGNED_BUILTINS=1` turns the
signature part into a warning.

The app checks the signature when the mod is installed and at every start. A file whose signature
doesn't match is refused (it is not treated as unsigned). An installed mod whose signature stops
matching is switched off, with the reason shown in Configure.

## Unsigned mods

A mod without `signature.txt` is **Unsigned**: nobody has checked it.

- It can be installed, but runs only after the player turns on **Allow unsigned mods** in
  Configure and then approves the mod itself; both steps warn that it can read and change the
  page and could click or type in the game.
- It never gets network access. A `network` list in its manifest is shown as ignored.
- Removing the signature from a Verified mod makes it Unsigned, and its earlier approval no longer
  counts.

## Approval

Turning a mod on always shows what it can do (the state feed, its display, a worker, the addresses
it can connect to, changing the game's code) and asks. A mod that came with the app, unchanged, was
approved with the app: Configure turns it on and off without asking. The approval is stored as the hash of the signed message (above;
unsigned mods have one too) together with whether the mod was Verified. If anything changes (the
manifest, a script, or the signature's presence), the mod is off until it is approved again.
Installing a changed copy over an approved one switches it off.

Installing never turns a mod on. Configure lists the mods grouped by type (Game Optimization
first), each with its type, its Verified or Unsigned badge, **Experimental** and **Built in** where
they apply, its description and **Details**, what it can do ("Changes the game's code" for patch
mods), and **Remove**.

## Example

`manifest.json`:

```json
{
  "format": 1,
  "id": "where-am-i",
  "name": "Where am I",
  "version": "1.0.0",
  "author": "you",
  "description": "Shows your region and position in the top right corner.",
  "main": "mod.js"
}
```

`mod.js`:

```js
const root = asciiwraps.ui.panel();
const line = document.createElement('div');
line.style.cssText = 'position: fixed; right: 12px; top: 12px; padding: 2px 6px;'
  + ' font: 12px monospace; color: #e8e8e8; background: rgba(0, 0, 0, 0.6);';
root.appendChild(line);

function show(s) {
  line.textContent = s.inWorld ? `${s.region}  x ${s.x}  y ${s.y}` : '';
  line.style.display = s.inWorld ? '' : 'none';
}
show(asciiwraps.state.get());
asciiwraps.state.subscribe(show);
```

Zip the two files (at the top of the zip, no folder) and rename it `where-am-i.asciimod`, then drop
it onto the game window or use **Add files...** in Configure. Unsigned, it needs **Allow unsigned
mods** first.
