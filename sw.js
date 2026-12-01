const CACHE_NAME = 'ai-brain-v13';
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './manifest.json',
  './brain-icon.jpg',
  './card-hygiene.mjs',
  './card-search.mjs',
  './tag-filter.mjs',
  './timeline-browser.mjs',
  './timeline-analytics.mjs',
  './daily-sparks.mjs',
  './web-research.mjs',
  './js/note-indexer.mjs',
  './js/focus-view.mjs',
  './js/editor-loader.mjs',
  './js/controllers/focus-controller.mjs',
  './js/controllers/graph-controller.mjs',
  './js/controllers/editor-controller.mjs',
  './js/local-db.mjs',
  './js/storage-controller.mjs',
  './js/keyboard-layers.js',
  './js/md-shortcuts.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  // Only handle GET requests from the same origin to avoid caching Firestore or external APIs
  if (event.request.method !== 'GET') return;
  
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Network First, fallback to cache
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.status === 200) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      })
      .catch(() => {
        return caches.match(event.request);
      })
  );
});
