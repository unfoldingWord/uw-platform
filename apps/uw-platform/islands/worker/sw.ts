import '../browser/jitless.ts';
import { routeOf } from './navigate-core.ts';
import { offlineConfigOf } from '@uw/offline-ui/offline-config';
import { offlineWorker, SYNC_TAG } from './offline-worker.ts';
import {
  isShellAsset,
  pushNotification,
  pushPayload,
  shellCacheName,
  staleCaches,
} from './sw-core.ts';

declare const UW_SHELL_ASSETS: readonly string[];
declare const UW_OFFLINE: unknown;
declare const self: ServiceWorkerGlobalScope;

const CACHE = shellCacheName(UW_SHELL_ASSETS);
const config = offlineConfigOf(UW_OFFLINE);
const offline = config.offline ? offlineWorker(self, config) : null;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([...UW_SHELL_ASSETS]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(staleCaches(keys, UW_SHELL_ASSETS).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim())
      .then(() => void offline?.sync()),
  );
});

function cachedFirst(request: Request): Promise<Response> {
  return caches.match(request).then((hit) => hit ?? fetch(request));
}

function offlineRoute(event: FetchEvent): boolean {
  if (offline === null) return false;
  const { request } = event;
  const route = routeOf(request.method, request.mode, new URL(request.url), self.location.origin);
  if (route === null) return false;
  event.respondWith(offline.respond(request, route));
  return true;
}

self.addEventListener('fetch', (event) => {
  if (offlineRoute(event)) return;
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!isShellAsset(url.pathname, UW_SHELL_ASSETS)) return;
  event.respondWith(cachedFirst(request));
});

function messageType(data: unknown): unknown {
  return typeof data === 'object' && data !== null
    ? new Map(Object.entries(data)).get('type')
    : null;
}

self.addEventListener('message', (event) => {
  if (offline === null) return;
  const type = messageType(event.data);
  if (type === 'sync') event.waitUntil(offline.sync());
  if (type === 'status') event.waitUntil(offline.publish());
});

type SyncEvent = ExtendableEvent & { readonly tag?: unknown };

self.addEventListener('sync' as 'activate', (event: SyncEvent) => {
  if (offline !== null && event.tag === SYNC_TAG) event.waitUntil(offline.sync());
});

function payloadOf(event: PushEvent): unknown {
  try {
    return event.data?.json() ?? null;
  } catch {
    return null;
  }
}

self.addEventListener('push', (event) => {
  const shown = pushNotification(pushPayload(payloadOf(event)));
  event.waitUntil(self.registration.showNotification(shown.title, shown.options));
});

async function openLink(link: string): Promise<void> {
  const target = new URL(link, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const open = windows.find((client) => client.url === target);
  if (open !== undefined) {
    await open.focus();
    return;
  }
  await self.clients.openWindow(target);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data: unknown = event.notification.data;
  event.waitUntil(openLink(pushPayload(data).link));
});
