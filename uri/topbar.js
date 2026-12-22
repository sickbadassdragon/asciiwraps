// Every "Get Modloader" and "Download Modloader" link. In the HTML they go to the
// releases page or to one release; this points them at the newest release from the modloader branch (the
// "experimental" channel of the branch's own index/loader.json, which every
// loader release updates). Only a plain version number is taken from the
// file, so the link can only ever go to a release tag of this repository.
const LOADER_URL = 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/loader.json';
const TAG_URL = 'https://github.com/sickbadassdragon/asciiwraps/releases/tag/v';

const links = document.querySelectorAll(`#get-asciiwraps, a[href^="${TAG_URL}"]`);
if (links.length) {
  fetch(LOADER_URL, { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .then(j => {
      const v = j && j.kind === 'loader' && j.channels && j.channels.experimental && j.channels.experimental.version;
      if (typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v)) for (const link of links) link.href = TAG_URL + v;
    })
    .catch(() => {});                    // keep the links as they are
}
