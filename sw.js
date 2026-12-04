// Rota İstanbul service worker: keeps the app and city data working offline.
// Bump CACHE when you change index.html, app.js or the icons.
const CACHE = 'rota-v41';
// The big map file (maps/istanbul.pmtiles) is NOT in this list. The app saves it in its own
// cache, 'rota-map-v1', only when the user taps "Download map".
const MAP_CACHE = 'rota-map-v1';
// The cat's voice pack (voice/ and its library) is saved by cat.js in its own cache, also only on request.
const VOICE_CACHE = 'rota-voice-v1';
const FONTS = ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic'];
const RANGES = ['0-255', '256-511', '768-1023', '8192-8447'];
// Spoken phrasebook sentences (audio/tr/<name>.mp3). The list is written by tools/build-audio.mjs.
const AUDIO = ['03dd4cb9', '0552e2c6', '05ede5ac', '0724b493', '0e4a368e', '19198a5c', '1af1bbb9', '1c6665f2', '2526ab6d', '25aac1e4', '26949bfb', '27b98ca4', '2e1e0ed6', '2e4c6264', '35fb2ea2', '3b9d3bdc', '4d385e9b', '4d47d13d', '549a1c4a', '5862c4f7', '596aa816', '5f5fa1b6', '6302b60e', '63d6488f', '645af8e3', '69b0596b', '6a4d9719', '6d8a54d5', '6e2770ec', '7210ac1f', '77da22b4', '7d575e66', '804e6436', '80f42830', '81b3280c', '826321cc', '839734aa', '86a164aa', '95b5adf1', '9bcb2d7f', '9f8e3aba', 'a4c15c60', 'a7d3894f', 'ac1c96be', 'af5c6f9a', 'b2b630b1', 'b316857a', 'b4011bdd', 'b4287238', 'ba0bde9d', 'ba7f6c8e', 'c3d28244', 'cb0a3040', 'cb6638ca', 'd79253e0', 'd93ba763', 'd9edec19', 'dfaec8d5', 'e045217e', 'eb46f1e3', 'f10dece2', 'f644238d', 'fa7d080e', 'fb6b59c4'];
const SHELL = [
  ...AUDIO.map((n) => `audio/tr/${n}.mp3`),
  './',
  'index.html',
  'app.js',
  'cat.js',
  'walk.js',
  'names.js',
  'data/names.json',
  'voice-worker.js',
  'data/cat.json',
  'manifest.webmanifest',
  'data/istanbul.json',
  'data/rail.json',
  'data/rail-access.json',
  'data/airports.json',
  'data/cat-game.json',
  'sounds/meow_hungry.mp3',
  'sounds/meow_happy.mp3',
  'sounds/purr.mp3',
  'sounds/meow_sad.mp3',
  'sounds/eat.mp3',
  'data/elev.bin',
  'data/safety.json',
  'data/info.json',
  'data/transit.json',
  'data/ferry.json',
  'data/transit-geo.json',
  'data/i18n/ru.json',
  'data/i18n/de.json',
  'data/i18n/ar.json',
  'data/i18n/fr.json',
  'data/i18n/es.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'maps/sprites/light.json',
  'maps/sprites/light.png',
  'maps/sprites/light@2x.json',
  'maps/sprites/light@2x.png',
  ...FONTS.flatMap((f) => RANGES.map((r) => `maps/fonts/${f}/${r}.pbf`)),
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js',
  'https://unpkg.com/pmtiles@4.4.1/dist/pmtiles.js',
  'https://unpkg.com/@protomaps/basemaps@5.7.2/dist/basemaps.js'
];

// With these two headers the browser lets the voice pack use several processor cores. Browsers that do not know
// "credentialless" (Safari) ignore it and the voice uses one core.
function isolated(res) {
  if (!res || res.type === 'opaque' || res.type === 'opaqueredirect' || res.status === 0) return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's own HTTP cache, so a new version never saves old files.
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== MAP_CACHE && k !== VOICE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The map file is read in small pieces (Range requests). Let those go straight to the
  // network; when offline, the app reads the saved copy itself instead of asking for it.
  if (url.pathname.endsWith('.pmtiles')) return;
  if (url.pathname.includes('/voice/') || url.hostname === 'cdn.jsdelivr.net') return;
  // Place photos come straight from Wikimedia Commons, online only; they are not stored on the phone.
  if (url.hostname.endsWith('.wikimedia.org')) return;
  // Wikipedia answers (photo and text of the map's sights) differ only by their query: never from the saved copies.
  if (url.hostname.endsWith('.wikipedia.org')) return;

  // The page, the app code and the city data: always from the network when online, so the
  // page and app.js can never come from two different versions. The saved copy is the offline fallback.
  const sameOrigin = url.origin === self.location.origin;
  const isAppFile = req.mode === 'navigate' || (sameOrigin && (url.pathname.endsWith('/') || /\.(html|js|json|webmanifest)$/.test(url.pathname)));
  if (isAppFile) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return isolated(res);
        })
        .catch(() => caches.match(req, { ignoreSearch: true })
          .then((cached) => cached || (req.mode === 'navigate' ? caches.match('index.html') : undefined)).then(isolated))
    );
    return;
  }

  // Libraries, fonts, icons: saved copy first, refreshed in the background.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached || (req.mode === 'navigate' ? caches.match('index.html') : undefined));
      return cached || network;
    })
  );
});
