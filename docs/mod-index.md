# The mod index

The app learns which mods exist, and which were taken away, from two signed files in this
repository's `index/` folder. It fetches them at every launch from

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
  (`far-terrain`, `screenshot-camera`). `scripts/build-index.js` sets it from the type.
- `url` must be `https` on `github.com`, `objects.githubusercontent.com`,
  `raw.githubusercontent.com` or `release-assets.githubusercontent.com` (GitHub serves release
  assets from the last one now, by redirect). Redirects are followed by hand and every hop must be
  one of these hosts.
- `sha256` and `size` are the package's. A download that differs in either is thrown away.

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

### Signatures and sequences

Each file has a detached signature beside it (`mods.json.sig`, `removed.json.sig`): base64
Ed25519 by the same key that signs the mods (public half in `src/mod-signing-key.js`), over

    "asciiwraps-index-v1\n" + kind + "\n" + the file's exact bytes

with `kind` `mods` or `removed`, so neither file's signature passes for the other. The files are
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

Limits: 1 MB per index file, 500 mods, 128 MB per package, the mod format's own limits after
unpacking; 8 s for the index, 180 s for a package.

## What the app does

At each launch, before the bundled mods are put in the mods folder, the app loads its cached copies
of both files (checked again). A removed id is then never seeded, even when the app bundles it.
After the launcher shows, it fetches both files in the background:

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
- Mods without `autoDownload` (far-terrain, screenshot-camera) are never downloaded on their own. Configure lists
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
(far-terrain, screenshot-camera: `INDEX_ONLY` in `scripts/build.js`, which also fails the build if
either would be bundled) are not in the release; players get them from **Browse mods**. Bundled mods are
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
5. Commit and push `index/` to `main`. Players get it at their next launch.

`node scripts/build-index.js --check` checks that both files verify with the app's key and that
the packages in `dist\index-packages\` match the index. `npm run check` checks the signatures.

### Removing a mod

1. `node scripts/build-index.js --remove <id> --reason "<what the player should know>"`. It adds
   the id to `index\removed.json` with today's date, takes it out of `index\mods.json`, and signs
   both with higher sequences.
2. Delete `builtin-mods\<id>\` if it is bundled (build-index leaves a removed id out anyway).
3. Commit and push `index/`. At their next launch every player's copy is uninstalled.

A removal is meant to be for good: the app blocks the id forever. To bring a mod back, give it a
new id.
