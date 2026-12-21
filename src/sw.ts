/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { shouldHandle, cacheableAsset } from '@/data/swRoutes';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
// Precache only the app shell (see injectManifest.globPatterns). Lazy chunks and fonts are cached on first use below.
precacheAndRoute(self.__WB_MANIFEST);

// Navigations (including /join and /ui) get the cached shell; functions and Firebase are never touched.
registerRoute(
  ({ request }) => shouldHandle(request) === 'navigate',
  createHandlerBoundToURL('/index.html'),
);

// Same-origin build assets (lazy chunks, fonts) are cached once used, so they work offline afterwards.
registerRoute(
  ({ request, url }) => shouldHandle(request) === 'precache' && url.origin === self.location.origin && url.pathname.startsWith('/assets/'),
  new CacheFirst({
    cacheName: 'aced-assets',
    plugins: [
      { cacheWillUpdate: async ({ response }) => (cacheableAsset(response) ? response : null) },
      new ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 30 * 24 * 60 * 60 }),
    ],
  }),
);

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') void self.skipWaiting();
});
