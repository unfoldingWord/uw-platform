import { describe, expect, it } from 'vitest';
import { encodeSyncCursor, syncPullRequestSchema, type SyncPullReply } from '@uw/contracts';
import { syncOnce, MAX_ROUNDS } from './engine.ts';
import { memoryStore } from './memory-store.ts';
import { emptyMeta, type ReplicaStore } from './store.ts';
import { entry, idOf, page, personId, replicaId } from './testing/rows.ts';
import { accepted, fakeServer, refused, type Answer, type Route } from './testing/server.ts';

const now = new Date('2026-12-08T10:00:00.000Z');
const cursorAt = (seq: number) => encodeSyncCursor({ tx: '100', seq: String(seq), boot: null });
const registered = {
  status: 200,
  json: {
    status: 'accepted',
    replicaId,
    cursor: cursorAt(0),
    person: { id: personId, name: 'Ana Silva' },
    maxOfflineDays: 30,
    cacheDays: 7,
  },
} as const;

function pulled(
  seq: number,
  change: Partial<Extract<SyncPullReply, { status: 'ok' }>> = {},
): Answer {
  return {
    status: 200,
    json: {
      status: 'ok',
      cursor: cursorAt(seq),
      areas: ['10-19'],
      purge: [],
      upserts: {},
      deletes: [],
      more: false,
      syncedAt: '2026-12-08T09:59:00.000Z',
      maxOfflineDays: 30,
      cacheDays: 7,
      ...change,
    },
  };
}

function server(pulls: Answer[], register: Answer = registered, commands?: Route) {
  const queue = [...pulls];
  return fakeServer((path, body) => {
    if (path === '/api/sync/replicas') return register;
    if (path === '/api/sync/pull') {
      syncPullRequestSchema.parse(body);
      return queue.shift() ?? pulled(99);
    }
    return commands === undefined ? 'network' : commands(path, body);
  });
}

function run(store: ReplicaStore, send: typeof fetch, at = now) {
  return syncOnce({ fetch: send, store, now: () => at, label: 'Firefox on Linux' });
}

const ready = { ...emptyMeta, replicaId, cursor: cursorAt(5), held: ['10-19' as const] };

describe('one sync', () => {
  it('registers a new replica, then pulls until the server has no more, applying each reply', async () => {
    const store = memoryStore();
    const { fetch, calls } = server([
      pulled(1, { more: true, upserts: { pages: [page(1)] } }),
      pulled(2, { upserts: { pages: [page(2)] } }),
    ]);
    const report = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual([
      '/api/sync/replicas',
      '/api/sync/pull',
      '/api/sync/pull',
    ]);
    expect(calls[0]?.body).toEqual({ platform: 'browser', label: 'Firefox on Linux' });
    expect(calls.every((call) => call.redirect === 'manual')).toBe(true);
    expect(calls[1]?.body).toEqual({ replicaId, cursor: cursorAt(0), held: [] });
    expect(calls[2]?.body).toEqual({ replicaId, cursor: cursorAt(1), held: ['10-19'] });
    expect((await store.listRows('pages')).map((row) => row.id).sort()).toEqual([idOf(1), idOf(2)]);
    expect(await store.getMeta()).toMatchObject({
      replicaId,
      person: { id: personId, name: 'Ana Silva' },
      cursor: cursorAt(2),
      lastSyncedAt: '2026-12-08T09:59:00.000Z',
    });
    expect(report).toMatchObject({ outcome: 'synced', rounds: 2, erased: false });
  });

  it(`stops after ${MAX_ROUNDS} rounds when the server always has more`, async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    const always = Array.from({ length: MAX_ROUNDS + 5 }, (_, n) => pulled(n + 6, { more: true }));
    const { fetch, calls } = server(always);
    const report = await run(store, fetch);
    expect(calls).toHaveLength(MAX_ROUNDS);
    expect(report.rounds).toBe(MAX_ROUNDS);
  });
});

