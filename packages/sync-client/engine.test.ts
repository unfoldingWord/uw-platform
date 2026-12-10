import { describe, expect, it } from 'vitest';
import {
  SYNC_PROTOCOL,
  encodeSyncCursor,
  syncPullRequestSchema,
  type SyncPullReply,
} from '@uw/contracts';
import { syncOnce, MAX_ROUNDS } from './engine.ts';
import { memoryStore } from './memory-store.ts';
import { emptyMeta, type ReplicaStore } from './store.ts';
import { category, entry, idOf, page, person, personId, replicaId } from './testing/rows.ts';
import { accepted, fakeServer, refused, type Answer, type Route } from './testing/server.ts';

const now = new Date('2026-12-08T10:00:00.000Z');
const cursorAt = (seq: number) => encodeSyncCursor({ tx: '100', seq: String(seq), boot: null });
const registered = {
  status: 200,
  json: {
    status: 'accepted',
    protocol: SYNC_PROTOCOL,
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
      protocol: SYNC_PROTOCOL,
      cursor: cursorAt(seq),
      areas: ['10-19'],
      purge: [],
      upserts: {},
      deletes: [],
      more: false,
      syncedAt: '2026-12-08T09:59:00.000Z',
      maxOfflineDays: 30,
      cacheDays: 7,
      holds: [],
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
  return syncOnce({
    fetch: send,
    store,
    now: () => at,
    platform: 'browser',
    label: 'Firefox on Linux',
  });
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
    expect(calls[0]?.body).toEqual({
      protocol: SYNC_PROTOCOL,
      platform: 'browser',
      label: 'Firefox on Linux',
    });
    expect(calls.every((call) => call.redirect === 'manual')).toBe(true);
    expect(calls[1]?.body).toEqual({
      protocol: SYNC_PROTOCOL,
      replicaId,
      cursor: cursorAt(0),
      held: [],
    });
    expect(calls[2]?.body).toEqual({
      protocol: SYNC_PROTOCOL,
      replicaId,
      cursor: cursorAt(1),
      held: ['10-19'],
    });
    expect((await store.listRows('pages')).map((row) => row.id).sort()).toEqual([idOf(1), idOf(2)]);
    expect(await store.getMeta()).toMatchObject({
      replicaId,
      person: { id: personId, name: 'Ana Silva' },
      cursor: cursorAt(2),
      lastSyncedAt: '2026-12-08T09:59:00.000Z',
    });
    expect(report).toMatchObject({ outcome: 'synced', rounds: 2, erased: false });
  });
});

describe('one sync that stops before the server has sent everything', () => {
  it(`stops after ${MAX_ROUNDS} rounds when the server always has more`, async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    const always = Array.from({ length: MAX_ROUNDS + 5 }, (_, n) => pulled(n + 6, { more: true }));
    const { fetch, calls } = server(always);
    const report = await run(store, fetch);
    expect(calls).toHaveLength(MAX_ROUNDS);
    expect(report.rounds).toBe(MAX_ROUNDS);
    expect(await store.getMeta()).toMatchObject({
      cursor: cursorAt(MAX_ROUNDS + 5),
      partial: true,
    });
  });

  it('marks the copy whole again once a later sync pulls to the end', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, partial: true });
    const { fetch } = server([pulled(6, { more: true }), pulled(7)]);
    await run(store, fetch);
    expect(await store.getMeta()).toMatchObject({ cursor: cursorAt(7), partial: false });
  });
});

describe('one sync starting again', () => {
  it('erases everything and registers again when the replica is sealed', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, replicaId: idOf(77) });
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server([
      { status: 200, json: { status: 'sealed', protocol: SYNC_PROTOCOL } },
      pulled(1),
    ]);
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
  });

  it('erases the rows and starts again from the cursor a resync names, keeping the replica and outbox', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server(
      [
        { status: 200, json: { status: 'resync', protocol: SYNC_PROTOCOL, cursor: cursorAt(40) } },
        pulled(41),
      ],
      registered,
      (_path, body) => accepted(String(new Map(Object.entries(body as object)).get('requestId'))),
    );
    await run(store, fetch);
    expect(calls[1]?.body).toEqual({
      protocol: SYNC_PROTOCOL,
      replicaId,
      cursor: cursorAt(40),
      held: [],
    });
    expect(await store.listRows('pages')).toEqual([]);
    expect((await store.getOutbox(entry(1).id))?.state).toBe('sent');
  });
});

