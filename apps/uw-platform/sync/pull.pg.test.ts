import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL, principalSchema, type Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { ensureBuiltIns } from '../collections/builtins/seed.ts';
import { setProperty } from '../collections/rows.ts';
import { accepted, collectionsAt, defined, requestOf, rowIn } from '../testing/collections.ts';
import { testPortfolio } from '../testing/collection-definitions.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  idsOf,
  pageIn,
  personWith,
  registered,
  syncAt,
  syncUntilDone,
  taskIn,
  type Synced,
  viewed,
} from '../testing/sync-world.ts';

const DAY = 24 * 60 * 60 * 1000;

const budget = { ...testPortfolio, key: 'tbudget', name: 'Budgets', jdArea: '80-89' };

async function budgetRow(db: Database, admin: Principal): Promise<string> {
  await defined(db, admin, budget);
  const row = await rowIn(db, admin, { collection: 'tbudget', jdArea: '80-89', title: 'Print' });
  const cost = {
    command: 'set_property',
    requestId: randomUUID(),
    collection: 'tbudget',
    rowId: row,
    property: 'cost',
    value: 900,
  } as const;
  accepted(await setProperty(db, cost, requestOf(admin, collectionsAt)));
  return row;
}

async function syncedBy(db: Database, actor: Principal): Promise<Synced> {
  const call = caller(db, actor);
  const { replicaId, cursor } = await registered(call);
  return syncUntilDone(call, replicaId, { cursor, held: [] });
}

function rowsOf(synced: Synced, table: string): Record<string, unknown>[] {
  return [...(synced.rows.get(table)?.values() ?? [])];
}

function expectDefinitionsWithoutRules(synced: Synced): void {
  const keys = rowsOf(synced, 'collections').map((collection) => collection['key']);
  expect(keys).toContain('tbudget');
  expect(keys).toContain('tasks');
  const cost = rowsOf(synced, 'collection_properties').find((p) => p['key'] === 'cost');
  expect(cost?.['definition']).not.toHaveProperty('rule');
  expect(cost?.['name']).toBe('Cost');
}

async function sendsOnlyReadableRows(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const admin = await personWith(db, 'boss', [{ role: 'admin', area: null }]);
  const reader = await personWith(db, 'rea', [
    { role: 'viewer', area: '80-89' },
    { role: 'viewer', area: '00-09' },
  ]);
  const shown = await pageIn(db, '80-89', 'Shown');
  const hidden = await pageIn(db, '30-39', 'Hidden');
  const story = await pageIn(db, '80-89', 'A story', 'impact_story');
  const retired = await pageIn(db, '80-89', 'Retired');
  await db.execute(sql`UPDATE pages SET status = 'retired' WHERE id = ${retired}`);
  const row = await budgetRow(db, admin);
  for (const page of [shown, hidden, story]) await viewed(db, reader, page);
  const synced = await syncedBy(db, reader);
  expect(synced.areas).toEqual(['80-89']);
  expect(idsOf(synced, 'pages')).toEqual([shown, row].sort());
  expect(synced.rows.get('pages')?.get(row)?.['frontmatter']).not.toHaveProperty('cost');
  expectDefinitionsWithoutRules(synced);
  await viewed(db, admin, shown);
  const bossSynced = await syncedBy(db, admin);
  expect(bossSynced.rows.get('pages')?.get(row)?.['frontmatter']).toMatchObject({ cost: 900 });
}

function withoutGrantOn(actor: Principal, area: string): Principal {
  return principalSchema.parse({
    ...actor,
    grants: actor.grants.filter((grant) => grant.scopeArea !== area),
  });
}

async function purgesRevokedArea(db: Database): Promise<void> {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '30-39' }]);
  await viewed(db, reader, await pageIn(db, '30-39', 'Infrastructure'));
  const before = caller(db, reader);
  const { replicaId, cursor } = await registered(before);
  const first = await syncUntilDone(before, replicaId, { cursor, held: [] });
  expect(first.areas).toEqual(['30-39']);
  const after = caller(db, withoutGrantOn(reader, '30-39'));
  const sent = await after('POST', '/pull', {
    protocol: SYNC_PROTOCOL,
    replicaId,
    cursor: first.cursor,
    held: first.areas,
  });
  expect(sent.body['status']).toBe('resync');
  const second = await syncUntilDone(after, replicaId, {
    cursor: String(sent.body['cursor']),
    held: [],
  });
  expect(second.areas).toEqual([]);
  expect(idsOf(second, 'pages')).toEqual([]);
}

async function sealsAnOldReplica(db: Database): Promise<void> {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  await viewed(db, reader, await pageIn(db, '80-89', 'Shown'));
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const first = await syncUntilDone(call, replicaId, { cursor, held: [] });
  const old = new Date(syncAt.getTime() - 31 * DAY);
  await db.execute(
    sql`UPDATE replicas SET last_pulled_at = ${old.toISOString()}::timestamptz WHERE id = ${replicaId}`,
  );
  const body = { protocol: SYNC_PROTOCOL, replicaId, cursor: first.cursor, held: first.areas };
  expect(await call('POST', '/pull', body)).toEqual({
    status: 200,
    body: { status: 'sealed', protocol: SYNC_PROTOCOL },
  });
  const rows = await db.execute<{ sealed: boolean }>(
    sql`SELECT sealed_at IS NOT NULL AS sealed FROM replicas WHERE id = ${replicaId}`,
  );
  expect([...rows]).toEqual([{ sealed: true }]);
  const later = new Date(syncAt.getTime() + DAY);
  expect((await call('POST', '/pull', body, later)).body).toEqual({
    status: 'sealed',
    protocol: SYNC_PROTOCOL,
  });
}

