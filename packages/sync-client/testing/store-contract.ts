import { describe, expect, it } from 'vitest';
import { purgeUnreadable } from '../purge.ts';
import { emptyMeta, type ReplicaStore } from '../store.ts';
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
} from './rows.ts';

type OpenStore = () => Promise<ReplicaStore>;

export const contractMeta = {
  ...emptyMeta,
  replicaId,
  cursor: 'eyJ0eCI6IjEwMjQiLCJzZXEiOiI3IiwiYm9vdCI6bnVsbH0',
  person: { id: personId, name: 'Ana Silva' },
  held: ['10-19' as const],
  lastSyncedAt: '2026-12-08T09:00:00.000Z',
};

type Table = Parameters<ReplicaStore['listRows']>[0];

async function keysOf(store: ReplicaStore, table: Table): Promise<string[]> {
  return (await store.listRows(table)).map((row) => ('id' in row ? row.id : row.code));
}

function rowsContract(open: OpenStore): void {
  it('has no meta until one is put, then returns what was put', async () => {
    const store = await open();
    expect(await store.getMeta()).toBeNull();
    await store.putMeta(contractMeta);
    expect(await store.getMeta()).toEqual(contractMeta);
  });

  it('puts, replaces, reads and lists rows by table, keying categories by code', async () => {
    const store = await open();
    await store.putRows('pages', [page(1), page(2)]);
    await store.putRows('pages', [page(1, { title: 'Renamed' })]);
    await store.putRows('jd_categories', [category('11')]);
    expect((await store.getRow('pages', idOf(1)))?.title).toBe('Renamed');
    expect(await store.getRow('pages', idOf(3))).toBeNull();
    expect((await keysOf(store, 'pages')).sort()).toEqual([idOf(1), idOf(2)]);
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
      store.putRows('pages', [page(2), { ...page(1), jdArea: '1-9' as '10-19' }]),
    ).rejects.toThrow();
    expect(await store.listRows('pages')).toEqual([]);
  });
}

function indexContract(open: OpenStore): void {
  it('lists pages by area and collection, tasks by area and comments by their task or page', async () => {
    const store = await open();
    await store.putRows('pages', [page(1), page(2, { jdArea: '20-29', collectionId: idOf(50) })]);
    await store.putRows('tasks', [task(3), task(4, { jdArea: '20-29' })]);
    await store.putRows('task_comments', [taskComment(5, idOf(3)), taskComment(6, idOf(4))]);
    await store.putRows('page_comments', [pageComment(7, idOf(1))]);
    const ids = async (rows: Promise<{ id: string }[]>) => (await rows).map((row) => row.id);
    expect(await ids(store.listByIndex('pages_by_area', '20-29'))).toEqual([idOf(2)]);
    expect(await ids(store.listByIndex('pages_by_collection', idOf(50)))).toEqual([idOf(2)]);
    expect(await ids(store.listByIndex('tasks_by_area', '10-19'))).toEqual([idOf(3)]);
    expect(await ids(store.listByIndex('task_comments_by_task', idOf(4)))).toEqual([idOf(6)]);
    expect(await ids(store.listByIndex('page_comments_by_page', idOf(1)))).toEqual([idOf(7)]);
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
    expect(await keysOf(store, 'pages')).toEqual([idOf(1)]);
    expect(await keysOf(store, 'tasks')).toEqual([idOf(4)]);
    expect(await keysOf(store, 'page_comments')).toEqual([idOf(6)]);
    expect(await keysOf(store, 'task_comments')).toEqual([idOf(8)]);
    expect(await keysOf(store, 'collections')).toEqual([idOf(10)]);
    expect(await keysOf(store, 'collection_properties')).toEqual([idOf(12)]);
    expect((await keysOf(store, 'jd_categories')).sort()).toEqual(['01', '11', '21']);
    expect(await keysOf(store, 'people')).toEqual([idOf(13)]);
  });

  it('purges the person directory and the categories of areas that are no longer readable', async () => {
    const store = await open();
    await store.putRows('jd_categories', [category('01'), category('11'), category('81')]);
    await store.putRows('people', [person(13), person(14)]);
    await purgeUnreadable(store, ['00-09', '10-19']);
    expect(await keysOf(store, 'jd_categories')).toEqual(['81']);
    expect(await store.listRows('people')).toEqual([]);
  });
}

