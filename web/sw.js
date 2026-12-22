/* Offline support. Bump VERSION together with the ?v= tags in index.html.
   Page: network first (updates show at once), cache when offline.
   Versioned scripts, icons and ONNX Runtime files: cache first. */
const VERSION = 'darts-v16';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-180.png', './icon-512.png',
  './games.js?v=16', './scoring.js?v=16', './vision.js?v=16', './zip.js?v=16', './sim.js?v=16', './testmode.js?v=16', './camera.js?v=16'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === location.origin;
  const isOrt = url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('onnxruntime-web');
  if (!sameOrigin && !isOrt) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put('./index.html', c)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); }
    return r;
  })));
});
