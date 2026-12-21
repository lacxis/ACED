/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { shouldHandle } from '@/data/swRoutes';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
// Precache the build manifest (the app shell). Only precached URLs are ever answered from cache.
precacheAndRoute(self.__WB_MANIFEST);

// Navigations (including /join and /ui) get the cached shell; functions and Firebase are never touched.
registerRoute(
  ({ request }) => shouldHandle(request) === 'navigate',
  createHandlerBoundToURL('/index.html'),
);

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') void self.skipWaiting();
});