function outboxContract(open: OpenStore): void {
  it('keeps outbox entries in recorded order, reads one and deletes one', async () => {
    const store = await open();
    await store.putOutbox(entry(3));
    await store.putOutbox(entry(1));
    await store.putOutbox(entry(2));
    expect((await store.listOutbox()).map((item) => item.id)).toEqual(
      [1, 2, 3].map((n) => entry(n).id),
    );
    expect(await store.getOutbox(entry(2).id)).toEqual(entry(2));
    await store.deleteOutbox(entry(2).id);
    expect(await store.getOutbox(entry(2).id)).toBeNull();
  });

  it('replaces an outbox entry put again under the same id', async () => {
    const store = await open();
    await store.putOutbox(entry(1));
    await store.putOutbox(entry(1, { state: 'held' }));
    expect(await store.listOutbox()).toEqual([entry(1, { state: 'held' })]);
  });

  it('refuses an outbox entry whose body names another request id', async () => {
    const store = await open();
    await expect(store.putOutbox(entry(1, { body: { requestId: idOf(77) } }))).rejects.toThrow();
  });
}

async function filled(open: OpenStore): Promise<ReplicaStore> {
  const store = await open();
  await store.putMeta(contractMeta);
  await store.putRows('pages', [page(1)]);
  await store.putRows('people', [person(2)]);
  await store.putOutbox(entry(1));
  return store;
}

function eraseContract(open: OpenStore): void {
  it('erases meta, every row and the outbox', async () => {
    const store = await filled(open);
    await store.erase();
    expect(await store.getMeta()).toBeNull();
    expect(await store.listRows('pages')).toEqual([]);
    expect(await store.listRows('people')).toEqual([]);
    expect(await store.listOutbox()).toEqual([]);
  });

  it('erases meta and every row in one step and keeps the outbox', async () => {
    const store = await filled(open);
    await store.eraseRowsKeepOutbox();
    expect(await store.getMeta()).toBeNull();
    expect(await store.listRows('pages')).toEqual([]);
    expect(await store.listRows('people')).toEqual([]);
    expect(await store.listOutbox()).toEqual([entry(1)]);
  });

  it('keeps the outbox owner with the outbox, and forgets it only when the outbox goes', async () => {
    const store = await filled(open);
    expect(await store.getOwner()).toBeNull();
    await store.putOwner(personId);
    await store.eraseRowsKeepOutbox();
    expect(await store.getOwner()).toBe(personId);
    await store.erase();
    expect(await store.getOwner()).toBeNull();
  });

  it('keeps the deadline of the last sync with the outbox, and forgets it only on erase', async () => {
    const store = await filled(open);
    const deadline = { lastSyncedAt: contractMeta.lastSyncedAt, maxOfflineDays: 30 };
    expect(await store.getRetention()).toEqual(deadline);
    await store.eraseRowsKeepOutbox();
    await store.putMeta(emptyMeta);
    expect(await store.getRetention()).toEqual(deadline);
    await store.erase();
    expect(await store.getRetention()).toBeNull();
  });

  it('refuses an owner that is not a person id', async () => {
    const store = await open();
    await expect(store.putOwner('someone')).rejects.toThrow();
  });
}

export function storeContract(name: string, open: OpenStore): void {
  describe(`${name} keeps the replica store contract`, () => rowsContract(open));
  describe(`${name} lists and purges by index`, () => indexContract(open));
  describe(`${name} keeps an outbox`, () => outboxContract(open));
  describe(`${name} erases`, () => eraseContract(open));
}
