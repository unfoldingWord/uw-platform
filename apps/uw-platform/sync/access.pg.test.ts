import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  SYNC_PROTOCOL,
  collectionDefinitionSchema,
  principalSchema,
  type Principal,
} from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { setProperty } from '../collections/rows.ts';
import { testPortfolio } from '../testing/collection-definitions.ts';
import { accepted, collectionsAt, defined, requestOf, rowIn } from '../testing/collections.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  pageIn,
  personWith,
  registered,
  syncUntilDone,
  taskIn,
  viewed,
  type SyncCall,
} from '../testing/sync-world.ts';

type Held = Map<string, Map<string, Record<string, unknown>>>;

type Pulled = {
  readonly status: string;
  readonly cursor: string;
  readonly areas: string[];
  readonly upserts: Record<string, Record<string, unknown>[]>;
  readonly deletes: { table: string; key: string }[];
  readonly more: boolean;
};

type Replica = { readonly id: string; cursor: string; held: string[]; rows: Held };

function absorb(rows: Held, reply: Pulled): void {
  for (const [table, list] of Object.entries(reply.upserts)) {
    const kept = rows.get(table) ?? new Map<string, Record<string, unknown>>();
    for (const row of list) kept.set(String(row['id'] ?? row['code']), row);
    rows.set(table, kept);
  }
  for (const gone of reply.deletes) rows.get(gone.table)?.delete(gone.key);
}

async function followed(call: SyncCall, replica: Replica): Promise<string[]> {
  const statuses: string[] = [];
  for (let rounds = 0; rounds < 50; rounds += 1) {
    const body = {
      protocol: SYNC_PROTOCOL,
      replicaId: replica.id,
      cursor: replica.cursor,
      held: replica.held,
    };
    const reply = (await call('POST', '/pull', body)).body as Pulled;
    statuses.push(reply.status);
    if (reply.status === 'resync') {
      replica.rows.clear();
      replica.cursor = reply.cursor;
      replica.held = [];
      continue;
    }
    if (reply.status !== 'ok') throw new Error(`pull answered ${JSON.stringify(reply)}`);
    absorb(replica.rows, reply);
    replica.cursor = reply.cursor;
    replica.held = reply.areas;
    if (!reply.more) return statuses;
  }
  throw new Error('a sync did not finish in 50 rounds');
}

async function syncedReplica(call: SyncCall): Promise<Replica> {
  const { replicaId, cursor } = await registered(call);
  const replica: Replica = { id: replicaId, cursor, held: [], rows: new Map() };
  await followed(call, replica);
  return replica;
}

function taskRow(replica: Replica, task: string): Record<string, unknown> | undefined {
  return replica.rows.get('tasks')?.get(task);
}

const editorsOnly = { steward: null, role: 'editor', owner: false };

async function classifyTaskProperty(
  db: Database,
  key: string,
  classification: 'sensitive' | 'restricted',
): Promise<void> {
  const change = JSON.stringify({ classification, rule: editorsOnly });
  await db.execute(sql`
    UPDATE collection_properties
    SET classification = ${classification}, definition = definition || ${change}::jsonb
    WHERE key = ${key}
      AND collection_id = (SELECT id FROM collections WHERE key = 'tasks')`);
}

async function describedTask(db: Database, reader: Principal): Promise<string> {
  const task = await taskIn(db, reader, '80-89', 'Write the guide');
  await db.execute(sql`UPDATE tasks SET description = 'The private plan.' WHERE id = ${task}`);
  return task;
}

async function resendsWithoutNewlySensitive(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const reader = await personWith(db, 'rea', [
    { role: 'editor', area: '80-89' },
    { role: 'viewer', area: '00-09' },
  ]);
  const task = await describedTask(db, reader);
  const call = caller(db, reader);
  const replica = await syncedReplica(call);
  expect(taskRow(replica, task)).toMatchObject({ description: 'The private plan.' });
  await classifyTaskProperty(db, 'description', 'sensitive');
  await followed(call, replica);
  expect(taskRow(replica, task)).toBeDefined();
  expect(taskRow(replica, task)).not.toHaveProperty('description');
}

