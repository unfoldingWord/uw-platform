import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openIdbStore } from './idb-store.ts';
import { memoryStore } from './memory-store.ts';
import { purgeUnreadable } from './purge.ts';
import { emptyMeta, type ReplicaStore } from './store.ts';
import {
  category,
  collection,
  entry,
  idOf,
  page,
  pageComment,
  person,
  personId,
  property,
  replicaId,
  task,
  taskComment,
} from './testing/rows.ts';

const adapters: [string, () => Promise<ReplicaStore>][] = [
  ['the memory store', () => Promise.resolve(memoryStore())],
  ['the IndexedDB store', () => openIdbStore(new IDBFactory(), 'uw-replica-test')],
];

const meta = {
  ...emptyMeta,
  replicaId,
  cursor: 'eyJ0eCI6IjEwMjQiLCJzZXEiOiI3IiwiYm9vdCI6bnVsbH0',
  person: { id: personId, name: 'Ana Silva' },
  held: ['10-19' as const],
  lastSyncedAt: '2026-12-08T09:00:00.000Z',
};

describe.each(adapters)('%s keeps the replica store contract', (_name, open) => {
  it('has no meta until one is put, then returns what was put', async () => {
    const store = await open();
    expect(await store.getMeta()).toBeNull();
    await store.putMeta(meta);
    expect(await store.getMeta()).toEqual(meta);
  });

  it('puts, replaces, reads and lists rows by table, keying categories by code', async () => {
    const store = await open();
    await store.putRows('pages', [page(1), page(2)]);
    await store.putRows('pages', [page(1, { title: 'Renamed' })]);
    await store.putRows('jd_categories', [category('11')]);
    expect((await store.getRow('pages', idOf(1)))?.title).toBe('Renamed');
    expect(await store.getRow('pages', idOf(3))).toBeNull();
    expect((await store.listRows('pages')).map((row) => row.id).sort()).toEqual([idOf(1), idOf(2)]);
    expect(await store.getRow('jd_categories', '11')).toEqual(category('11'));
  });

  it('deletes rows by key and ignores a key it does not hold', async () => {
    const store = await open();
    await store.putRows('people', [person(1), person(2)]);
    await store.deleteRows('people', [idOf(1), idOf(99)]);
    expect(await store.listRows('people')).toEqual([person(2)]);
  });

  it('refuses a row its table schema refuses', async () => {
    const store = await open();
    await expect(
      store.putRows('pages', [{ ...page(1), jdArea: '1-9' as '10-19' }]),
    ).rejects.toThrow();
    expect(await store.listRows('pages')).toEqual([]);
  });
});

