# The mod index

The app learns which mods exist, which were taken away, and which mod each share link goes to,
from three signed files in this repository's `index/` folder. It fetches them at every launch from

    https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/

(`INDEX_BASE_URL` in `src/mod-index.js`, the one place it is set). The code is
`src/mod-index.js` (fetching, checking, deciding), `src/mod-folder.js` (`installFromIndex`,
`removeForIndex`, and how the bundled mods and index copies meet in `seed`) and
`src/scriptmods.js` (the app's bookkeeping). The tests are `scripts/mod-index-tests.js`.

## The files

`index/mods.json`, the mods the app can download:

```json
{
  "format": 1,
  "kind": "mods",
  "sequence": 4,
  "generated": "2026-12-13T03:56:05.689Z",
  "mods": [
    {
      "id": "gc-savings",
      "name": "Optimization Mod #21",
      "version": "2.0.0",
      "type": "Game Optimization",
      "autoDownload": true,
      "url": "https://github.com/sickbadassdragon/asciiwraps/releases/download/mods/gc-savings-2.0.0.asciimod",
      "sha256": "<64 hex digits: the package file's sha256>",
      "size": 2159
    }
  ]
}
```

- `id` is the mod's manifest id, unique in the list. It is what everything else keys on.
- `autoDownload` is `true` for the "Game Optimization" mods and `false` for the rest
  (`alchemy-notebook`, `far-terrain`, `screenshot-camera`, `waypoint-notebook`). `scripts/build-index.js` sets it from the type.
- `url` must be `https` on `github.com`, `objects.githubusercontent.com`,
  `raw.githubusercontent.com` or `release-assets.githubusercontent.com` (GitHub serves release
  assets from the last one now, by redirect). Redirects are followed by hand and every hop must be
  one of these hosts.
- `sha256` and `size` are the package's. A download that differs in either is thrown away.
- `share` (optional) is the mod's manifest `share` (what it takes by share link), copied by
  `build-index` from a manifest that has one. See [Share links](#share-links).

`index/removed.json`, the mods that were taken away:

```json
{
  "format": 1,
  "kind": "removed",
  "sequence": 2,
  "removed": [
    { "id": "some-mod", "reason": "It broke the forge after the 14 Dec client.", "date": "2026-12-14" }
  ]
}
```

`reason` (at most 300 characters) and `date` are optional; the player sees the mod's name and the
reason.

### Share links

A mod that declares `share` in its manifest
([share links](../making-mods/share-links.md)) has it copied into its entry, as
the manifest check cleaned it:

```json
"share": {
  "noun": "waypoint",
  "button": "Add waypoint",
  "fields": [
    { "key": "name", "label": "Name", "type": "text", "max": 40, "optional": false },
    { "key": "x", "label": "X", "type": "int", "min": -100000, "max": 100000, "optional": false }
  ]
}
```

It is for the share links' web page (`https://asciiwraps.com/uri/<route>/#<data>`),
which reads the signed index to show what a link holds before it opens the app. Each field has
`optional` written out, and a `text` field its `max` (200 when the manifest leaves it out). The app
checks it with the same rules as the manifest (`src/share-link.js`) and leaves out one that does not
fit (a later app's, or one on an id holding `_`); the entry and the rest of the list still count.
`build-index` only writes good ones. The app itself never uses the index's copy: a link is checked against the installed mod's own signed manifest. Older apps
ignore the field.

### uri.json: the share links' routes

`index/uri.json` says which mod a share link goes to. A link names a route, not a mod id:
`asciiwraps://uri/<route>/<data>` and `https://asciiwraps.com/uri/<route>/#<data>`.

```json
{
  "format": 1,
  "kind": "uri",
  "sequence": 3,
  "generated": "2026-12-14T06:15:08.454Z",
  "routes": { "pins": "map-pins" }
}
```

- A route is 1 to 32 lower-case letters, digits and `-`, not starting with `-`. Its value is a mod
  id, with the share links' rule (lower-case letters, digits and `-`, no `_`). At most 500 routes;
  a mod has at most one. Anything else makes the whole file invalid.
- The id is the mod's manifest `id`, which never changes (updates go by id), so a link keeps
  working across versions. A route never moves to another mod: `build-index` refuses that, since
  links already passed around would go to the new one.
- Signed, sequenced and cached exactly like the other two files (kind `uri`). The app fetches it at
  every launch with the rest; when it is missing or fails, that is only logged (the launcher's
  index status is about mods). A link whose route the copy in use does not know makes the app fetch
  it once more before it says it doesn't know the link.
- The app also ships a copy (`index/uri.json` and its `.sig` go into the release), used on a first
  run and offline: at each start it is checked like a fetched file and used when its sequence is
  higher than the cached copy's. Rebuild the app after changing routes, so new installs know them.
- A mod's `asciiwraps.share.link()` builds its links with its route, and fails when it has none.

### Signatures and sequences

Each file has a detached signature beside it (`mods.json.sig`, `removed.json.sig`, `uri.json.sig`): base64
Ed25519 by the same key that signs the mods (public half in `src/mod-signing-key.js`), over

    "asciiwraps-index-v1\n" + kind + "\n" + the file's exact bytes

with `kind` `mods`, `removed` or `uri`, so no file's signature passes for another's. The files are
marked `-text` in `.gitattributes`, so git never changes their line endings.

`sequence` only ever goes up. The app keeps the highest it accepted for each file
(`userData\mod-index\state.json`) and refuses a lower one, so an old signed copy served again (to
bring back a removed mod, or an old version) does nothing. The same sequence is accepted only with
the same bytes. A file whose signature does not verify is refused; a removed index that does not
verify is ignored completely: nothing is ever removed on unsigned data.

### Packages

A package is a zip of the mod folder as the app reads it: `manifest.json`, the files it names,
`signature.txt`, and its data folder if it has one (`tiles/...` for far-terrain). Nothing else is
allowed in it (no `patches.src.js`, no notes). A mod without a data folder is also a valid
`.asciimod` and is named `<id>-<version>.asciimod`; one with a data folder is
`<id>-<version>.zip`, which only the index installs. The app checks the size and sha256 against
the index, unpacks it (names, sizes and the file list checked first), checks the mod's own
`signature.txt` against the app's key, that its id and version are the ones listed, and then
installs it the way bundled mods are installed (into a temporary folder, then renamed into place).

Limits: 1 MB per index file, 500 mods, 500 routes, 128 MB per package, the mod format's own limits after
unpacking; 8 s for the index, 180 s for a package.

## What the app does

At each launch, before the bundled mods are put in the mods folder, the app loads its cached copies
of the files (checked again). A removed id is then never seeded, even when the app bundles it.
After the launcher shows, it fetches them in the background:

- **Removals** always apply, whatever the setting: a mod whose id is in `removed.json` is
  uninstalled, never runs, and can never be installed again: not from the index, not from an
  `.asciimod` file (Add files..., drag and drop), not as a bundled mod. The launcher names it,
  with the reason.
- Two settings in Configure themes and mods (the Settings panel), both on by default:
  - **Auto update optimizations**: every `autoDownload` mod that is not installed, not removed
    and not deleted by the player is downloaded, and installed ones (the bundled optimization mods
    included) are updated when the index lists a newer version.
  - **Auto update mods**: mods without `autoDownload` that the player downloaded are updated when
    the index lists a newer version.
  - With a setting off, its mods are neither downloaded nor updated on their own.
- **Auto update themes and sound packs** (on by default): a theme or sound pack the player has
  (the bundled themes included) is updated when `mods.json`'s optional `looks` list has a newer
  version. Nothing new is downloaded. Each `looks` entry: `kind` ("theme" or "pack"), `id`,
  `name`, `version`, `url`, `sha256`, `size`; the package is the `.theme` or `.asciisound`
  file a player could add by hand, checked against the size and sha256, then read by the app's
  installer (it must hold that theme or pack). Themes and packs have no signature of their own:
  the signed index vouches for them. Older apps ignore `looks`. `build-index` packages every
  folder in `themes\` and `sounds\` that has a version and whose licence does not say "do not
  redistribute" (so Deepwoken and Deepwoken Sounds are left out); bump the version in
  `theme.json` / `pack.json` to publish an update.
- Mods without `autoDownload` (alchemy-notebook, far-terrain, screenshot-camera, waypoint-notebook) are never downloaded on their own. Configure lists
  every index mod that is not installed under **Browse mods** (and its themes and sound packs under
  **Browse themes/soundpacks**), each with **Download**; once
  downloaded it updates like the rest.
- An update keeps the player's switch: a mod they turned off stays off. A new mod is on if its
  manifest says `defaultEnabled`. A mod from the index counts as approved in the form the index
  ships it, like a bundled one.
- A mod the player deleted (in Configure or in the folder) is remembered and not downloaded again
  on its own. **Download** brings it back.
- Only a Verified copy that is the app's own (as bundled, or as the index installed it) is updated.
  A copy the player changed or installed from their own file is left alone.
- Offline, or if GitHub does not answer in time, the app starts with what is installed and the
  cached copies, and tries again at the next launch.
- Requests carry no cookies, no referrer and nothing about the player (Node's fetch, no session).

### Bundled mods and the release

The release download bundles only the "Game Optimization" mods (`scripts/build.js`, which checks
the built archive), so they are there from the first start without a download. Other mods
(alchemy-notebook, far-terrain, screenshot-camera, waypoint-notebook: `INDEX_ONLY` in `scripts/build.js`, which also fails the build if
any would be bundled) are not in the release; players get them from **Browse mods**. Bundled mods are
still index mods: a newer version in the index replaces the bundled copy (the app keeps it until
it bundles a newer version still), and a removed id takes it out. `autoDownload` matters for a
player whose release is missing an optimization mod, for example one added to the index after
their release. Run from source, every mod in `builtin-mods\` is still seeded.

## The owner's workflow

The private key is read from `ASCIIWRAPS_MOD_KEY`, else
`%USERPROFILE%\.asciiwraps\mod-signing-key.pem` (`scripts/mod-signing.js`), as for signing
mods. It is never printed or copied.

### Publishing a new or changed mod

1. Bump `version` in the mod's `manifest.json` (the app updates by version; `build-index` refuses
   a mod whose files changed while its version did not).
2. Sign it: `npm run sign-builtin-mods`.
3. `node scripts/build-index.js` (optionally `--tag <release tag>`, default `mods`). It writes the
   packages to `dist\index-packages\`, writes `index\mods.json` with the next sequence, signs it,
   and lists the files to upload. A package that did not change keeps its address.
4. Upload the new packages as assets of the GitHub release with that tag
   (`gh release upload mods dist/index-packages/<file> ...`, or create the release first with
   `gh release create mods`). Upload before pushing: an index that points at a missing asset makes
   every player's download of that mod fail until it is there.
5. Commit and push `index/` to `modloader`. Players get it at their next launch.

`node scripts/build-index.js --check` checks that every file verifies with the app's key, that
the packages in `dist\index-packages\` match the index and that every route names a mod in
`mods.json` that declares `share`. `npm run check` checks the signatures.

### Adding a share link route

1. The mod must be in `index\mods.json` with a `share` (publish it first, as above).
2. Add `"<route>": "<mod id>"` to `index\uri-routes.json` (the hand-edited source; `{}` when there
   are none). Pick the route for good: it is in every link players pass around.
3. `node scripts/build-index.js --uri` (a full `build-index` run does it too). It writes
   `index\uri.json` with the next sequence and signs it; nothing changes when the routes did not.
   It refuses a route whose mod is not in `mods.json` or has no `share`, a mod with two routes,
   and a route that named another mod before.
4. Commit and push `index/`. Running apps learn the route at their next launch; rebuild the app so
   its own copy has it too.

Taking a route out (deleting it from `uri-routes.json`) makes every link made with it stop working.

### Removing a mod

1. `node scripts/build-index.js --remove <id> --reason "<what the player should know>"`. It adds
   the id to `index\removed.json` with today's date, takes it out of `index\mods.json` (and its
   route out of `uri-routes.json` and `uri.json`), and signs them with higher sequences.
2. Delete `builtin-mods\<id>\` if it is bundled (build-index leaves a removed id out anyway; the
   other way round, a folder deleted without `--remove`, it refuses, since players would keep the mod).
3. Commit and push `index/`. At their next launch every player's copy is uninstalled.

A removal is meant to be for good: the app blocks the id forever. To bring a mod back, give it a
new id.
