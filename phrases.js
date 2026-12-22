// The line under the name: a different one each time the page opens.
// Add or change lines here. The line in index.html only shows when scripts are off.
'use strict';
(() => {
  const PHRASES = [
    'ASCIIIIIIIIIIIIIIIILANNNNDSSSSSSSSSS',
    'its like asciilands but with mods bro, u gotta check it out...',
    'mmmmm... pixels',
    { text: '我超爱 ASCIILANDS，它是最棒的，简直太赞了！', lang: 'zh-Hans' },
    'Lorem ipsum dolor Asciilands or something, right?',
    'Soundpack creator coming in 2037!',
    'Theme creator coming in 2037!',
  ];
  const line = document.querySelector('.tagline');
  if (!line) return;
  // never the same one twice in a row; some browsers refuse to remember, which is fine
  let last = -1;
  try { last = Number(sessionStorage.getItem('phrase') ?? -1); } catch { /* not remembered */ }
  const choices = PHRASES.map((_, i) => i).filter(i => i !== last);
  const pick = choices[Math.floor(Math.random() * choices.length)], phrase = PHRASES[pick];
  try { sessionStorage.setItem('phrase', pick); } catch { /* not remembered */ }
  line.textContent = phrase.text ?? phrase;
  if (phrase.lang) line.lang = phrase.lang;
})();
