// Service Worker: App-Hülle offline verfügbar halten. Daten laufen NIE hierdurch —
// die liegen in IndexedDB und im GitHub-Repo. Strategie: Cache zuerst, Netz aktualisiert
// im Hintergrund (stale-while-revalidate), API-Aufrufe unangetastet.

const VERSION = 'zg-v1';
const HUELLE = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/el.js',
  './js/types.js',
  './js/dates.js',
  './js/heuristics.js',
  './js/model.js',
  './js/search.js',
  './js/today.js',
  './js/brain.js',
  './js/github.js',
  './js/store.js',
  './js/setup.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(HUELLE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((alle) => Promise.all(alle.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    caches.match(e.request).then((imCache) => {
      const frisch = fetch(e.request).then((antwort) => {
        if (antwort.ok) {
          const kopie = antwort.clone();
          caches.open(VERSION).then((c) => c.put(e.request, kopie));
        }
        return antwort;
      }).catch(() => imCache);
      return imCache || frisch;
    }),
  );
});
