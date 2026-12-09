'use strict';
/* The launcher's Uninstall button. A placeholder: the uninstaller itself
   (confirm dialog, checked targets, the .bat) replaces this file. */
const { dialog } = require('electron');

function start(parent) {
  const options = {
    type: 'info',
    title: 'Asciilands Desktop',
    message: "Uninstall isn't available yet.",
    buttons: ['OK'],
    noLink: true,
  };
  return parent && !parent.isDestroyed() ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
}

module.exports = { start };
