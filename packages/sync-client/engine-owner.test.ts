import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { syncOnce } from './engine.ts';
import { openIdbStore } from './idb-store.ts';
import type { ReplicaStore } from './store.ts';
import {
  alice,
  aliceEdit,
  aliceMeta,
  bob,
  commandsIn,
  shared,
  signedInAs,
} from './testing/owner.ts';
import { fakeServer } from './testing/server.ts';

const now = new Date('2026-12-08T10:00:00.000Z');

async function aliceCopy(cursor: string, waiting = true): Promise<ReplicaStore> {
  const store = await openIdbStore(new IDBFactory(), 'uw-replica-owner');
  await store.putMeta({ ...aliceMeta, cursor, signedOut: true });
  await store.putRows('pages', [shared]);
  if (waiting) await store.putOutbox(aliceEdit);
  return store;
}

async function syncAs(store: ReplicaStore, person: typeof alice) {
  const { fetch, calls } = signedInAs(person);
  const report = await syncOnce({ fetch, store, now: () => now, platform: 'browser', label: 'B' });
  return { report, commands: commandsIn(calls) };
}

async function registrationInterrupted(store: ReplicaStore): Promise<void> {
  const { fetch } = fakeServer(() => 'network');
  await syncOnce({ fetch, store, now: () => now, platform: 'browser', label: 'B' });
}

describe('a browser copy whose cursor an update can no longer read', () => {
  it('never sends its outbox as another person who signs in', async () => {
    const store = await aliceCopy('unreadable');
    const { report, commands } = await syncAs(store, bob);
    expect(commands).toEqual([]);
    expect(report.sent).toBe(0);
    expect(await store.listOutbox()).toEqual([]);
  });

  it('never sends it as another person after the registration was cut off', async () => {
    const store = await aliceCopy('unreadable');
    await registrationInterrupted(store);
    expect((await store.getMeta())?.checkOwner).toBe(true);
    const { commands } = await syncAs(store, bob);
    expect(commands).toEqual([]);
    expect(await store.listOutbox()).toEqual([]);
  });

  it('still replays it for the same person after the registration was cut off', async () => {
    const store = await aliceCopy('unreadable');
    await registrationInterrupted(store);
    const { commands } = await syncAs(store, alice);
    expect(commands.map((call) => call.body)).toEqual([aliceEdit.body]);
  });

  it('erases the copy for another person even with no outbox waiting', async () => {
    const store = await aliceCopy('unreadable', false);
    const { report } = await syncAs(store, bob);
    expect(report.erased).toBe(true);
    expect(await store.getOwner()).toBe(bob.id);
  });

  it('keeps the copy for the same person with no outbox waiting', async () => {
    const store = await aliceCopy('unreadable', false);
    const { report } = await syncAs(store, alice);
    expect(report.erased).toBe(false);
  });
});