describe('one sync starting again', () => {
  it.each(['sealed', 'revoked'])(
    'erases everything and registers again when the replica is %s',
    async (status) => {
      const store = memoryStore();
      await store.putMeta({ ...ready, replicaId: idOf(77) });
      await store.putRows('pages', [page(1)]);
      await store.putOutbox(entry(1));
      const { fetch, calls } = server([{ status: 200, json: { status } }, pulled(1)]);
      const report = await run(store, fetch);
      expect(calls.map((call) => call.path)).toEqual([
        '/api/sync/pull',
        '/api/sync/replicas',
        '/api/sync/pull',
      ]);
      expect(await store.listRows('pages')).toEqual([]);
      expect(await store.listOutbox()).toEqual([]);
      expect((await store.getMeta())?.replicaId).toBe(replicaId);
      expect(report).toMatchObject({ outcome: 'synced', erased: true });
    },
  );

  it('erases the rows and starts again from the cursor a resync names, keeping the replica and outbox', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server(
      [{ status: 200, json: { status: 'resync', cursor: cursorAt(40) } }, pulled(41)],
      registered,
      (_path, body) => accepted(String(new Map(Object.entries(body as object)).get('requestId'))),
    );
    await run(store, fetch);
    expect(calls[1]?.body).toEqual({ replicaId, cursor: cursorAt(40), held: [] });
    expect(await store.listRows('pages')).toEqual([]);
    expect((await store.getOutbox(entry(1).id))?.state).toBe('sent');
  });
});

describe('one sync that cannot finish', () => {
  it.each(['redirect', 'unauthorized'] as const)(
    'marks the replica signed out and stops on %s',
    async (answer) => {
      const store = memoryStore();
      await store.putMeta(ready);
      await store.putOutbox(entry(1));
      const { fetch, calls } = server([answer]);
      const report = await run(store, fetch);
      expect(calls).toHaveLength(1);
      expect((await store.getMeta())?.signedOut).toBe(true);
      expect(report.outcome).toBe('signed_out');
    },
  );

  it('marks a replica that has never registered signed out on a redirect', async () => {
    const store = memoryStore();
    const report = await run(store, server([], 'redirect').fetch);
    expect(report.outcome).toBe('signed_out');
    expect(await store.getMeta()).toEqual({ ...emptyMeta, signedOut: true });
  });

  it('clears signed out after a sync that succeeds', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, signedOut: true });
    await run(store, server([pulled(6)]).fetch);
    expect((await store.getMeta())?.signedOut).toBe(false);
  });

  it('reports offline and leaves the outbox alone when the network fails', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putOutbox(entry(1));
    const report = await run(store, server(['network']).fetch);
    expect(report).toMatchObject({ outcome: 'offline', waiting: 1 });
    expect((await store.getOutbox(entry(1).id))?.state).toBe('waiting');
  });

  it('reports a refusal with its reason and does not replay', async () => {
    const store = memoryStore();
    const report = await run(store, server([], refused('not_wired', 501)).fetch);
    expect(report).toMatchObject({ outcome: 'refused', reason: 'not_wired' });
  });
});

describe('one sync with changes waiting or a stale copy', () => {
  it('replays the outbox after pulling', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server([pulled(6)], registered, (_path, body) =>
      accepted(String(new Map(Object.entries(body as object)).get('requestId'))),
    );
    const report = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual([
      '/api/sync/pull',
      '/api/pages/commands/create_page',
    ]);
    expect(report).toMatchObject({ outcome: 'synced', sent: 1, held: 0, waiting: 0 });
  });

  it('marks the replica signed out when the replay meets a redirect', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putOutbox(entry(1));
    const report = await run(store, server([pulled(6)], registered, () => 'redirect').fetch);
    expect(report.outcome).toBe('signed_out');
    expect((await store.getMeta())?.signedOut).toBe(true);
  });

  it('erases a copy past its offline age before it touches the network, then registers again', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, lastSyncedAt: '2026-11-01T00:00:00.000Z' });
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
    const report = await run(store, server([]).fetch);
    expect(report.erased).toBe(true);
    expect(await store.listOutbox()).toEqual([]);
    expect((await store.listRows('pages')).map((row) => row.id)).not.toContain(idOf(1));
  });

  it('erases a copy past its offline age even while offline', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, lastSyncedAt: '2026-11-01T00:00:00.000Z' });
    await store.putRows('pages', [page(1)]);
    const report = await run(store, server([], 'network').fetch);
    expect(report).toMatchObject({ outcome: 'offline', erased: true });
    expect(await store.listRows('pages')).toEqual([]);
  });
});
