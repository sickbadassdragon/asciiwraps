'use strict';
/* Signs a script mod and writes its .asciimod.

     npm run sign-mod -- <mod folder> [out.asciimod]
     node scripts/sign-mod.js <mod folder> [out.asciimod]

   The folder holds manifest.json and the scripts it names (see
   src/scriptmod-format.js); anything else in it is left out. The manifest is
   checked the way the app checks it, the signed message is made from the
   manifest and the scripts, and the .asciimod (a zip: manifest.json, the
   scripts, signature.txt) is written, then read back and verified.

   The private key (Ed25519, PEM) is read from the file named by
   ASCIIWRAPS_MOD_KEY, else %USERPROFILE%\.asciiwraps\mod-signing-key.pem. It is
   never printed or copied anywhere. The app trusts only the public key in
   src/mod-signing-key.js (and, run from source, a test key named by
   ASCIIWRAPS_TEST_MOD_PUBKEY), so a mod signed with another key installs
   only where that key is trusted.

   scripts\ is not part of the released app. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const format = require('../src/scriptmod-format.js');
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

  const keyFile = process.env.ASCIIWRAPS_MOD_KEY
    ? path.resolve(process.env.ASCIIWRAPS_MOD_KEY)
    : path.join(os.homedir(), '.asciiwraps', 'mod-signing-key.pem');
  let privateKey;
  try { privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile)); }
  catch (err) { fail(`could not read the private key from ${keyFile}: ${err.message}`); }
  if (privateKey.asymmetricKeyType !== 'ed25519') fail(`${keyFile} is not an Ed25519 private key`);
  const publicPem = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();

  let info;
  try { info = format.readFolder(folder, [publicPem], { withoutSignature: true }); }
  catch (err) { fail(err instanceof format.ModError ? err.message : err.stack); }
  const m = info.manifest;
  const signature = format.sign(info.message, privateKey);
  if (!format.verifySignature(info.message, signature, [publicPem])) fail('the signature did not verify (this should not happen)');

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
  console.log(`  scripts: ${Object.keys(info.scripts).join(', ')}`);
  console.log(`  network: ${m.network.length ? m.network.join(', ') : '(none)'}`);
  console.log(`  approval hash: ${back.hash}`);
  console.log(official
    ? '  signed with the official key (src/mod-signing-key.js): it shows as Verified in every build'
    : '  NOT signed with the official key: it shows as Verified only where this key is trusted (a test key, run from source)');
}

main().catch(err => fail(err && err.stack || String(err)));
