import { syncOnce } from '@uw/sync-client/engine';
import { openIdbStore } from '@uw/sync-client/idb-store';
import { eraseIfExpired } from '@uw/sync-client/seal';
import type { ReplicaStore } from '@uw/sync-client/store';
import { queueCommand, type QueueTarget } from '@uw/offline-ui/command-core';
import { replicaLabel } from '@uw/offline-ui/label';
import { throughNetwork, type Route } from './navigate-core.ts';
import type { OfflineConfig } from '@uw/offline-ui/offline-config';
import { htmlResponse, jsonResponse } from './respond.ts';
import { renderOffline } from '@uw/offline-ui/screens/render';
import { statusMessage, statusNow } from '@uw/offline-ui/status-core';
import { createSyncLoop, type LoopState, type SyncLoop } from '@uw/offline-ui/sync-loop';

export const SYNC_TAG = 'uw-sync';

type BackgroundSync = { readonly sync?: { register: (tag: string) => Promise<void> } };

export type OfflineWorker = {
  readonly sync: () => Promise<unknown>;
  readonly publish: () => Promise<void>;
  readonly respond: (request: Request, route: Route) => Promise<Response>;
};

type Parts = {
  readonly scope: ServiceWorkerGlobalScope;
  readonly config: OfflineConfig;
  readonly store: () => Promise<ReplicaStore>;
};

async function broadcast(parts: Parts, state: LoopState): Promise<void> {
  const status = await statusNow(await parts.store(), state, new Date());
  const windows = await parts.scope.clients.matchAll({ type: 'window' });
  for (const client of windows) client.postMessage(statusMessage(status));
}

function loopOf(parts: Parts): SyncLoop {
  return createSyncLoop({
    now: () => Date.now(),
    publish: (state) => broadcast(parts, state),
    sync: async () =>
      syncOnce({
        fetch: (input, init) => parts.scope.fetch(input, init),
        store: await parts.store(),
        now: () => new Date(),
        platform: 'browser',
        label: replicaLabel(parts.scope.navigator.userAgent),
      }),
  });
}

async function screen(parts: Parts, url: URL): Promise<Response> {
  const html = await renderOffline(url, {
    store: await parts.store(),
    now: new Date(),
    config: parts.config,
  });
  return htmlResponse(html, url.host);
}

async function hasReplica(parts: Parts): Promise<boolean> {
  const meta = await (await parts.store()).getMeta();
  return (meta?.replicaId ?? null) !== null;
}

async function afterPage(parts: Parts, loop: SyncLoop): Promise<unknown> {
  const store = await parts.store();
  const meta = await store.getMeta();
  if (meta === null || meta.replicaId === null || !meta.signedOut) return loop.afterNavigation();
  await store.putMeta({ ...meta, checkOwner: true });
  return loop.run();
}

async function navigate(parts: Parts, loop: SyncLoop, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const fetched = await throughNetwork(
    parts.scope.location.origin,
    () => parts.scope.fetch(request),
    () => parts.scope.fetch(url.href, { credentials: 'same-origin' }),
  );
  if (fetched.kind === 'page') {
    if (fetched.response.ok) void afterPage(parts, loop);
    return fetched.response;
  }
  if (!(await hasReplica(parts))) {
    return fetched.kind === 'signed_out' ? fetched.response : Response.error();
  }
  if (fetched.kind === 'signed_out') void loop.run();
  return screen(parts, url);
}

async function signOut(parts: Parts, loop: SyncLoop, request: Request): Promise<Response> {
  const store = await parts.store();
  if ((await store.listOutbox()).some((entry) => entry.state === 'waiting')) await loop.run();
  let answered: Response | null = null;
  await loop.hold(async () => {
    await store.erase();
    await broadcast(parts, loop.state());
    answered = await parts.scope.fetch(request).catch(() => null);
  });
  return answered ?? screen(parts, new URL(request.url));
}

async function command(parts: Parts, request: Request, target: QueueTarget): Promise<Response> {
  const copy = request.clone();
  const answered = await parts.scope.fetch(request).catch(() => null);
  if (answered !== null) return answered;
  await eraseIfExpired(await parts.store(), new Date());
  const queued = await queueCommand(await parts.store(), target, await copy.text(), new Date());
  if (queued === null) return jsonResponse(400, { status: 'error', reason: 'malformed_command' });
  if (queued.status === 'needs_connection') return jsonResponse(503, queued);
  await (parts.scope.registration as BackgroundSync).sync?.register(SYNC_TAG).catch(() => null);
  return jsonResponse(202, queued);
}

export function offlineWorker(
  scope: ServiceWorkerGlobalScope,
  config: OfflineConfig,
  open: () => Promise<ReplicaStore> = () => openIdbStore(scope.indexedDB),
): OfflineWorker {
  let opened: Promise<ReplicaStore> | null = null;
  const parts: Parts = { scope, config, store: () => (opened ??= open()) };
  const loop = loopOf(parts);
  const respond = (request: Request, route: Route): Promise<Response> => {
    if (route.kind === 'command') return command(parts, request, route.target);
    if (route.kind === 'screen') return screen(parts, new URL(request.url));
    if (route.kind === 'sign_out') return signOut(parts, loop, request);
    return navigate(parts, loop, request);
  };
  const publish = () => broadcast(parts, loop.state());
  return { sync: loop.run, publish, respond };
}
