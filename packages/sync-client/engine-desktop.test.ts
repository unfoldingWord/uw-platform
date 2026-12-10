import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL, encodeSyncCursor } from '@uw/contracts';
import { syncOnce } from './engine.ts';
import { purgeLapsedHolds } from './holds.ts';
import { memoryStore } from './memory-store.ts';
import { emptyMeta, type ReplicaStore } from './store.ts';
import { entry, page, personId, replicaId } from './testing/rows.ts';
import { fakeServer, refused, type Answer } from './testing/server.ts';

const now = new Date('2026-12-08T10:00:00.000Z');
const cursor = encodeSyncCursor({ tx: '100', seq: '1', boot: null });
const until = '2026-12-10T00:00:00.000Z';

const registered: Answer = {
  status: 200,
  json: {
    status: 'accepted',
    protocol: SYNC_PROTOCOL,
    replicaId,
    cursor,
    person: { id: personId, name: 'Ana Silva' },
    maxOfflineDays: 30,
    cacheDays: 7,
  },
};

function pulled(change: Record<string, unknown> = {}): Answer {
  return {
    status: 200,
    json: {
      status: 'ok',
      protocol: SYNC_PROTOCOL,
      cursor,
      areas: ['10-19', '60-69'],
      purge: [],
      upserts: {},
      deletes: [],
      more: false,
      syncedAt: '2026-12-08T09:59:00.000Z',
      maxOfflineDays: 2,
      cacheDays: 7,
      holds: [{ area: '60-69', until }],
      ...change,
    },
  };
}

function run(store: ReplicaStore, register: Answer, pull: Answer = pulled(), at = now) {
  const { fetch, calls } = fakeServer((path) => (path.endsWith('/replicas') ? register : pull));
  const report = syncOnce({ fetch, store, now: () => at, platform: 'desktop', label: 'Desktop' });
  return { report, calls };
}

describe('a desktop copy syncs', () => {
  it('registers as a desktop and declares the protocol it speaks on every request', async () => {
    const store = memoryStore();
    const { report, calls } = run(store, registered);
    expect((await report).outcome).toBe('synced');
    expect(calls.map((call) => call.body)).toEqual([
      { protocol: SYNC_PROTOCOL, platform: 'desktop', label: 'Desktop' },
      { protocol: SYNC_PROTOCOL, replicaId, cursor, held: [] },
    ]);
    expect((await store.getMeta())?.holds).toEqual([{ area: '60-69', until }]);
  });
});

describe('a copy that speaks another protocol', () => {
  it.each([
    [
      'a register reply of a newer protocol',
      { ...registered, json: { ...(registered as { json: object }).json, protocol: 2 } },
    ],
    [
      'a register reply it cannot read',
      { status: 200, json: { status: 'accepted', shape: 'new' } },
    ],
    ['a refusal of its request as malformed', refused('malformed_command', 400)],
  ])('says it needs an update on %s', async (_label, answer) => {
    const { report } = run(memoryStore(), answer as Answer);
    expect(await report).toMatchObject({ outcome: 'update_needed', reason: null });
  });

  it('says it needs an update on a pull reply of another protocol, and keeps its copy', async () => {
    const store = memoryStore();
    await store.putMeta({ ...emptyMeta, replicaId, cursor, held: ['10-19'] });
    await store.putRows('pages', [page(1)]);
    const { report } = run(store, registered, pulled({ protocol: 2, extra: true }));
    expect((await report).outcome).toBe('update_needed');
    expect(await store.listRows('pages')).toHaveLength(1);
  });
});

describe('a copy whose stored cursor is damaged', () => {
  it('erases its rows, keeps its outbox and registers again instead of asking for an update', async () => {
    const store = memoryStore();
    await store.putMeta({ ...emptyMeta, replicaId, cursor: 'damaged', held: ['10-19'] });
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
    const { report, calls } = run(store, registered);
    expect((await report).outcome).not.toBe('update_needed');
    expect(calls.map((call) => call.body)[0]).toEqual({
      protocol: SYNC_PROTOCOL,
      platform: 'desktop',
      label: 'Desktop',
    });
    expect(await store.listRows('pages')).toEqual([]);
    expect(await store.getOutbox(entry(1).id)).toBeDefined();
  });
});

describe('a sensitive hold on the device', () => {
  const held = {
    ...emptyMeta,
    replicaId,
    cursor,
    held: ['10-19' as const, '60-69' as const],
    lastSyncedAt: '2026-12-08T09:00:00.000Z',
    holds: [{ area: '60-69' as const, until }],
  };

  it('purges a held area at its end even with no network, and keeps the rest', async () => {
    const store = memoryStore();
    await store.putMeta(held);
    await store.putRows('pages', [page(1), page(2, { jdArea: '60-69' })]);
    const later = new Date('2026-12-10T00:00:01.000Z');
    expect(await purgeLapsedHolds(store, later)).toEqual(['60-69']);
    expect((await store.listRows('pages')).map((row) => row.jdArea)).toEqual(['10-19']);
    expect(await store.getMeta()).toMatchObject({ held: ['10-19'], holds: [] });
  });

  it('keeps a held area before its end', async () => {
    const store = memoryStore();
    await store.putMeta(held);
    await store.putRows('pages', [page(2, { jdArea: '60-69' })]);
    expect(await purgeLapsedHolds(store, now)).toEqual([]);
    expect(await store.listRows('pages')).toHaveLength(1);
  });

  it('purges a lapsed hold at the start of a sync that finds no network', async () => {
    const store = memoryStore();
    await store.putMeta(held);
    await store.putRows('pages', [page(2, { jdArea: '60-69' })]);
    const { fetch } = fakeServer(() => 'network');
    const later = new Date('2026-12-10T00:00:01.000Z');
    const report = await syncOnce({
      fetch,
      store,
      now: () => later,
      platform: 'desktop',
      label: 'D',
    });
    expect(report.outcome).toBe('offline');
    expect(await store.listRows('pages')).toEqual([]);
  });
});
