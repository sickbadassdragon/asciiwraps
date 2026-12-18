'use strict';
/* The public half of the official signing key (Ed25519): the same key the
   modloader line's lists and official mods are signed with. update.js
   trusts the update list (index/stable.json) only when its signature
   verifies against it. The other half is kept outside the repository and is
   never shipped (scripts/build-update-index.js reads it to sign the list). */
module.exports = {
  PUBLIC_KEY_PEM: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAcIhQa7RDj4ei0sn513a/UDyY3Na4PtelGmPTq30ghgo=
-----END PUBLIC KEY-----
`,
};
