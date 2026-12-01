/* ModSim service worker: caches the whole app so it works offline.
   Change CACHE_VERSION whenever you update any file, so users get the new version. */
const CACHE_VERSION = 'modsim-v2';
const APP_FILES = ["./", "index.html", "script.js", "style.css", "manifest.json", "fonts/fonts.css", "fonts/sora-400.woff2", "fonts/sora-600.woff2", "fonts/sora-700.woff2", "fonts/sora-800.woff2", "fonts/jetbrains-mono-400.woff2", "fonts/jetbrains-mono-600.woff2", "fonts/jetbrains-mono-700.woff2", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/icon-180.png", "icons/favicon-32.png"];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_VERSION).then(c => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                        /* never cache POST (login API) */
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.includes('/api/')) return;   /* let API calls go to the network */
  e.respondWith(caches.match(req, {ignoreSearch: true}).then(hit => hit || fetch(req).then(res => {
    const copy = res.clone(); caches.open(CACHE_VERSION).then(c => c.put(req, copy)); return res;
  }).catch(() => caches.match('index.html'))));
});
