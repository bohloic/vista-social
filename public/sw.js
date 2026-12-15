/**
 * PulseSocial PWA Service Worker (v5.1 Production)
 * Strict Cache-Invalidation & Multi-Tenant Zero-Leak Strategy:
 * 1. Never intercept cross-origin requests (e.g. Google Fonts, extensions, OAuth providers).
 * 2. NetworkOnly for all non-GET, authenticated requests (Authorization or session cookies), /api/*, and Next.js RSC/prefetch traffic.
 * 3. NetworkFirst for ALL HTML navigations (request.mode === 'navigate') with /offline.html fallback.
 *    (HTML pages are NEVER stored in cache to guarantee fresh state and immediate middleware redirections).
 * 4. CacheFirst ONLY for immutable hashed static assets (/_next/static/*, /icons/*).
 * 5. Immediate cache purge of all previous versions on activate.
 */

const STATIC_CACHE_NAME = 'pulsesocial-v5.2-prod';
const OFFLINE_URL = '/offline.html';

// Only immutable offline fallback assets are pre-cached. NEVER pre-cache '/' or HTML pages!
const STATIC_ASSETS = [
  '/offline.html',
  '/manifest.webmanifest',
  '/logo.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE_NAME).then((cache) => {
      return Promise.allSettled(
        STATIC_ASSETS.map((asset) =>
          cache.add(asset).catch((err) => {
            console.warn('[SW] Skipping precache asset:', asset, err?.message || err);
          })
        )
      );
    })
  );
  // Force immediate activation
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== STATIC_CACHE_NAME) {
            console.log('[SW] Purging obsolete cache:', key);
            return caches.delete(key);
          }
        })
      );
    })
  );
  // Claim all active client tabs immediately
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // 1. NON-GET requests, Chrome only-if-cached bug, or ANY cross-origin request -> native browser fetch
  if (request.method !== 'GET') {
    return;
  }
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') {
    return;
  }
  if (url.origin !== self.location.origin) {
    return;
  }

  // 2. CRITICAL SECURITY & ROUTING: Never intercept /api/*, authenticated requests, or Next.js RSC/prefetch traffic
  const hasAuthHeader = request.headers.has('authorization');
  const isAuthOrApiOrRsc =
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/_next/data/') ||
    url.pathname.includes('.rsc') ||
    url.searchParams.has('_rsc') ||
    request.headers.has('rsc') ||
    request.headers.has('next-router-prefetch') ||
    request.headers.has('next-router-state-tree') ||
    hasAuthHeader;

  if (isAuthOrApiOrRsc) {
    // NetworkOnly: bypass service worker completely (let browser perform native network fetch)
    return;
  }

  // 3. NetworkFirst with Offline Fallback for HTML page navigation
  if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Return fresh network response directly; NEVER cache HTML pages with user session or noindex vault pages
          return response;
        })
        .catch(() => caches.match(OFFLINE_URL))
    );
    return;
  }

  // 4. CacheFirst ONLY for immutable hashed static assets (_next/static, icons, logo.svg)
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/logo.svg' ||
    /\.(woff|woff2|ttf|ico|svg)$/.test(url.pathname)
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          // Never cache responses with Set-Cookie or non-200 responses
          if (
            response &&
            response.status === 200 &&
            !response.headers.has('set-cookie') &&
            !hasAuthHeader
          ) {
            const clone = response.clone();
            caches.open(STATIC_CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // Let any remaining same-origin requests use native browser fetch without synthetic 408 fallbacks
});
