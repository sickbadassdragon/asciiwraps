'use strict';
/* Signs a script mod and writes its .asciimod.

     npm run sign-mod -- <mod folder> [out.asciimod]
     node scripts/sign-mod.js <mod folder> [out.asciimod]

   The folder holds manifest.json and the files it names (see
   src/scriptmod-format.js: main, worker, patches, page, css); anything else
   in it is left out. The manifest is checked the way the app checks it, the
   signed message is made from the manifest and every file it names
   (asciimod-v2 for a format 2 manifest, asciimod-v1 for format 1), and the
   .asciimod (a zip: manifest.json, the files, signature.txt) is written,
   then read back and verified.

   The private key (Ed25519, PEM) is read from the file named by
   ASCIIWRAPS_MOD_KEY, else %USERPROFILE%\.asciiwraps\mod-signing-key.pem
   (scripts/mod-signing.js). It is never printed or copied anywhere. The app trusts only the public key in
   src/mod-signing-key.js (and, run from source, a test key named by
   ASCIIWRAPS_TEST_MOD_PUBKEY), so a mod signed with another key installs
   only where that key is trusted. A PC's own key (Configure > Developer >
   Copy signing key, developer mode) works here too: the mod then runs only
   on that PC, while developer mode is on there.

   scripts\ is not part of the released app. */
const fs = require('fs');
const path = require('path');
const format = require('../src/scriptmod-format.js');
const signing = require('./mod-signing.js');
const { zipEntries } = require('./zip.js');
const { PUBLIC_KEY_PEM } = require('../src/mod-signing-key.js');

function fail(message) {
  console.error('sign-mod: ' + message);
  process.exit(1);
}

async function main() {
  const [folderArg, outArg] = process.argv.slice(2);
  if (!folderArg) fail('usage: node scripts/sign-mod.js <mod folder> [out.asciimod]');
  const folder = path.resolve(folderArg);
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) fail(`${folder} is not a folder`);

  let key;
  try { key = signing.loadKey(); } catch (err) { fail(err.message); }
  const { publicPem } = key;

  let info, signature;
  try { ({ info, signature } = signing.signFolder(folder, key)); }
  catch (err) { fail(err instanceof format.ModError ? err.message : err.stack); }
  const m = info.manifest;

  const out = path.resolve(outArg || path.join(path.dirname(folder), `${m.id}-${m.version}.asciimod`));
  if (path.extname(out).toLowerCase() !== '.asciimod') fail('the output file must end in .asciimod');
  const entries = [
    { name: format.MANIFEST, data: fs.readFileSync(path.join(folder, format.MANIFEST)) },
    ...Object.entries(info.scripts).map(([name, data]) => ({ name, data })),
    { name: format.SIGNATURE, data: Buffer.from(signature + '\n') },
  ];
  zipEntries(entries, out);

  // Read back exactly the way the app reads it.
  const back = await format.readPackage(out, [publicPem]);
  if (!back.verified || back.hash !== info.hash) fail('the written file does not verify when read back');
  const official = format.verifySignature(back.message, back.signature, [PUBLIC_KEY_PEM]);
  console.log(`sign-mod: wrote ${out}`);
  console.log(`  ${m.name} ${m.version} (${m.id}) by ${m.author}`);
  console.log(`  type: ${m.type}; files: ${Object.keys(info.scripts).join(', ')}${m.changesGameCode ? ' (changes the game code)' : ''}`);
  console.log(`  network: ${m.network.length ? m.network.join(', ') : '(none)'}`);
  console.log(`  approval hash: ${back.hash}`);
  console.log(official
    ? '  signed with the official key (src/mod-signing-key.js): it shows as Verified in every build'
    : '  signed with a device key, not the official one: if this is the key from Configure > Developer > Copy signing key,\n'
      + '  it runs only on the PC that key came from, while Developer mode is on there ("Signed on this device").\n'
      + '  (A test key named by ASCIIWRAPS_TEST_MOD_PUBKEY, run from source, shows it as Verified.)');
}

main().catch(err => fail(err && err.stack || String(err)));
