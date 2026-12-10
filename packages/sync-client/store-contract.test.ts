import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openIdbStore } from './idb-store.ts';
import { memoryStore } from './memory-store.ts';
import { idOf, page } from './testing/rows.ts';
import { contractMeta, storeContract } from './testing/store-contract.ts';

storeContract('the memory store', () => Promise.resolve(memoryStore()));
storeContract('the IndexedDB store', () => openIdbStore(new IDBFactory(), 'uw-replica-test'));

describe('the IndexedDB store', () => {
  it('keeps what it holds across a reopen of the same database', async () => {
    const factory = new IDBFactory();
    const first = await openIdbStore(factory, 'uw-replica-reopen');
    await first.putMeta(contractMeta);
    await first.putRows('pages', [page(1)]);
    const second = await openIdbStore(factory, 'uw-replica-reopen');
    expect(await second.getMeta()).toEqual(contractMeta);
    expect(await second.getRow('pages', idOf(1))).toEqual(page(1));
  });
});
