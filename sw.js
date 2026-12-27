// Keeps a copy of the app on the phone so it opens instantly and offline.
// Change VERSION whenever any app file changes, or phones keep the old copy.
const VERSION = 'baby-tracker-6';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'store.js', 'schedule.js',
  'sync.js', 'crypto.js', 'firebase-config.js', 'vendor/firebase.js',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION)
    .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((k) => k.startsWith('baby-tracker-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  // Leave the sync connection alone: only the app's own files are kept here.
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.open(VERSION)
    .then((cache) => cache.match(event.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(event.request)));
});
