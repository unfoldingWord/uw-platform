import { describe, expect, it } from 'vitest';
import { emptyMeta } from '@uw/sync-client/store';
import { entry, idOf, page } from '@uw/sync-client/testing/rows';
import { contractMeta, storeContract } from '@uw/sync-client/testing/store-contract';
import { openSqliteStore } from './sqlite-store.ts';
import { useDiskStores } from './testing/disk.ts';

const { port, file } = useDiskStores();

storeContract('the SQLite store', () => openSqliteStore(port()));

describe('the SQLite store on disk', () => {
  it('keeps what it holds across a reopen of the same file', async () => {
    const path = file();
    const first = await openSqliteStore(port(path));
    await first.putMeta(contractMeta);
    await first.putRows('pages', [page(1)]);
    await first.putOutbox(entry(1));
    const second = await openSqliteStore(port(path));
    expect(await second.getMeta()).toEqual(contractMeta);
    expect(await second.getRow('pages', idOf(1))).toEqual(page(1));
    expect(await second.listOutbox()).toEqual([entry(1)]);
  });

  it('erases meta, rows and outbox in one transaction', async () => {
    const sql = port();
    const store = await openSqliteStore(sql);
    await store.putRows('pages', [page(1)]);
    sql.calls.splice(0);
    await store.erase();
    expect(sql.calls.filter((call) => call.kind !== 'all')).toEqual([
      {
        kind: 'batch',
        sql: expect.arrayContaining([expect.stringMatching(/^DELETE FROM outbox/)]),
      },
    ]);
  });
});

describe('the SQLite store across an app update', () => {
  async function filledAt(path: string, version: string) {
    const store = await openSqliteStore(port(path), version);
    await store.putMeta(contractMeta);
    await store.putRows('pages', [page(1)]);
    await store.putOutbox(entry(1));
  }

  it('keeps everything when the local schema is unchanged', async () => {
    const path = file();
    await filledAt(path, 'one');
    const again = await openSqliteStore(port(path), 'one');
    expect(await again.getMeta()).toEqual(contractMeta);
    expect(await again.listRows('pages')).toEqual([page(1)]);
  });

  it('erases its rows and meta but keeps the outbox when the local schema changed', async () => {
    const path = file();
    await filledAt(path, 'one');
    const again = await openSqliteStore(port(path), 'two');
    expect(await again.getMeta()).toEqual({ ...emptyMeta, checkOwner: true });
    expect(await again.listRows('pages')).toEqual([]);
    expect(await again.listOutbox()).toEqual([entry(1)]);
    const third = await openSqliteStore(port(path), 'two');
    expect(await third.listOutbox()).toEqual([entry(1)]);
  });

  it('keeps the outbox owner through a schema change, and forgets it on erase', async () => {
    const path = file();
    await filledAt(path, 'one');
    const again = await openSqliteStore(port(path), 'two');
    expect(await again.getOwner()).toBe(contractMeta.person.id);
    await again.erase();
    expect(await again.getOwner()).toBeNull();
  });

  it('remembers a revoked or signed-out copy through a schema change', async () => {
    const path = file();
    const store = await openSqliteStore(port(path), 'one');
    await store.putMeta({ ...contractMeta, revoked: true, signedOut: true });
    const again = await openSqliteStore(port(path), 'two');
    expect(await again.getMeta()).toEqual({ ...emptyMeta, revoked: true, signedOut: true });
  });
});