describe('a resync', () => {
  it('erases the rows for a resync in one step that never lets go of the outbox', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putOutbox(entry(1));
    const used: string[] = [];
    const watched = new Proxy(store, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          used.push(String(key));
          return Reflect.apply(value, target, args);
        };
      },
    });
    const { fetch } = server([
      { status: 200, json: { status: 'resync', protocol: SYNC_PROTOCOL, cursor: cursorAt(40) } },
    ]);
    await run(watched, fetch);
    expect(used).toContain('eraseRowsKeepOutbox');
    expect(used).not.toContain('erase');
    expect(await store.getOutbox(entry(1).id)).not.toBeNull();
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
  it('replays the outbox after pulling, and pulls nothing more when nothing was sent', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server([pulled(6)], registered, () => refused('not_permitted'));
    const report = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual([
      '/api/sync/pull',
      '/api/pages/commands/create_page',
    ]);
    expect(report).toMatchObject({ outcome: 'synced', sent: 0 });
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

describe('one sync that sends changes', () => {
  it('pulls again after sending, so the copy holds what was just saved', async () => {
    const store = memoryStore();
    await store.putMeta(ready);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server([pulled(6), pulled(7)], registered, (_path, body) =>
      accepted(String(new Map(Object.entries(body as object)).get('requestId'))),
    );
    const report = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual([
      '/api/sync/pull',
      '/api/pages/commands/create_page',
      '/api/sync/pull',
    ]);
    expect((await store.getMeta())?.cursor).toBe(cursorAt(7));
    expect(report).toMatchObject({ outcome: 'synced', sent: 1, rounds: 2 });
  });
});

describe('one sync of a revoked replica', () => {
  it('erases the copy, records the revocation and does not register again', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, replicaId: idOf(77) });
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server([
      { status: 200, json: { status: 'revoked', protocol: SYNC_PROTOCOL } },
      pulled(1),
    ]);
    const report = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual(['/api/sync/pull']);
    expect(await store.listRows('pages')).toEqual([]);
    expect(await store.listOutbox()).toEqual([]);
    expect(await store.getMeta()).toEqual({ ...emptyMeta, revoked: true });
    expect(report).toMatchObject({ outcome: 'revoked', erased: true });
  });

  it('stays revoked in a later sync without touching the network', async () => {
    const store = memoryStore();
    await store.putMeta({ ...emptyMeta, revoked: true });
    const { fetch, calls } = server([pulled(1)]);
    const report = await run(store, fetch);
    expect(calls).toEqual([]);
    expect(report.outcome).toBe('revoked');
    expect((await store.getMeta())?.revoked).toBe(true);
  });

  it('registers again only once signing out has erased the revoked copy', async () => {
    const store = memoryStore();
    await store.putMeta({ ...emptyMeta, revoked: true });
    const { fetch, calls } = server([pulled(1)]);
    await store.erase();
    const report = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual(['/api/sync/replicas', '/api/sync/pull']);
    expect(calls[0]?.body).toEqual({
      protocol: SYNC_PROTOCOL,
      platform: 'browser',
      label: 'Firefox on Linux',
    });
    expect(await store.getMeta()).toMatchObject({ replicaId, revoked: false });
    expect(report.outcome).toBe('synced');
  });
});

describe('one sync whose first registration is refused', () => {
  it('treats a refused first registration as a refusal, not a revocation, and registers once the server agrees', async () => {
    const store = memoryStore();
    const first = await run(store, server([], refused('not_permitted', 403)).fetch);
    expect(first).toMatchObject({ outcome: 'refused', reason: 'not_permitted' });
    expect((await store.getMeta())?.revoked ?? false).toBe(false);
    const { fetch, calls } = server([pulled(1)]);
    const second = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual(['/api/sync/replicas', '/api/sync/pull']);
    expect(second.outcome).toBe('synced');
  });
});

describe('one sync that purges areas', () => {
  const directory = async (store: ReplicaStore) => {
    await store.putMeta({ ...ready, held: ['00-09', '10-19'] });
    await store.putRows('people', [person(13)]);
    await store.putRows('jd_categories', [category('01'), category('11')]);
  };

  it('keeps people and categories of an area that left the held set but is still readable', async () => {
    const store = memoryStore();
    await directory(store);
    const { fetch, calls } = server([pulled(6, { purge: ['00-09'] }), pulled(7)]);
    const report = await run(store, fetch);
    expect(report.outcome).toBe('synced');
    expect(calls.map((call) => call.path)).toEqual(['/api/sync/pull', '/api/sync/pull']);
    expect((await store.listRows('people')).map((row) => row.id)).toEqual([idOf(13)]);
    expect((await store.listRows('jd_categories')).map((row) => row.code).sort()).toEqual([
      '01',
      '11',
    ]);
  });

  it('purges people and categories in the same sync once their area is no longer readable', async () => {
    const store = memoryStore();
    await directory(store);
    const { fetch } = server([pulled(6, { purge: ['00-09'] }), pulled(7, { purge: ['00-09'] })]);
    await run(store, fetch);
    expect(await store.listRows('people')).toEqual([]);
    expect((await store.listRows('jd_categories')).map((row) => row.code)).toEqual(['11']);
  });
});

describe('one sync of a copy whose owner must be checked', () => {
  it('clears the owner check once a pull succeeds', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, signedOut: true, checkOwner: true });
    await run(store, server([pulled(6)]).fetch);
    expect(await store.getMeta()).toMatchObject({ signedOut: false, checkOwner: false });
  });
});

describe('one sync of a copy that belongs to someone else', () => {
  it('erases the other person’s copy and outbox when the server refuses its pull, then registers for whoever is signed in', async () => {
    const store = memoryStore();
    const other = { id: idOf(88), name: 'Bea Other' };
    await store.putMeta({ ...ready, replicaId: idOf(77), person: other });
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
    const { fetch, calls } = server(
      [refused('not_permitted', 403), pulled(1)],
      registered,
      (_path, body) => accepted(String(new Map(Object.entries(body as object)).get('requestId'))),
    );
    const report = await run(store, fetch);
    expect(calls.map((call) => call.path)).toEqual([
      '/api/sync/pull',
      '/api/sync/replicas',
      '/api/sync/pull',
    ]);
    expect(await store.listRows('pages')).toEqual([]);
    expect(await store.listOutbox()).toEqual([]);
    expect(await store.getMeta()).toMatchObject({
      replicaId,
      person: { id: personId, name: 'Ana Silva' },
    });
    expect(report).toMatchObject({ outcome: 'synced', erased: true });
  });

  it('erases a refused copy and stops when the signed-in person may not register one either', async () => {
    const store = memoryStore();
    await store.putMeta({ ...ready, replicaId: idOf(77) });
    await store.putRows('pages', [page(1)]);
    const report = await run(store, fakeServer(() => refused('not_permitted', 403)).fetch);
    expect(await store.listRows('pages')).toEqual([]);
    expect(report.erased).toBe(true);
  });
});