const budget = { ...testPortfolio, key: 'tbudget', name: 'Budgets', jdArea: '80-89' };

async function costedRow(db: Database, admin: Principal): Promise<string> {
  await defined(db, admin, budget);
  const row = await rowIn(db, admin, { collection: 'tbudget', jdArea: '80-89', title: 'Print' });
  const cost = { command: 'set_property', requestId: randomUUID(), collection: 'tbudget' } as const;
  const command = { ...cost, rowId: row, property: 'cost', value: 900 };
  accepted(await setProperty(db, command, requestOf(admin, collectionsAt)));
  return row;
}

async function resendsAPageWithoutNewlySensitive(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const admin = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  const row = await costedRow(db, admin);
  await viewed(db, admin, row);
  const call = caller(db, admin);
  const replica = await syncedReplica(call);
  expect(replica.rows.get('pages')?.get(row)?.['frontmatter']).toMatchObject({ cost: 900 });
  await db.execute(sql`
    UPDATE collection_properties SET classification = 'sensitive'
    WHERE key = 'cost' AND collection_id = (SELECT id FROM collections WHERE key = 'tbudget')`);
  await followed(call, replica);
  expect(replica.rows.get('pages')?.get(row)?.['frontmatter']).not.toHaveProperty('cost');
}

function demoted(actor: Principal, area: string): Principal {
  return principalSchema.parse({
    ...actor,
    grants: actor.grants.map((grant) =>
      grant.scopeArea === area ? { ...grant, role: 'viewer' } : grant,
    ),
  });
}

async function withdrawsAFieldOnDemotion(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  await classifyTaskProperty(db, 'priority', 'restricted');
  const reader = await personWith(db, 'rea', [
    { role: 'editor', area: '80-89' },
    { role: 'viewer', area: '00-09' },
  ]);
  const task = await taskIn(db, reader, '80-89', 'Write the guide');
  await db.execute(sql`UPDATE tasks SET priority = 'high' WHERE id = ${task}`);
  const replica = await syncedReplica(caller(db, reader));
  expect(taskRow(replica, task)).toMatchObject({ priority: 'high' });
  await followed(caller(db, demoted(reader, '80-89')), replica);
  expect(replica.held).toContain('80-89');
  expect(taskRow(replica, task)).toBeDefined();
  expect(taskRow(replica, task)).not.toHaveProperty('priority');
}

async function keepsAskingUntilTheReplicaStartsOver(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const reader = await personWith(db, 'rea', [
    { role: 'editor', area: '80-89' },
    { role: 'viewer', area: '00-09' },
  ]);
  await describedTask(db, reader);
  const call = caller(db, reader);
  const replica = await syncedReplica(call);
  await classifyTaskProperty(db, 'description', 'sensitive');
  const stale = {
    protocol: SYNC_PROTOCOL,
    replicaId: replica.id,
    cursor: replica.cursor,
    held: replica.held,
  };
  expect((await call('POST', '/pull', stale)).body['status']).toBe('resync');
  expect((await call('POST', '/pull', stale)).body['status']).toBe('resync');
}

async function staysIncrementalWhenNothingChanged(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  await viewed(db, reader, await pageIn(db, '80-89', 'Shown'));
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const first = await syncUntilDone(call, replicaId, { cursor, held: [] });
  const second = await syncUntilDone(call, replicaId, { cursor: first.cursor, held: first.areas });
  expect(second.rounds).toBe(1);
  expect(second.rows.size).toBe(0);
}

function regranted(actor: Principal, area: string, role: string | null): Principal {
  const [first] = actor.grants;
  const others = actor.grants.filter((grant) => grant.scopeArea !== area);
  const added = role === null || first === undefined ? [] : [{ ...first, role, scopeArea: area }];
  return principalSchema.parse({ ...actor, grants: [...others, ...added] });
}

