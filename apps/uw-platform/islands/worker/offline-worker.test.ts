import { describe, expect, it } from 'vitest';
import { memoryStore } from '@uw/sync-client/memory-store';
import { emptyMeta, type ReplicaStore } from '@uw/sync-client/store';
import { idOf, page, personId, replicaId } from '@uw/sync-client/testing/rows';
import type { OfflineConfig } from './offline-config.ts';
import { offlineWorker, SYNC_TAG } from './offline-worker.ts';

const origin = 'https://uw.example';
const config: OfflineConfig = {
  appCssPath: '/assets/app-0123456789ab.css',
  islandsPath: '/assets/islands-0123456789ab.js',
  wordmarkPath: '/assets/w.png',
  markPath: '/assets/m.png',
  offline: true,
};

type Network = (url: string, init: RequestInit | undefined) => Promise<Response>;

function opaqueRedirect(): Response {
  const response = new Response(null);
  Object.defineProperty(response, 'type', { value: 'opaqueredirect' });
  return response;
}

function scopeOf(network: Network) {
  const fetched: string[] = [];
  const posted: unknown[] = [];
  const tags: string[] = [];
  const scope = {
    location: { origin },
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0' },
    registration: { sync: { register: (tag: string) => Promise.resolve(void tags.push(tag)) } },
    clients: {
      matchAll: () => Promise.resolve([{ postMessage: (data: unknown) => posted.push(data) }]),
    },
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      fetched.push(new URL(url, origin).pathname);
      return network(url, init);
    },
  };
  return { scope: scope as unknown as ServiceWorkerGlobalScope, fetched, posted, tags };
}

async function heldStore(): Promise<ReplicaStore> {
  const store = memoryStore();
  await store.putMeta({
    ...emptyMeta,
    replicaId,
    cursor: 'c',
    person: { id: personId, name: 'Ana Ruiz' },
    held: ['10-19'],
    lastSyncedAt: new Date().toISOString(),
  });
  await store.putRows('pages', [page(1, { title: 'Field guide', version: 2 })]);
  return store;
}

const offline: Network = () => Promise.reject(new TypeError('offline'));
const navigate = { kind: 'navigate' } as const;
const syncCalls = (fetched: readonly string[]) =>
  fetched.filter((path) => path.startsWith('/api/sync/')).length;

async function settled(): Promise<void> {
  for (let n = 0; n < 20; n += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('OF a navigation the network cannot answer shows the copy on this device', () => {
  it('renders the offline screen for the path, with the server headers, never cached', async () => {
    const world = scopeOf(offline);
    const store = await heldStore();
    const worker = offlineWorker(world.scope, config, () => Promise.resolve(store));
    const response = await worker.respond(new Request(`${origin}/pages/${idOf(1)}`), navigate);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await response.text()).toContain('Field guide');
  });

  it('answers the browser offline page when this device holds no copy', async () => {
    const world = scopeOf(offline);
    const worker = offlineWorker(world.scope, config, () => Promise.resolve(memoryStore()));
    const response = await worker.respond(new Request(`${origin}/wiki`), navigate);
    expect(response.type).toBe('error');
  });

  it('shows the copy and syncs when the session ended, and keeps the sign-in redirect with no copy', async () => {
    const redirect = opaqueRedirect();
    const toAccess: Network = (url, init) =>
      url.startsWith(`${origin}/api/sync/`) || init?.credentials === 'same-origin'
        ? offline(url, init)
        : Promise.resolve(redirect);
    const held = scopeOf(toAccess);
    const store = await heldStore();
    const worker = offlineWorker(held.scope, config, () => Promise.resolve(store));
    const shown = await worker.respond(new Request(`${origin}/wiki`), navigate);
    expect(await shown.text()).toContain('Field guide');
    await settled();
    expect(syncCalls(held.fetched)).toBeGreaterThan(0);
    const empty = scopeOf(toAccess);
    const bare = offlineWorker(empty.scope, config, () => Promise.resolve(memoryStore()));
    expect(await bare.respond(new Request(`${origin}/wiki`), navigate)).toBe(redirect);
  });
});

describe('OF a page the network answered passes straight through', () => {
  it('returns it unchanged and syncs after a navigation at most once a minute', async () => {
    const online: Network = (url) =>
      url.startsWith(`${origin}/api/sync/`)
        ? offline(url, undefined)
        : Promise.resolve(new Response('<p>online</p>'));
    const world = scopeOf(online);
    const store = await heldStore();
    const worker = offlineWorker(world.scope, config, () => Promise.resolve(store));
    const first = await worker.respond(new Request(`${origin}/wiki`), navigate);
    expect(await first.text()).toBe('<p>online</p>');
    await settled();
    const after = syncCalls(world.fetched);
    expect(after).toBeGreaterThan(0);
    await worker.respond(new Request(`${origin}/wiki`), navigate);
    await settled();
    expect(syncCalls(world.fetched)).toBe(after);
    expect(world.posted).toContainEqual(expect.objectContaining({ type: 'sync-status' }));
  });
});

describe('OF a command the network cannot take is kept on this device', () => {
  const body = (pageId: string) => ({
    command: 'update_page',
    requestId: idOf(0x77),
    pageId,
    expectedVersion: 2,
    slug: 'page-1',
    title: 'Field guide, revised',
    parentId: null,
    frontmatter: {},
    bodyMd: 'New body',
    status: 'active',
  });
  const target = { endpoint: '/api/pages/commands', command: 'update_page' } as const;
  const posted = (pageId: string) =>
    new Request(`${origin}/api/pages/commands/update_page`, {
      method: 'POST',
      body: JSON.stringify(body(pageId)),
    });

  it('records it with its base, answers 202 queued and asks for a background sync', async () => {
    const world = scopeOf(offline);
    const store = await heldStore();
    const worker = offlineWorker(world.scope, config, () => Promise.resolve(store));
    const response = await worker.respond(posted(idOf(1)), { kind: 'command', target });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: 'queued', requestId: idOf(0x77) });
    const [entry] = await store.listOutbox();
    expect(entry).toMatchObject({ id: idOf(0x77), base: { kind: 'page_edit', version: 2 } });
    expect(world.tags).toEqual([SYNC_TAG]);
  });

  it('passes the answer straight through when the network takes it', async () => {
    const accepted = new Response(JSON.stringify({ status: 'accepted' }));
    const world = scopeOf(() => Promise.resolve(accepted));
    const store = await heldStore();
    const worker = offlineWorker(world.scope, config, () => Promise.resolve(store));
    expect(await worker.respond(posted(idOf(1)), { kind: 'command', target })).toBe(accepted);
    expect(await store.listOutbox()).toEqual([]);
  });
});
