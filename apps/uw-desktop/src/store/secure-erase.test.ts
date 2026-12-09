import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { purgeLapsedHolds } from '@uw/sync-client/holds';
import { purgeUnreadable } from '@uw/sync-client/purge';
import { contractMeta } from '@uw/sync-client/testing/store-contract';
import { collection, idOf, page, pageComment, property, task } from '@uw/sync-client/testing/rows';
import { openSqliteStore } from './sqlite-store.ts';
import { useDiskStores } from './testing/disk.ts';

const { port, file } = useDiskStores();

function onDisk(path: string, marker: string): boolean {
  return [path, `${path}-wal`].some(
    (name) => existsSync(name) && readFileSync(name).includes(Buffer.from(marker)),
  );
}

async function storeOnDisk() {
  const path = file();
  const sql = port(path);
  return { path, sql, store: await openSqliteStore(sql) };
}

describe('the SQLite store erases securely however rows leave it', () => {
  it('leaves no trace of erased rows in the file or its write-ahead log', async () => {
    const { path, store } = await storeOnDisk();
    await store.putRows('pages', [page(1, { bodyMd: 'marker-erased-page' })]);
    expect(onDisk(path, 'marker-erased-page')).toBe(true);
    await store.erase();
    expect(onDisk(path, 'marker-erased-page')).toBe(false);
  });

  it('leaves no trace of a purged area or of rows erased for a resync', async () => {
    const { path, store } = await storeOnDisk();
    await store.putRows('pages', [page(1, { jdArea: '60-69', bodyMd: 'marker-held-area' })]);
    await store.purgeAreas(['60-69']);
    expect(onDisk(path, 'marker-held-area')).toBe(false);
    await store.putRows('pages', [page(2, { bodyMd: 'marker-resync' })]);
    await store.eraseRowsKeepOutbox();
    expect(onDisk(path, 'marker-resync')).toBe(false);
  });

  it('leaves no trace of a row the server deleted', async () => {
    const { path, store } = await storeOnDisk();
    await store.putRows('pages', [page(1, { bodyMd: 'marker-deleted-row' })]);
    await store.deleteRows('pages', [idOf(1)]);
    expect(onDisk(path, 'marker-deleted-row')).toBe(false);
  });

  it('leaves no trace of the people directory once it can no longer be read', async () => {
    const { path, store } = await storeOnDisk();
    await store.putRows('people', [{ id: idOf(1), name: 'marker-person-name' }]);
    await purgeUnreadable(store, ['00-09']);
    expect(onDisk(path, 'marker-person-name')).toBe(false);
  });

  it('leaves no trace of the categories of a lapsed sensitive hold', async () => {
    const { path, store } = await storeOnDisk();
    const until = '2026-12-01T00:00:00.000Z';
    await store.putMeta({ ...contractMeta, holds: [{ area: '60-69', until }] });
    await store.putRows('jd_categories', [
      { code: '61', name: 'marker-held-category', updatedAt: until },
    ]);
    await store.putRows('pages', [page(1, { jdArea: '60-69', bodyMd: 'marker-held-page' })]);
    await purgeLapsedHolds(store, new Date('2026-12-02T00:00:00.000Z'));
    expect(onDisk(path, 'marker-held-category')).toBe(false);
    expect(onDisk(path, 'marker-held-page')).toBe(false);
  });
});

describe('the SQLite store purges an area', () => {
  it('in one transaction', async () => {
    const { sql, store } = await storeOnDisk();
    await store.putRows('pages', [page(1, { jdArea: '60-69' })]);
    await store.putRows('page_comments', [pageComment(1, idOf(1))]);
    await store.putRows('tasks', [task(2, { jdArea: '60-69' })]);
    await store.putRows('collections', [collection(3, '60-69')]);
    await store.putRows('collection_properties', [property(4, idOf(3))]);
    sql.calls.splice(0);
    await store.purgeAreas(['60-69']);
    expect(sql.calls.filter((call) => call.kind !== 'all')).toEqual([
      { kind: 'batch', sql: expect.any(Array) },
    ]);
    expect(sql.calls.find((call) => call.kind === 'batch')?.sql).toHaveLength(6);
  });

  it('leaves the store untouched when the purge cannot finish', async () => {
    const { sql, store } = await storeOnDisk();
    await store.putRows('pages', [page(1, { jdArea: '60-69' })]);
    await store.putRows('collections', [collection(3, '60-69')]);
    const batch = sql.batch;
    const failing = { sql: 'DELETE FROM missing_table', params: [] };
    sql.batch = async (statements) =>
      batch(
        statements.some((each) => each.params[0] === 'collections')
          ? [...statements, failing]
          : statements,
      );
    await expect(store.purgeAreas(['60-69'])).rejects.toThrow();
    sql.batch = batch;
    expect(await store.listRows('pages')).toHaveLength(1);
    expect(await store.listRows('collections')).toHaveLength(1);
  });
});
