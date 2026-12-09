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
  const lines: Line[] = [];
  await pruneSyncJob({ HYPERDRIVE: { connectionString } }, deps(lines));
  expect(await remaining(db, 'replicas')).toBe(1);
  expect(await remaining(db, 'sync_changes')).toBe(1);
  expect(lines).toEqual([
    expect.objectContaining({
      outcome: 'pruned',
      changes: 1,
      replicas: 1,
      principal: 'agent:system',
      route: 'cron sync retention',
    }),
  ]);
}

describe.skipIf(!testServer)('the sync retention', () => {
  it('deletes changes older than 35 days and replicas not pulled in 90 days', async () => {
    const database = await createMigratedDatabase(testServer ?? '');
    const db = createClient(database.connectionString);
    try {
      await prunesOldSyncRows(db, database.connectionString);
    } finally {
      await db.$client.end();
      await database.drop();
    }
  });
});
