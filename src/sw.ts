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

// Pushes arrive as data only ({ title, body, link }), so they look the same on every platform.
self.addEventListener('push', (event) => {
  let d: { data?: Record<string, string> } & Record<string, unknown> = {};
  try { d = event.data?.json() ?? {}; } catch { /* not JSON: show nothing useful, but show something */ }
  const m = (d.data ?? d) as Record<string, string>;
  const link = typeof m.link === 'string' && m.link.startsWith(self.location.origin) ? m.link : '/';
  event.waitUntil(self.registration.showNotification(m.title || 'ACED', { body: m.body || '', icon: '/pwa-192x192.png', badge: '/maskable-icon-192x192.png', data: { link } }));
});

// A tap opens the app at the right screen, reusing an open window when there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = new URL((event.notification.data?.link as string) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(self.location.origin));
    if (win) { await win.focus(); await win.navigate(link).catch(() => {}); } else await self.clients.openWindow(link);
  })());
});
