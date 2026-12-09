import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createClient, type Database } from '@uw/db/client';
import { createMigratedDatabase } from '@uw/db/test-database';
import { directMessagesOf } from '../assistants/direct-messages.ts';
import { testServer } from '../testing/postgres.ts';
import { caller, pageIn, personWith, registered } from '../testing/sync-world.ts';
import type { CronDeps } from './job.ts';
import { pruneSyncJob } from './sync-retention.ts';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-09T03:17:00.000Z');

type Line = Record<string, unknown>;

function deps(lines: Line[]): CronDeps {
  return {
    now: () => now,
    fetch: () => Promise.reject(new Error('the retention sends no request')),
    sink: (line) => lines.push(JSON.parse(line) as Line),
    newId: () => randomUUID(),
    commit: 'c',
    engines: { fetch: () => Promise.reject(new Error('the retention reads no spend')) },
    directMessages: directMessagesOf,
  };
}

async function ageReplica(db: Database, replicaId: string, days: number): Promise<void> {
  const at = new Date(now.getTime() - days * DAY);
  await db.execute(
    sql`UPDATE replicas SET created_at = ${at.toISOString()}::timestamptz, last_pulled_at = ${at.toISOString()}::timestamptz WHERE id = ${replicaId}`,
  );
}

async function ageChange(db: Database, rowKey: string, days: number): Promise<void> {
  const at = new Date(now.getTime() - days * DAY);
  await db.execute(
    sql`UPDATE sync_changes SET changed_at = ${at.toISOString()}::timestamptz WHERE row_key = ${rowKey}`,
  );
}

async function remaining(db: Database, table: 'replicas' | 'sync_changes'): Promise<number> {
  const rows = await db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`,
  );
  return [...rows][0]?.n ?? -1;
}

async function lapsedHold(
  db: Database,
  replicaId: string,
  personId: string,
  endsIn = -1,
): Promise<string> {
  const holdId = randomUUID();
  const decided = new Date(now.getTime() - 10 * DAY).toISOString();
  const ended = new Date(now.getTime() + endsIn * DAY).toISOString();
  await db.execute(sql`INSERT INTO replica_holds
      (id, replica_id, person_id, jd_area, reason, status, decided_by, decided_at, expires_at)
    VALUES (${holdId}, ${replicaId}, ${personId}, '70-79', 'Trip', 'granted', 'agent:system',
      ${decided}::timestamptz, ${ended}::timestamptz)`);
  return holdId;
}

async function expireAudit(db: Database, holdId: string): Promise<unknown[]> {
  const rows = await db.execute(sql`
    SELECT a.actor, h.status FROM replica_hold_audit a JOIN replica_holds h ON h.id = a.hold_id
    WHERE a.hold_id = ${holdId} AND a.action = 'expire'`);
  return [...rows];
}

async function endingsOf(db: Database, holdId: string): Promise<unknown[]> {
  const rows = await db.execute(sql`
    SELECT action, actor FROM replica_hold_audit WHERE hold_id = ${holdId} ORDER BY action`);
  return [...rows];
}

async function prunedHoldsAreAudited(db: Database, connectionString: string): Promise<void> {
  const person = await personWith(db, 'idl', []);
  const call = caller(db, person);
  const desk = await registered(call, 'Desktop on idl-pc', 'desktop');
  const lapsed = await lapsedHold(db, desk.replicaId, person.personId ?? '');
  const other = await registered(call, 'Desktop on idl-laptop', 'desktop');
  const open = await lapsedHold(db, other.replicaId, person.personId ?? '', 5);
  await ageReplica(db, desk.replicaId, 91);
  await ageReplica(db, other.replicaId, 91);
  await pruneSyncJob({ HYPERDRIVE: { connectionString } }, deps([]));
  expect(await remaining(db, 'replicas')).toBe(0);
  expect(await endingsOf(db, lapsed)).toEqual([{ action: 'expire', actor: 'agent:system' }]);
  expect(await endingsOf(db, open)).toEqual([{ action: 'revoke', actor: 'agent:system' }]);
}

async function withFreshDatabase(
  run: (db: Database, connectionString: string) => Promise<void>,
): Promise<void> {
  const database = await createMigratedDatabase(testServer ?? '');
  const db = createClient(database.connectionString);
  try {
    await run(db, database.connectionString);
  } finally {
    await db.$client.end();
    await database.drop();
  }
}

async function prunesOldSyncRows(db: Database, connectionString: string): Promise<void> {
  const person = await personWith(db, 'rea', []);
  const call = caller(db, person);
  const stale = await registered(call, 'Old laptop');
  const fresh = await registered(call, 'New laptop');
  await ageReplica(db, stale.replicaId, 91);
  await ageReplica(db, fresh.replicaId, 89);
  await db.execute(sql`DELETE FROM sync_changes`);
  await ageChange(db, await pageIn(db, '80-89', 'Old change'), 36);
  await ageChange(db, await pageIn(db, '80-89', 'Kept change'), 34);
  const desk = await registered(call, 'Desktop on rea-pc', 'desktop');
  const holdId = await lapsedHold(db, desk.replicaId, person.personId ?? '');
  const lines: Line[] = [];
  await pruneSyncJob({ HYPERDRIVE: { connectionString } }, deps(lines));
  expect(await remaining(db, 'replicas')).toBe(2);
  expect(await expireAudit(db, holdId)).toEqual([{ actor: 'agent:system', status: 'expired' }]);
  expect(await remaining(db, 'sync_changes')).toBe(1);
  expect(lines).toEqual([
    expect.objectContaining({
      outcome: 'pruned',
      changes: 1,
      replicas: 1,
      holds: 1,
      principal: 'agent:system',
      route: 'cron sync retention',
    }),
  ]);
}

describe.skipIf(!testServer)('the sync retention', () => {
  it('deletes changes older than 35 days and replicas not pulled in 90 days, and expires lapsed holds with an audit row', () =>
    withFreshDatabase(prunesOldSyncRows));

  it('ends the holds of a replica it prunes with an audit row, expiring the lapsed and revoking the rest', () =>
    withFreshDatabase(prunedHoldsAreAudited));
});
