import { syncOnce } from '@uw/sync-client/engine';
import { openIdbStore } from '@uw/sync-client/idb-store';
import type { ReplicaStore } from '@uw/sync-client/store';
import { queueCommand, type QueueTarget } from './command-core.ts';
import { replicaLabel } from './label.ts';
import { throughNetwork, type Route } from './navigate-core.ts';
import type { OfflineConfig } from './offline-config.ts';
import { htmlResponse, jsonResponse } from './respond.ts';
import { renderOffline } from './screens/render.tsx';
import { statusMessage, statusNow } from './status-core.ts';
import { createSyncLoop, type LoopState, type SyncLoop } from './sync-loop.ts';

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

async function navigate(parts: Parts, loop: SyncLoop, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const fetched = await throughNetwork(
    parts.scope.location.origin,
    () => parts.scope.fetch(request),
    () => parts.scope.fetch(url.href, { credentials: 'same-origin' }),
  );
  if (fetched.kind === 'page') {
    if (fetched.response.ok) void loop.afterNavigation();
    return fetched.response;
  }
  if (!(await hasReplica(parts))) {
    return fetched.kind === 'signed_out' ? fetched.response : Response.error();
  }
  if (fetched.kind === 'signed_out') void loop.run();
  return screen(parts, url);
}

async function command(parts: Parts, request: Request, target: QueueTarget): Promise<Response> {
  const copy = request.clone();
  const answered = await parts.scope.fetch(request).catch(() => null);
  if (answered !== null) return answered;
  const queued = await queueCommand(await parts.store(), target, await copy.text(), new Date());
  if (queued === null) return jsonResponse(400, { status: 'error', reason: 'malformed_command' });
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
    return navigate(parts, loop, request);
  };
  return { sync: loop.run, publish: () => broadcast(parts, loop.state()), respond };
}
