// Fetches one endpoint of the game's public API and logs the start of the answer.
// Use api-na.asciilands.io or api-ap.asciilands.io for the other regions.
asciiwraps.net.fetch('https://api.asciilands.io/v1/public/towns')
  .then(r => console.log('[public-api-fetch]', r.status, r.text.slice(0, 300)))
  .catch(err => console.warn('[public-api-fetch]', err.message));
