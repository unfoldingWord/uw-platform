import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { setFavourite } from '../pages/favourites.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  pageIn,
  personWith,
  registered,
  syncAt,
  syncUntilDone,
  taskIn,
  viewed,
} from '../testing/sync-world.ts';
import { heldAreasOf } from './interest.ts';

const DAY = 24 * 60 * 60 * 1000;

async function followsBrowsing(db: Database): Promise<void> {
  const person = await personWith(db, 'rea', [{ role: 'editor', area: null }]);
  const other = await personWith(db, 'oth', [{ role: 'editor', area: null }]);
  await viewed(db, person, await pageIn(db, '80-89', 'Recent view'));
  await viewed(
    db,
    person,
    await pageIn(db, '50-59', 'Old view'),
    new Date(syncAt.getTime() - 31 * DAY),
  );
  await viewed(db, person, await pageIn(db, '60-69', 'Sensitive view'));
  await viewed(db, person, await pageIn(db, '70-79', 'Sensitive view'));
  expect(
    await setFavourite(db, person, { pageId: await pageIn(db, '20-29', 'Fav'), on: true }, syncAt),
  ).toBe(true);
  await taskIn(db, person, '40-49', 'Created and open');
  const done = await taskIn(db, person, '10-19', 'Created and done');
  await db.execute(sql`UPDATE tasks SET status = 'done' WHERE id = ${done}`);
  const assigned = await taskIn(db, other, '30-39', 'Assigned');
  await db.execute(
    sql`UPDATE tasks SET assignees = ARRAY[${person.personId}]::uuid[], status = 'open' WHERE id = ${assigned}`,
  );
  const dismissed = await taskIn(db, other, '90-99', 'Assigned and dismissed');
  await db.execute(
    sql`UPDATE tasks SET assignees = ARRAY[${person.personId}]::uuid[], status = 'dismissed' WHERE id = ${dismissed}`,
  );
  const held = await heldAreasOf(db, person, syncAt);
  expect([...held].sort()).toEqual(['20-29', '30-39', '40-49', '80-89']);
}

async function keepsReadableOnly(db: Database): Promise<void> {
  const person = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  await viewed(db, person, await pageIn(db, '80-89', 'Readable'));
  await viewed(db, person, await pageIn(db, '30-39', 'Not readable'));
  expect(await heldAreasOf(db, person, syncAt)).toEqual(['80-89']);
}

async function sendsHeldAreasOnPull(db: Database): Promise<void> {
  const person = await personWith(db, 'rea', [{ role: 'admin', area: null }]);
  await viewed(db, person, await pageIn(db, '60-69', 'Sensitive'));
  await viewed(db, person, await pageIn(db, '80-89', 'Ordinary'));
  const call = caller(db, person);
  const { replicaId, cursor } = await registered(call);
  const synced = await syncUntilDone(call, replicaId, { cursor, held: ['60-69'] });
  expect(synced.areas).toEqual(['80-89']);
  expect(synced.purged).toContain('60-69');
  const rows = await db.execute<{ areas: string[] }>(
    sql`SELECT array_to_json(areas) AS areas FROM replicas WHERE id = ${replicaId}`,
  );
  expect([...rows]).toEqual([{ areas: ['80-89'] }]);
}

describe.skipIf(!testServer)(
  'OF-8 held areas follow the person’s page views, favourites and tasks, and never include a sensitive area',
  () => {
    it('counts views of the last 30 days, favourites, and open tasks made by or given to the person', () =>
      withAppDatabase(followsBrowsing));

    it('keeps only the areas the person may read', () => withAppDatabase(keepsReadableOnly));

    it('records the held areas on the replica and purges a sensitive area a client claims', () =>
      withAppDatabase(sendsHeldAreasOnPull));
  },
);
