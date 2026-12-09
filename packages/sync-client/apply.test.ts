import { describe, expect, it } from 'vitest';
import { applyPull, type PulledReply } from './apply.ts';
import { memoryStore } from './memory-store.ts';
import { emptyMeta } from './store.ts';
import { category, idOf, page, pageComment, person, replicaId, task } from './testing/rows.ts';

const cursor = 'eyJ0eCI6IjEwMjQiLCJzZXEiOiI3IiwiYm9vdCI6bnVsbH0';
const meta = { ...emptyMeta, replicaId, cursor: 'old', held: ['10-19' as const, '20-29' as const] };

function reply(change: Partial<PulledReply> = {}): PulledReply {
  return {
    status: 'ok',
    protocol: 1,
    cursor,
    areas: ['10-19'],
    purge: [],
    upserts: {},
    deletes: [],
    more: false,
    syncedAt: '2026-12-08T09:30:00.000Z',
    maxOfflineDays: 20,
    cacheDays: 5,
    holds: [{ area: '70-79', until: '2026-12-20T00:00:00.000Z' }],
    ...change,
  };
}

describe('applying a pull reply', () => {
  it('stores every upserted row and removes every deleted one', async () => {
    const store = memoryStore();
    await store.putRows('pages', [page(1), page(2)]);
    await applyPull(
      store,
      meta,
      reply({
        upserts: {
          pages: [page(3)],
          tasks: [task(4)],
          jd_categories: [category('11')],
          people: [person(5)],
        },
        deletes: [
          { table: 'pages', key: idOf(1) },
          { table: 'jd_categories', key: '12' },
        ],
      }),
    );
    expect((await store.listRows('pages')).map((row) => row.id).sort()).toEqual([idOf(2), idOf(3)]);
    expect(await store.listRows('tasks')).toEqual([task(4)]);
    expect(await store.listRows('jd_categories')).toEqual([category('11')]);
    expect(await store.listRows('people')).toEqual([person(5)]);
  });

  it('purges the areas the reply names before it stores the upserts', async () => {
    const store = memoryStore();
    await store.putRows('pages', [page(1, { jdArea: '20-29' })]);
    await store.putRows('page_comments', [pageComment(2, idOf(1))]);
    await applyPull(store, meta, reply({ purge: ['20-29'], upserts: { pages: [page(3)] } }));
    expect((await store.listRows('pages')).map((row) => row.id)).toEqual([idOf(3)]);
    expect(await store.listRows('page_comments')).toEqual([]);
  });

  it('records the cursor, the areas held, the sync time, the server limits and the holds', async () => {
    const store = memoryStore();
    const next = await applyPull(store, { ...meta, signedOut: true }, reply());
    const expected = {
      ...meta,
      cursor,
      held: ['10-19'],
      lastSyncedAt: '2026-12-08T09:30:00.000Z',
      maxOfflineDays: 20,
      cacheDays: 5,
      holds: [{ area: '70-79', until: '2026-12-20T00:00:00.000Z' }],
      signedOut: false,
    };
    expect(next).toEqual(expected);
    expect(await store.getMeta()).toEqual(expected);
  });
});