async function viewerReplica(db: Database, reader: Principal): Promise<Replica> {
  await viewed(db, reader, await pageIn(db, '80-89', 'Shown'));
  return syncedReplica(caller(db, reader));
}

async function ignoresACollectionItCannotRead(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const admin = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  const replica = await viewerReplica(db, reader);
  await defined(db, admin, { ...budget, key: 'elsewhere', name: 'Elsewhere', jdArea: '50-59' });
  await db.execute(sql`
    UPDATE collection_properties SET classification = 'sensitive'
    WHERE key = 'cost' AND collection_id = (SELECT id FROM collections WHERE key = 'elsewhere')`);
  expect(await followed(caller(db, reader), replica)).toEqual(['ok']);
}

async function ignoresGrantsInAreasItCannotHold(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const reader = await personWith(db, 'rea', [
    { role: 'viewer', area: '80-89' },
    { role: 'viewer', area: '60-69' },
  ]);
  const replica = await viewerReplica(db, reader);
  const changed = regranted(regranted(reader, '60-69', 'editor'), '70-79', 'viewer');
  expect(await followed(caller(db, changed), replica)).toEqual(['ok']);
}

const stewarded = collectionDefinitionSchema.parse({
  ...budget,
  key: 'tstewarded',
  properties: budget.properties.map((property) =>
    property.key === 'cost'
      ? { ...property, rule: { steward: '60-69', role: 'viewer', owner: false } }
      : property,
  ),
});

async function withdrawsAStewardedFieldWhenTheStewardGrantGoes(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const admin = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  await defined(db, admin, stewarded);
  const row = await rowIn(db, admin, { collection: 'tstewarded', jdArea: '80-89', title: 'Ink' });
  const base = {
    command: 'set_property',
    requestId: randomUUID(),
    collection: 'tstewarded',
  } as const;
  const command = { ...base, rowId: row, property: 'cost', value: 40 };
  accepted(await setProperty(db, command, requestOf(admin, collectionsAt)));
  const reader = await personWith(db, 'rea', [
    { role: 'viewer', area: '80-89' },
    { role: 'viewer', area: '60-69' },
  ]);
  await viewed(db, reader, row);
  const replica = await syncedReplica(caller(db, reader));
  expect(replica.rows.get('pages')?.get(row)?.['frontmatter']).toMatchObject({ cost: 40 });
  await followed(caller(db, regranted(reader, '60-69', null)), replica);
  expect(replica.rows.get('pages')?.get(row)).toBeDefined();
  expect(replica.rows.get('pages')?.get(row)?.['frontmatter']).not.toHaveProperty('cost');
}

describe.skipIf(!testServer)('the sync pull after access changes', () => {
  it('re-sends a held task without a property newly classified sensitive', () =>
    withAppDatabase(resendsWithoutNewlySensitive));

  it('re-sends a held collection page without a property newly classified sensitive', () =>
    withAppDatabase(resendsAPageWithoutNewlySensitive));

  it('re-sends a held task without a field the person lost by demotion to viewer', () =>
    withAppDatabase(withdrawsAFieldOnDemotion));

  it('keeps answering resync until the replica starts over', () =>
    withAppDatabase(keepsAskingUntilTheReplicaStartsOver));

  it('stays an incremental pull when access has not changed', () =>
    withAppDatabase(staysIncrementalWhenNothingChanged));

  it('stays incremental when a collection it cannot read is added or reclassified', () =>
    withAppDatabase(ignoresACollectionItCannotRead));

  it('stays incremental when grants change only in areas it can never hold', () =>
    withAppDatabase(ignoresGrantsInAreasItCannotHold));

  it('re-sends a page without a field whose steward grant was removed', () =>
    withAppDatabase(withdrawsAStewardedFieldWhenTheStewardGrantGoes));
});
