const CACHE_NAME = 'dg60fx-v1.0.23';

// list of all assets, that must be accessible offline
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './output.css',
    './sysex.js',
    './app.js',
    './manifest.json',
    './icon.svg',
    './icon-192.png',
    './icon-512.png'
];

// 1. INSTALL-EVENT: load core assets into cache
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            console.log('[Service Worker] Caching app shell assets');
            return cache.addAll(ASSETS_TO_CACHE);
        })
    );
    self.skipWaiting(); // immediately activate the new service worker
});

// 2. ACTIVATE-EVENT: clean up old cache, in case version has changed
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keyList) => {
            return Promise.all(
                keyList.map((key) => {
                    if (key !== CACHE_NAME) {
                        console.log('[Service Worker] Deleting old cache:', key);
                        return caches.delete(key);
                    }
                })
            );
        })
    );
    self.clients.claim();
});

// 3. FETCH-EVENT: cache-first strategy with network fallback
self.addEventListener('fetch', (event) => {
    // cache GET requests only
    if (event.request.method !== 'GET') return;

    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            // return cached asset if available (fast & offline)
            if (cachedResponse) {
                return cachedResponse;
            }

            // otherwise request it and add it to the cache
            return fetch(event.request).then((networkResponse) => {
                // optional dynamic cache extension for new assets
                return networkResponse;
            }).catch(() => {
                // fallback for navigation, in case offline and not cached
                if (event.request.mode === 'navigate') {
                    return caches.match('./index.html');
                }
            });
        })
    );
});