describe.each(adapters)('%s lists and purges by index', (_name, open) => {
  it('lists pages by area and collection, tasks by area and comments by their task or page', async () => {
    const store = await open();
    await store.putRows('pages', [page(1), page(2, { jdArea: '20-29', collectionId: idOf(50) })]);
    await store.putRows('tasks', [task(3), task(4, { jdArea: '20-29' })]);
    await store.putRows('task_comments', [taskComment(5, idOf(3)), taskComment(6, idOf(4))]);
    await store.putRows('page_comments', [pageComment(7, idOf(1))]);
    expect((await store.listByIndex('pages_by_area', '20-29')).map((r) => r.id)).toEqual([idOf(2)]);
    expect((await store.listByIndex('pages_by_collection', idOf(50))).map((r) => r.id)).toEqual([
      idOf(2),
    ]);
    expect((await store.listByIndex('tasks_by_area', '10-19')).map((r) => r.id)).toEqual([idOf(3)]);
    expect((await store.listByIndex('task_comments_by_task', idOf(4))).map((r) => r.id)).toEqual([
      idOf(6),
    ]);
    expect((await store.listByIndex('page_comments_by_page', idOf(1))).map((r) => r.id)).toEqual([
      idOf(7),
    ]);
  });

  it('purges an area with the comments and properties that hang from it, and keeps the rest', async () => {
    const store = await open();
    await store.putRows('pages', [page(1), page(2, { jdArea: '20-29' })]);
    await store.putRows('tasks', [task(3, { jdArea: '20-29' }), task(4)]);
    await store.putRows('page_comments', [pageComment(5, idOf(2)), pageComment(6, idOf(1))]);
    await store.putRows('task_comments', [taskComment(7, idOf(3)), taskComment(8, idOf(4))]);
    await store.putRows('collections', [collection(9, '20-29'), collection(10)]);
    await store.putRows('collection_properties', [property(11, idOf(9)), property(12, idOf(10))]);
    await store.putRows('jd_categories', [category('21'), category('11'), category('01')]);
    await store.putRows('people', [person(13)]);
    await store.purgeAreas(['20-29']);
    const ids = async (table: Parameters<ReplicaStore['listRows']>[0]) =>
      (await store.listRows(table)).map((row) => ('id' in row ? row.id : row.code));
    expect(await ids('pages')).toEqual([idOf(1)]);
    expect(await ids('tasks')).toEqual([idOf(4)]);
    expect(await ids('page_comments')).toEqual([idOf(6)]);
    expect(await ids('task_comments')).toEqual([idOf(8)]);
    expect(await ids('collections')).toEqual([idOf(10)]);
    expect(await ids('collection_properties')).toEqual([idOf(12)]);
    expect((await ids('jd_categories')).sort()).toEqual(['01', '11', '21']);
    expect(await ids('people')).toEqual([idOf(13)]);
  });

  it('purges the person directory and the categories of areas that are no longer readable', async () => {
    const store = await open();
    await store.putRows('jd_categories', [category('01'), category('11'), category('81')]);
    await store.putRows('people', [person(13), person(14)]);
    await purgeUnreadable(store, ['00-09', '10-19']);
    expect((await store.listRows('jd_categories')).map((row) => row.code)).toEqual(['81']);
    expect(await store.listRows('people')).toEqual([]);
  });
});

describe.each(adapters)('%s keeps an outbox and erases', (_name, open) => {
  it('keeps outbox entries in recorded order, reads one and deletes one', async () => {
    const store = await open();
    await store.putOutbox(entry(3));
    await store.putOutbox(entry(1));
    await store.putOutbox(entry(2));
    expect((await store.listOutbox()).map((item) => item.id)).toEqual([
      entry(1).id,
      entry(2).id,
      entry(3).id,
    ]);
    expect(await store.getOutbox(entry(2).id)).toEqual(entry(2));
    await store.deleteOutbox(entry(2).id);
    expect(await store.getOutbox(entry(2).id)).toBeNull();
  });

  it('refuses an outbox entry whose body names another request id', async () => {
    const store = await open();
    await expect(store.putOutbox(entry(1, { body: { requestId: idOf(77) } }))).rejects.toThrow();
  });

  it('erases meta, every row and the outbox', async () => {
    const store = await open();
    await store.putMeta(meta);
    await store.putRows('pages', [page(1)]);
    await store.putRows('people', [person(2)]);
    await store.putOutbox(entry(1));
    await store.erase();
    expect(await store.getMeta()).toBeNull();
    expect(await store.listRows('pages')).toEqual([]);
    expect(await store.listRows('people')).toEqual([]);
    expect(await store.listOutbox()).toEqual([]);
  });
});

describe('the IndexedDB store', () => {
  it('keeps what it holds across a reopen of the same database', async () => {
    const factory = new IDBFactory();
    const first = await openIdbStore(factory, 'uw-replica-reopen');
    await first.putMeta(meta);
    await first.putRows('pages', [page(1)]);
    const second = await openIdbStore(factory, 'uw-replica-reopen');
    expect(await second.getMeta()).toEqual(meta);
    expect(await second.getRow('pages', idOf(1))).toEqual(page(1));
  });
});
