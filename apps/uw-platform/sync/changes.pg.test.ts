import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createClient, type Database } from '@uw/db/client';
import { withMigratedDatabase } from '@uw/db/test-database';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  caller,
  flagOn,
  idsOf,
  pageIn,
  personWith,
  registered,
  settled,
  syncAt,
  syncUntilDone,
  viewed,
} from '../testing/sync-world.ts';
import { initialCursor, pruneChanges, readChanges } from './changes.ts';

const DAY = 24 * 60 * 60 * 1000;

function insertPage(area: string, title: string) {
  const id = randomUUID();
  return {
    id,
    statement: sql`INSERT INTO pages (id, type, jd_area, slug, title, frontmatter, body_md, version, status)
      VALUES (${id}, 'knowledge', ${area}, ${`page-${id.slice(0, 8)}`}, ${title}, '{}'::jsonb, 'Body.', 1, 'active')`,
  };
}

type Gate = { readonly open: () => void; readonly wait: Promise<void> };

function gate(): Gate {
  let open = () => undefined as void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

async function deliversLateCommits(db: Database, other: Database): Promise<void> {
  const reader = await personWith(db, 'rea', [{ role: 'viewer', area: '80-89' }]);
  await viewed(db, reader, await pageIn(db, '80-89', 'Held'));
  const call = caller(db, reader);
  const { replicaId, cursor } = await registered(call);
  const first = await syncUntilDone(call, replicaId, { cursor, held: [] });
  const late = insertPage('80-89', 'Late');
  const inserted = gate();
  const commit = gate();
  const inFlight = other.transaction(async (tx) => {
    await tx.execute(late.statement);
    inserted.open();
    await commit.wait;
  });
  await inserted.wait;
  const early = await pageIn(db, '80-89', 'Committed while the other was open');
  const during = await syncUntilDone(caller(db, reader, flagOn, false), replicaId, {
    cursor: first.cursor,
    held: first.areas,
  });
  expect(idsOf(during, 'pages')).toEqual([]);
  commit.open();
  await inFlight;
  const after = await syncUntilDone(call, replicaId, { cursor: during.cursor, held: during.areas });
  expect(idsOf(after, 'pages')).toEqual([late.id, early].sort());
}

async function movesPastFinishedWork(db: Database): Promise<void> {
  await settled(db);
  const start = await initialCursor(db);
  await pageIn(db, '30-39', 'Not held');
  await settled(db);
  const read = await readChanges(db, start, { held: ['80-89'], readable: [], readableTables: [] });
  expect(read.changes).toEqual([]);
  expect(BigInt(read.position.tx)).toBeGreaterThan(BigInt(start.tx));
  expect(read.position.seq).toBe('0');
  const held = await pageIn(db, '80-89', 'Held');
  await settled(db);
  const next = await readChanges(db, read.position, {
    held: ['80-89'],
    readable: [],
    readableTables: [],
  });
  expect(next.changes).toEqual([{ table: 'pages', key: held }]);
  expect(next.full).toBe(false);
}

async function prunesOldChanges(db: Database): Promise<void> {
  await settled(db);
  const start = await initialCursor(db);
  const old = await pageIn(db, '80-89', 'Old');
  await db.execute(
    sql`UPDATE sync_changes SET changed_at = ${new Date(syncAt.getTime() - 36 * DAY).toISOString()}::timestamptz WHERE row_key = ${old}`,
  );
  const kept = await pageIn(db, '80-89', 'Kept');
  await settled(db);
  const before = new Date(syncAt.getTime() - 35 * DAY);
  expect(await pruneChanges(db, before)).toBe(1);
  const read = await readChanges(db, start, { held: ['80-89'], readable: [], readableTables: [] });
  expect(read.changes).toEqual([{ table: 'pages', key: kept }]);
}

describe.skipIf(!testServer)('the change log read', () => {
  it('OF-6 a change committed by a transaction that was in flight during a pull is delivered by a later pull', () =>
    withMigratedDatabase(testServer ?? '', async (target) => {
      const db = createClient(target);
      const other = createClient(target);
      try {
        await deliversLateCommits(db, other);
      } finally {
        await db.$client.end();
        await other.$client.end();
      }
    }));

  it('moves the cursor past finished transactions when nothing is delivered', () =>
    withAppDatabase(movesPastFinishedWork));

  it('prunes changes older than the cut-off', () => withAppDatabase(prunesOldChanges));
});
