import { describe, expect, it } from 'vitest';
import { cacheExpired, readableRow, readableRows } from './cache.ts';
import { memoryStore } from './memory-store.ts';
import { emptyMeta } from './store.ts';
import { page, person } from './testing/rows.ts';

const synced = { ...emptyMeta, lastSyncedAt: '2026-12-01T00:00:00.000Z', cacheDays: 7 };
const day = (n: number) => new Date(Date.parse('2026-12-01T00:00:00.000Z') + n * 86_400_000);

describe('cache_readonly rows', () => {
  it('expire once more than the cache days have passed since the last sync', () => {
    expect(cacheExpired(synced, day(7))).toBe(false);
    expect(cacheExpired(synced, day(7.01))).toBe(true);
    expect(cacheExpired(emptyMeta, day(100))).toBe(false);
  });

  it('hides people once expired and keeps synced tables', async () => {
    const store = memoryStore();
    await store.putRows('people', [person(1)]);
    await store.putRows('pages', [page(2)]);
    expect(await readableRows(store, 'people', synced, day(1))).toEqual([person(1)]);
    expect(await readableRows(store, 'people', synced, day(8))).toEqual([]);
    expect(await readableRows(store, 'pages', synced, day(8))).toEqual([page(2)]);
  });

  it('hides one person read by key once expired', async () => {
    const store = memoryStore();
    await store.putRows('people', [person(1)]);
    await store.putRows('pages', [page(2)]);
    expect(await readableRow(store, 'people', person(1).id, synced, day(1))).toEqual(person(1));
    expect(await readableRow(store, 'people', person(1).id, synced, day(8))).toBeNull();
    expect(await readableRow(store, 'pages', page(2).id, synced, day(8))).toEqual(page(2));
  });
});
