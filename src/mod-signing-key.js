'use strict';
/* The public half of the key official script mods are signed with
   (Ed25519). scriptmods.js trusts mods whose signature.txt verifies against
   it; scripts/sign-mod.js signs with the private half, which is kept outside
   the repository and is never shipped. */
module.exports = {
  PUBLIC_KEY_PEM: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAcIhQa7RDj4ei0sn513a/UDyY3Na4PtelGmPTq30ghgo=
-----END PUBLIC KEY-----
`,
};
