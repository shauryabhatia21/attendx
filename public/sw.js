/* AttendX PWA Service Worker — safe network-first navigation & verified static asset cache */
const SHELL_CACHE = 'attendx-shell-v11';
const ASSET_CACHE = 'attendx-assets-v11';
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/health.json',
  '/assets/attendx-emblem.svg',
  '/assets/empty-schedule.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

function isCacheableStaticAsset(url) {
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    /\.(?:js|css|woff2?|svg|png)$/i.test(url.pathname)
  );
}

function isExpectedAssetMime(url, contentType) {
  const ct = (contentType || '').toLowerCase();
  if (!ct) return true;
  if (url.pathname.endsWith('.js')) return ct.includes('javascript') || ct.includes('ecmascript');
  if (url.pathname.endsWith('.css')) return ct.includes('text/css');
  if (ct.includes('text/html')) return false;
  return true;
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== ASSET_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname === '/sw.js' ||
    url.pathname === '/firebase-messaging-sw.js' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__/')
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match('/index.html').then((cached) => cached || Response.error()))
    );
    return;
  }

  if (isCacheableStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached && isExpectedAssetMime(url, cached.headers.get('content-type'))) {
          return cached;
        }
        return fetch(request)
          .then((response) => {
            const ct = response.headers.get('content-type');
            if (response.ok && isExpectedAssetMime(url, ct)) {
              const copy = response.clone();
              caches.open(ASSET_CACHE).then((c) => c.put(request, copy)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached || Response.error());
      })
    );
  }
});