async function sendsNothingToRevoked(db: Database): Promise<void> {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  await viewed(db, reader, await pageIn(db, '80-89', 'Shown'));
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const revoke = { command: 'revoke_replica', requestId: randomUUID(), replicaId };
  expect((await call('POST', '/commands/revoke_replica', revoke)).status).toBe(200);
  expect(
    await call('POST', '/pull', { protocol: SYNC_PROTOCOL, replicaId, cursor, held: [] }),
  ).toEqual({
    status: 200,
    body: { status: 'revoked', protocol: SYNC_PROTOCOL },
  });
}

async function refusesSomeoneElsesReplica(db: Database): Promise<void> {
  const ana = await personWith(db, 'ana', []);
  const ben = await personWith(db, 'ben', []);
  const { replicaId, cursor } = await registered(caller(db, ana));
  expect(
    await caller(db, ben)('POST', '/pull', {
      protocol: SYNC_PROTOCOL,
      replicaId,
      cursor,
      held: [],
    }),
  ).toEqual({
    status: 403,
    body: { status: 'error', reason: 'not_permitted' },
  });
}

async function resyncsAfterTheLogIsPruned(db: Database): Promise<void> {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const first = await syncUntilDone(call, replicaId, { cursor, held: [] });
  const old = new Date(syncAt.getTime() - 36 * DAY);
  await db.execute(
    sql`UPDATE replicas SET last_pulled_at = ${old.toISOString()}::timestamptz, max_offline_days = 60 WHERE id = ${replicaId}`,
  );
  const sent = await call('POST', '/pull', {
    protocol: SYNC_PROTOCOL,
    replicaId,
    cursor: first.cursor,
    held: [],
  });
  expect(sent.body['status']).toBe('resync');
  const again = await syncUntilDone(call, replicaId, {
    cursor: String(sent.body['cursor']),
    held: [],
  });
  expect(again.areas).toEqual([]);
}

async function pagesABoot(db: Database): Promise<void> {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  const first = await pageIn(db, '80-89', 'First');
  await viewed(db, reader, first);
  await db.execute(sql`
    INSERT INTO pages (id, type, jd_area, slug, title, frontmatter, body_md, version, status)
    SELECT gen_random_uuid(), 'knowledge', '80-89', 'bulk-' || n, 'Bulk ' || n, '{}'::jsonb, 'Body.', 1, 'active'
    FROM generate_series(1, 1200) AS n`);
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const synced = await syncUntilDone(call, replicaId, { cursor, held: [] });
  expect(idsOf(synced, 'pages')).toHaveLength(1201);
  expect(synced.rounds).toBeGreaterThanOrEqual(3);
}

async function followsChanges(db: Database): Promise<void> {
  await ensureBuiltIns(db, collectionsAt);
  const reader = await personWith(db, 'rea', [
    { role: 'editor', area: '80-89' },
    { role: 'viewer', area: '30-39' },
    { role: 'viewer', area: '00-09' },
  ]);
  const page = await pageIn(db, '80-89', 'Kept');
  const moving = await pageIn(db, '80-89', 'Moving');
  await viewed(db, reader, page);
  const task = await taskIn(db, reader, '80-89', 'Write the guide');
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const first = await syncUntilDone(call, replicaId, { cursor, held: [] });
  expect(idsOf(first, 'tasks')).toEqual([task]);
  await db.execute(sql`UPDATE pages SET body_md = 'Changed.', version = 2 WHERE id = ${page}`);
  await db.execute(sql`UPDATE pages SET jd_area = '30-39' WHERE id = ${moving}`);
  const added = await pageIn(db, '80-89', 'Added');
  const second = await syncUntilDone(call, replicaId, { cursor: first.cursor, held: first.areas });
  expect(idsOf(second, 'pages')).toEqual([page, added].sort());
  expect(second.rows.get('pages')?.get(page)?.['bodyMd']).toBe('Changed.');
  expect(second.deletes).toContain(`pages:${moving}`);
}

describe.skipIf(!testServer)('the sync pull', () => {
  it('OF-3 a reader is sent only rows of areas it may read, without withheld properties', () =>
    withAppDatabase(sendsOnlyReadableRows));

  it('OF-4 revoking a grant makes the next pull start the replica over without the area', () =>
    withAppDatabase(purgesRevokedArea));

  it('OF-5 a replica past its offline age is sealed and sent nothing', () =>
    withAppDatabase(sealsAnOldReplica));

  it('OF-7 a revoked replica is sent nothing', () => withAppDatabase(sendsNothingToRevoked));

  it('refuses a pull of someone else’s replica', () => withAppDatabase(refusesSomeoneElsesReplica));

  it('answers resync when the replica last pulled before the change log keeps', () =>
    withAppDatabase(resyncsAfterTheLogIsPruned));

  it('pages a boot over many rows', () => withAppDatabase(pagesABoot));

  it('sends changed rows, and a delete for a row that left the held areas', () =>
    withAppDatabase(followsChanges));
});
