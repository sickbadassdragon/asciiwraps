# What a mod can use

Your mod runs in its own **isolated world**: it has its own JavaScript variables, so it can't see
the game's variables or call its functions. It does share the page (`document`), so it can add
things to the screen.

It starts each time the game page loads, if it is switched on and approved. Your main file runs
as the body of a function that receives `asciiwraps`.

| On `asciiwraps` | What it is |
|---|---|
| [`state`](#asciiwrapsstate) | What is on screen: position, time, camera and so on |
| [`storage`](#asciiwrapsstorage) | Your mod's saved data |
| [`net`](#asciiwrapsnet) | The game's public API, and your own server |
| [`worker()`](#asciiwrapsworker) | A second script for heavy work |
| [`ui.panel()`](#asciiwrapsuipanel) | Your own layer on the screen |
| [`share`](share-links.md) | Share links |
| [`id`, `signed`](#asciiwrapsid-and-asciiwrapssigned) | About your mod |

These objects are frozen: you can't change them.

A **promise** is an answer that comes later. Where a function below returns one, use `await`
inside an `async` function, or `.then()`, and catch errors.

## asciiwraps.state

`state.get()` returns a copy of the state now.

| Value | Meaning |
|---|---|
| `inWorld` | `false` on the title screen, while loading, with the game's big menu open, and while crossing to another region. |
| `region` | The region's id, such as `explore-p20-m11`, or `null`. It is a place in the hex map: q 20, r -11 (`p` is plus, `m` is minus). |
| `x`, `y` | Whole metres from the middle of the region, east and north, or `null`. |
| `realm` | `"eu"`, `"na"`, `"ap"` (Europe, North America, Asia Pacific), or `null` before the game is ready. |
| `theme` | The id of the theme in use, or `null` for the original look. |
| `worldTime` | The world clock, such as `"14:05"`, or `null` while it is hidden. |
| `dayPeriod` | `"Dawn"`, `"Day"`, `"Dusk"`, `"Night"` or `null`. |
| `camera` | `"play"`, `"telescope"`, `"freecam"` or `null`. |
| `indoors` | `true` while the game shows the inside of the building you are in. `false` if the interior view is off. |
| `menuOpen` | The game's big menu is open. |
| `viewport` | `{ width, height }` of the game window in CSS pixels. |

`state.subscribe(fn)` calls `fn(state)` when something changes, at most about 4 times a second.
It does not call `fn` at the start. It returns a function that stops it.

```js
const stop = asciiwraps.state.subscribe(s => {
  console.log('[my-mod]', s.dayPeriod, s.worldTime);
});
// later:
stop();
```

This is all of the game a mod can read, and all of it is on your screen already. There is nothing
about other players, and no health, inventory, chat or stats.

## asciiwraps.storage

Saved data for your mod only. Every mod has it, signed or not.

| Call | What it gives |
|---|---|
| `await storage.set(key, value)` | Saves any value JSON can hold. |
| `await storage.get(key)` | A copy of the value, or `undefined`. |
| `await storage.remove(key)` | Deletes one. |
| `await storage.keys()` | The list of keys. |
| `await storage.clear()` | Deletes all. |

```js
async function example() {
  await asciiwraps.storage.set('pins', [{ name: 'Old mill' }]);
  const pins = await asciiwraps.storage.get('pins');
  console.log('[my-mod]', pins.length, await asciiwraps.storage.keys());
}
example().catch(error => console.warn('[my-mod]', error.message));
```

- A key is text of 1 to 128 characters.
- A value can't be `undefined` or a function.
- At most 256 KB for the whole mod. A `set` past that fails.
- Saved to disk at most once a second, so saving often is fine.
- Kept when your mod is switched off or updated. Deleted when the mod is deleted.

## asciiwraps.net

The normal ways to reach the internet are [blocked](#what-is-blocked). Use `net` instead.

### The game's public API

Every mod may read it, signed or not.

```js
async function example() {
  const answer = await asciiwraps.net.fetch('https://api.asciilands.io/v1/public/towns');
  console.log('[my-mod]', answer.status, answer.cached, JSON.parse(answer.text));
}
example().catch(error => console.warn('[my-mod]', error.message));
```

| Host | Realm |
|---|---|
| `api.asciilands.io` | Europe |
| `api-na.asciilands.io` | North America |
| `api-ap.asciilands.io` | Asia Pacific |

The game lists its endpoints at https://asciilands.io/api.

The rules:

- Only `https://`, one of those three hosts, and a path under `/v1/public/`. No port, user name,
  `..`, backslash, `%2f`, `%5c` or `%2e`. The address is at most 2048 characters.
- The old address `https://asciilands.io/api/...` is refused. The error names the right one.
- `GET` only, with no body. Your headers are not sent. No cookies, so you are never the logged-in
  player.
- Redirects are not followed. Answers up to 2 MB. At most 30 seconds.
- `net.socket` can't be used on these hosts, and you can't list them in `network`.
- Every other address on these hosts, or under `/api/` on the game's website, is refused, even
  for Verified mods.

Be kind to the game's server:

- All mods share a **cache**. An answer is kept for as long as the API says, but at least 15 and
  at most 60 seconds (15 if it says nothing). Asking again in that time costs nothing, and
  `answer.cached` is `true`. Two mods asking at the same moment share one request. The same path
  on two hosts is two different answers.
- Your mod may send **3 requests in 5 seconds** that are not in the cache.
- All mods together: **8 in 10 seconds** and **25 in a minute**.
- If the API answers "too many requests" (429), no mod can ask that host for 10 seconds, or as
  long as the API says (at most a minute).

> [!TIP]
> Ask for each address at most once a minute. Use the same address as other mods when you can,
> with the query in the same order, so you share the cache.

### Your own server (Verified mods)

List the address in [`network`](manifest.md#network-addresses). Then:

```js
async function example() {
  const answer = await asciiwraps.net.fetch('https://api.example.com/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'hello' }),
  });
  console.log('[my-mod]', answer.status, answer.text);
}
example().catch(error => console.warn('[my-mod]', error.message));
```

The answer is `{ status, statusText, headers, text, url, cached }`. An error status such as 404 is
a normal answer. The promise fails only when the request is refused or can't be made.

| Thing | Rule |
|---|---|
| `method` | `GET` (normal), `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`. |
| `body` | Text, at most 1 MB. Dropped for `GET` and `HEAD`. |
| `headers` | `Authorization` and other normal headers are sent. `Cookie`, `Host`, `Origin`, `Referer`, `Connection`, `Content-Length`, `Sec-`, `Proxy-` and similar ones are dropped, as is a value with a line break or over 8 KB. At most 50. |
| Answer | Text only (read as UTF-8), at most 10 MB. Header names are lower case. No `Set-Cookie`. |
| Redirects | At most 5, only to addresses in `network`. A 303 (or 301 or 302 after `POST`) becomes a `GET`. |
| Limits | 30 seconds, and 8 requests at a time. |

The request is sent by the app, not by the page. No cookies, cache or referrer.

A **socket** is a connection that stays open both ways. It needs a `wss://` entry in `network`.

```js
const socket = asciiwraps.net.socket('wss://live.example.com/feed');
socket.onopen = () => socket.send('hello');
socket.onmessage = event => console.log('[my-mod]', event.data, event.binary);
socket.onerror = event => console.warn('[my-mod]', event.message);
socket.onclose = event => console.log('[my-mod] closed', event.code, event.reason);
```

| Part | Meaning |
|---|---|
| `readyState` | 0 connecting, 1 open, 2 closing, 3 closed. |
| `url` | The address (not in a worker). |
| `send(text)` | Text only. Fails if the socket is not open. |
| `close(code, reason)` | `code` is 1000 or 3000 to 4999 (others become 1000). `reason` up to 120 characters. |

A failed connection calls `onerror`, then `onclose` with code 1006. Binary messages arrive as
base64 text with `binary: true`. At most 4 sockets and 1 MB per message; a bigger incoming message
closes the socket (code 1009). Sockets close when the game page reloads or leaves.

## asciiwraps.worker()

A **worker** is a second script that runs alongside, so long calculations don't slow the game.
Name its file in `"worker"` in the manifest. `asciiwraps.worker()` starts it and returns a normal
Web Worker. Each call starts a new one.

```js
// mod.js
const worker = asciiwraps.worker();
worker.onmessage = event => console.log('[my-mod] the answer is', event.data);
worker.postMessage([1, 2, 3]);
```

```js
// worker.js
onmessage = event => {
  postMessage(event.data.reduce((sum, n) => sum + n, 0));
};
```

In the worker, `asciiwraps` has only `worker` (which is `true`), `net` and `storage`. It has no
`state` or `ui`, so send what it needs from the main script. `net` and `storage` follow the same
rules and use the same data. Full example: [walk-meter](../../examples/walk-meter/worker.js).

## asciiwraps.ui.panel()

Gives you a new, empty layer over the game. It returns a **shadow root**: a box of page elements
whose styles don't mix with the game's.

```js
const root = asciiwraps.ui.panel();
const label = document.createElement('div');
label.textContent = 'Hello';
label.style.cssText = 'position: fixed; left: 12px; top: 12px; color: white;';
root.appendChild(label);
```

- The layer sits at the top left, has no size and is above the game. Give what you put in it its
  own `position: fixed` place.
- Each call makes a new one.
- The game can't tell that a text box inside a panel is a text box, so typing there also presses
  game keys. Put text boxes straight on the page, as the [notes example](../../examples/notes/mod.js)
  does.
- Stop clicks and key presses on your buttons from reaching the game with `stopPropagation()`.

> [!WARNING]
> Show other people's text (share links, servers, the public API) with `textContent`, never
> `innerHTML`.

## asciiwraps.id and asciiwraps.signed

`id` is your mod's id. `signed` is `true` for a Verified mod, or one signed on this PC.

```js
console.log(`[${asciiwraps.id}]`, asciiwraps.signed ? 'signed' : 'unsigned');
```

## What is blocked

Calling these fails with `... is not available to script mods; use asciiwraps.net (signed mods only).`

`fetch`, `XMLHttpRequest`, `WebSocket`, `WebSocketStream`, `EventSource`, `Worker`,
`SharedWorker`, `RTCPeerConnection`, `webkitRTCPeerConnection`, `WebTransport`, `importScripts`,
`window.open`, `navigator.sendBeacon`, `navigator.serviceWorker.register`, `Cache.add` and
`Cache.addAll`.

Frames, objects and embeds give `null` for `contentWindow`, `contentDocument` and
`getSVGDocument`. A worker has the same network functions taken away.

While a script mod is running, the app also stops the game window from loading anything from other
websites (so an image address can't send data away), and shows you a link before the page opens it
in your browser.

**Why?** So a player knows where their data can go: nowhere, except the public API and the
addresses a Verified mod lists and the player approved.

A mod can still change what the page shows and create fake clicks and key presses. That is why
unsigned mods need the player's approval, and why a mod that acts in the game for the player is
never signed.

Next: [Share links](share-links.md)
