import { describe, expect, it } from 'vitest';
import { syncOnce } from '@uw/sync-client/engine';
import {
  alice,
  aliceEdit,
  aliceMeta,
  bob,
  commandsIn,
  shared,
  signedInAs,
} from '@uw/sync-client/testing/owner';
import { openSqliteStore } from './sqlite-store.ts';
import { useDiskStores } from './testing/disk.ts';

const { port, file } = useDiskStores();

const now = new Date('2026-12-08T10:00:00.000Z');

async function aliceCopyAfterUpdate(path: string) {
  const before = await openSqliteStore(port(path), 'one');
  await before.putMeta({ ...aliceMeta, signedOut: true });
  await before.putRows('pages', [shared]);
  await before.putOutbox(aliceEdit);
  return openSqliteStore(port(path), 'two');
}

async function signInAs(person: typeof alice) {
  const store = await aliceCopyAfterUpdate(file());
  const { fetch, calls } = signedInAs(person);
  const report = await syncOnce({ fetch, store, now: () => now, platform: 'desktop', label: 'D' });
  return { store, report, commands: commandsIn(calls) };
}

describe('an outbox kept through a local schema change', () => {
  it('is never sent as another person who signs in after the update', async () => {
    const { store, report, commands } = await signInAs(bob);
    expect(commands).toEqual([]);
    expect(report.sent).toBe(0);
    expect(await store.listOutbox()).toEqual([]);
    expect((await store.getMeta())?.person).toEqual(bob);
  });

  it('still replays for the same person signing back in after the update', async () => {
    const { report, commands } = await signInAs(alice);
    expect(commands.map((call) => call.body)).toEqual([aliceEdit.body]);
    expect(report.sent).toBe(1);
  });

  it('hides the kept outbox until a sync shows whose it is', async () => {
    const store = await aliceCopyAfterUpdate(file());
    expect((await store.getMeta())?.checkOwner).toBe(true);
  });
});
