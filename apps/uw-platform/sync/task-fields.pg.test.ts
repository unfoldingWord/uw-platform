import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { collectionsAt } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  pageIn,
  personWith,
  registered,
  syncUntilDone,
  taskIn,
  viewed,
} from '../testing/sync-world.ts';

const rowAreaEditors = { steward: null, role: 'editor', owner: false };

async function priorityForRowAreaEditors(db: Database): Promise<void> {
  const definition = sql`definition || ${JSON.stringify({
    classification: 'restricted',
    rule: rowAreaEditors,
  })}::jsonb`;
  await db.execute(sql`
    UPDATE collection_properties
    SET classification = 'restricted', definition = ${definition}
    WHERE key = 'priority'
      AND collection_id = (SELECT id FROM collections WHERE key = 'tasks')`);
}

async function sendsPriorityByRowArea(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  await priorityForRowAreaEditors(db);
  const admin = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  const reader = await personWith(db, 'rea', [
    { role: 'editor', area: '80-89' },
    { role: 'viewer', area: '30-39' },
    { role: 'viewer', area: '00-09' },
  ]);
  const edited = await taskIn(db, admin, '80-89', 'Edit the guide');
  const viewedOnly = await taskIn(db, admin, '30-39', 'Read the plan');
  await db.execute(sql`UPDATE tasks SET priority = 'high'`);
  await viewed(db, reader, await pageIn(db, '80-89', 'Guide'));
  await viewed(db, reader, await pageIn(db, '30-39', 'Plan'));
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const synced = await syncUntilDone(call, replicaId, { cursor, held: [] });
  const tasks = synced.rows.get('tasks');
  expect(tasks?.get(edited)).toMatchObject({ priority: 'high' });
  expect(tasks?.get(viewedOnly)).toBeDefined();
  expect(tasks?.get(viewedOnly)).not.toHaveProperty('priority');
}

describe.skipIf(!testServer)('the sync pull of task fields', () => {
  it('OF-3 a task field whose rule follows the row’s area is sent only on rows of an area that grants it', () =>
    withAppDatabase(sendsPriorityByRowArea));
});
