import { eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AnyDatabase } from './any-database.ts';
import { closeEmbeddedTemplate } from './embedded.ts';
import { pgConstraint, pgErrorCode } from './errors.ts';
import { replicas, syncChanges } from './schema.ts';
import { seedPerson } from './test-seed.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

const person = '00000000-0000-4000-8000-0000000000e1';
const author = `human:${person}`;
const parentTask = '00000000-0000-4000-8000-0000000000c1';
const parentPage = '00000000-0000-4000-8000-0000000000c2';
const parentCollection = '00000000-0000-4000-8000-0000000000c3';
const movedTask = '00000000-0000-4000-8000-0000000000c4';
const trace = '00000000-0000-4000-8000-0000000000c5';
const atText = '2026-12-08T09:00:00.000Z';

type Change = { table_name: string; row_key: string; jd_area: string | null };
type Case = {
  readonly table: string;
  readonly key: string;
  readonly area: string | null;
  readonly insert: SQL;
  readonly update: SQL;
  readonly remove: SQL;
};

const id = (n: number) => `00000000-0000-4000-8000-0000000001${n.toString().padStart(2, '0')}`;

function pageInsert(pageId: string, area: string, slug: string): SQL {
  return sql`INSERT INTO pages (id, type, jd_area, slug, title, frontmatter, body_md, version, status)
    VALUES (${pageId}, 'knowledge', ${area}, ${slug}, 'Probe', '{}'::jsonb, 'Body', 1, 'draft')`;
}

function taskInsert(taskId: string, area: string): SQL {
  return sql`INSERT INTO tasks (id, jd_area, title, status, created_by, trace_id, created_at)
    VALUES (${taskId}, ${area}, 'Probe', 'open', ${author}, ${trace}, ${atText}::timestamptz)`;
}

function collectionInsert(collectionId: string, key: string, area: string): SQL {
  return sql`INSERT INTO collections
      (id, key, name, jd_area, row_source, page_type, description, locked, version, created_by)
    VALUES (${collectionId}, ${key}, 'Probe', ${area}, 'tasks', NULL, '', false, 1, ${author})`;
}

const cases: readonly Case[] = [
  {
    table: 'people',
    key: id(1),
    area: null,
    insert: sql`INSERT INTO people (id, email, display_name, status)
      VALUES (${id(1)}, 'probe@example.org', 'Probe', 'active')`,
    update: sql`UPDATE people SET display_name = 'Probed' WHERE id = ${id(1)}`,
    remove: sql`DELETE FROM people WHERE id = ${id(1)}`,
  },
  {
    table: 'jd_categories',
    key: '12',
    area: null,
    insert: sql`INSERT INTO jd_categories (code, name) VALUES ('12', 'Probe')`,
    update: sql`UPDATE jd_categories SET name = 'Probed' WHERE code = '12'`,
    remove: sql`DELETE FROM jd_categories WHERE code = '12'`,
  },
  {
    table: 'pages',
    key: id(2),
    area: '10-19',
    insert: pageInsert(id(2), '10-19', 'probe-page'),
    update: sql`UPDATE pages SET title = 'Probed' WHERE id = ${id(2)}`,
    remove: sql`DELETE FROM pages WHERE id = ${id(2)}`,
  },
  {
    table: 'tasks',
    key: id(3),
    area: '20-29',
    insert: taskInsert(id(3), '20-29'),
    update: sql`UPDATE tasks SET title = 'Probed' WHERE id = ${id(3)}`,
    remove: sql`DELETE FROM tasks WHERE id = ${id(3)}`,
  },
  {
    table: 'task_comments',
    key: id(4),
    area: '30-39',
    insert: sql`INSERT INTO task_comments (id, task_id, author, body_md, created_at)
      VALUES (${id(4)}, ${parentTask}, ${author}, 'Probe', ${atText}::timestamptz)`,
    update: sql`UPDATE task_comments SET body_md = 'Probed' WHERE id = ${id(4)}`,
    remove: sql`DELETE FROM task_comments WHERE id = ${id(4)}`,
  },
  {
    table: 'page_comments',
    key: id(5),
    area: '40-49',
    insert: sql`INSERT INTO page_comments (id, page_id, author, body_md, created_at)
      VALUES (${id(5)}, ${parentPage}, ${author}, 'Probe', ${atText}::timestamptz)`,
    update: sql`UPDATE page_comments SET body_md = 'Probed' WHERE id = ${id(5)}`,
    remove: sql`DELETE FROM page_comments WHERE id = ${id(5)}`,
  },
  {
    table: 'collections',
    key: id(6),
    area: '50-59',
    insert: collectionInsert(id(6), 'sync_probe', '50-59'),
    update: sql`UPDATE collections SET name = 'Probed' WHERE id = ${id(6)}`,
    remove: sql`DELETE FROM collections WHERE id = ${id(6)}`,
  },
  {
    table: 'collection_properties',
    key: id(7),
    area: '70-79',
    insert: sql`INSERT INTO collection_properties
        (id, collection_id, key, type, classification, position, definition)
      VALUES (${id(7)}, ${parentCollection}, 'probe', 'text', 'internal', 1, '{}'::jsonb)`,
    update: sql`UPDATE collection_properties SET position = 2 WHERE id = ${id(7)}`,
    remove: sql`DELETE FROM collection_properties WHERE id = ${id(7)}`,
  },
];

async function lastSeq(db: AnyDatabase): Promise<string> {
  const [row] = await db
    .select({ seq: sql<string>`coalesce(max(${syncChanges.seq}), 0)::text` })
    .from(syncChanges);
  return row?.seq ?? '0';
}

function changesAfter(db: AnyDatabase, seq: string): Promise<Change[]> {
  return db
    .select({
      table_name: syncChanges.tableName,
      row_key: syncChanges.rowKey,
      jd_area: syncChanges.jdArea,
    })
    .from(syncChanges)
    .where(sql`${syncChanges.seq} > ${seq}::bigint`)
    .orderBy(syncChanges.seq);
}

async function changesOf(db: AnyDatabase, statement: SQL): Promise<Change[]> {
  const before = await lastSeq(db);
  await db.execute(statement);
  return changesAfter(db, before);
}

async function refusal(work: PromiseLike<unknown>) {
  try {
    await work;
  } catch (error) {
    return { code: pgErrorCode(error), constraint: pgConstraint(error) };
  }
  throw new Error('expected the database to refuse');
}

function openDatabase(target: DatabaseTarget): () => AnyDatabase {
  let opened: OpenedDatabase | undefined;
  beforeAll(async () => {
    opened = await target.open();
    const { db } = opened;
    await seedPerson(db, { id: person, email: 'ana@example.org' });
    await db.execute(taskInsert(parentTask, '30-39'));
    await db.execute(pageInsert(parentPage, '40-49', 'probe-parent'));
    await db.execute(collectionInsert(parentCollection, 'sync_parent', '70-79'));
  }, 60_000);
  afterAll(() => opened?.close());
  return () => {
    if (!opened) throw new Error('the database did not open');
    return opened.db;
  };
}

function triggerRules(db: () => AnyDatabase): void {
  it.each(cases)('records an insert, an update and a delete of $table', async (probe) => {
    const expected = [{ table_name: probe.table, row_key: probe.key, jd_area: probe.area }];
    expect(await changesOf(db(), probe.insert)).toEqual(expected);
    expect(await changesOf(db(), probe.update)).toEqual(expected);
    expect(await changesOf(db(), probe.remove)).toEqual(expected);
  });

  it('stamps each change with the writing transaction and the time', async () => {
    const before = await lastSeq(db());
    await db().execute(sql`UPDATE pages SET title = 'Stamped' WHERE id = ${parentPage}`);
    const stamps = await db()
      .select({
        sameTx: sql<boolean>`${syncChanges.tx} = pg_current_xact_id()`,
        hasTx: sql<boolean>`${syncChanges.tx}::text::numeric > 0`,
        stamped: sql<boolean>`${syncChanges.changedAt} IS NOT NULL`,
      })
      .from(syncChanges)
      .where(sql`${syncChanges.seq} > ${before}::bigint`);
    expect(stamps).toEqual([{ sameTx: false, hasTx: true, stamped: true }]);
  });

  it('records nothing for a table the sync path does not serve', async () => {
    const changes = await changesOf(
      db(),
      sql`INSERT INTO page_favourites (person_id, page_id) VALUES (${person}, ${parentPage})`,
    );
    expect(changes).toEqual([]);
  });
}

function areaChangeRules(db: () => AnyDatabase): void {
  it('records both the old and the new area when a page moves', async () => {
    await db().execute(pageInsert(id(8), '10-19', 'moving-page'));
    const changes = await changesOf(
      db(),
      sql`UPDATE pages SET jd_area = '20-29' WHERE id = ${id(8)}`,
    );
    expect(changes).toEqual([
      { table_name: 'pages', row_key: id(8), jd_area: '10-19' },
      { table_name: 'pages', row_key: id(8), jd_area: '20-29' },
    ]);
  });

  it('records a moved task’s comments in both areas too', async () => {
    await db().execute(taskInsert(movedTask, '30-39'));
    await db().execute(sql`INSERT INTO task_comments (id, task_id, author, body_md, created_at)
      VALUES (${id(9)}, ${movedTask}, ${author}, 'Probe', ${atText}::timestamptz)`);
    const changes = await changesOf(
      db(),
      sql`UPDATE tasks SET jd_area = '80-89' WHERE id = ${movedTask}`,
    );
    expect(changes).toEqual([
      { table_name: 'tasks', row_key: movedTask, jd_area: '30-39' },
      { table_name: 'tasks', row_key: movedTask, jd_area: '80-89' },
      { table_name: 'task_comments', row_key: id(9), jd_area: '30-39' },
      { table_name: 'task_comments', row_key: id(9), jd_area: '80-89' },
    ]);
  });
}

function changeLogRules(db: () => AnyDatabase): void {
  it('refuses a change naming a table the sync path does not serve', async () => {
    expect(
      await refusal(
        db().execute(sql`INSERT INTO sync_changes (table_name, row_key) VALUES ('gifts', 'x')`),
      ),
    ).toEqual({ code: '23514', constraint: 'sync_changes_table_known' });
  });

  it('lets the application role write a synced table, so its trigger can log', async () => {
    const before = await lastSeq(db());
    await db().transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE uw_app`);
      await tx.execute(sql`UPDATE pages SET title = 'By the app' WHERE id = ${parentPage}`);
    });
    expect(await changesAfter(db(), before)).toEqual([
      { table_name: 'pages', row_key: parentPage, jd_area: '40-49' },
    ]);
  });
}

function replicaInsert(values: {
  readonly id: string;
  readonly areas?: string;
  readonly label?: string;
  readonly platform?: string;
  readonly days?: number;
  readonly revokedAt?: string | null;
  readonly revokedBy?: string | null;
}): SQL {
  return sql`INSERT INTO replicas
      (id, person_id, platform, label, areas, max_offline_days, revoked_at, revoked_by)
    VALUES (${values.id}, ${person}, ${values.platform ?? 'browser'},
      ${values.label ?? 'Chrome on a laptop'}, ${values.areas ?? '{10-19}'}::text[],
      ${values.days ?? 30}, ${values.revokedAt ?? null}::timestamptz, ${values.revokedBy ?? null})`;
}

function replicaRules(db: () => AnyDatabase): void {
  it('keeps a replica for a person with well-formed areas', async () => {
    await db().execute(replicaInsert({ id: id(20), areas: '{10-19,80-89}' }));
    const kept = await db()
      .select({
        days: replicas.maxOfflineDays,
        pulled: replicas.lastPulledAt,
        sealed: replicas.sealedAt,
        areas: replicas.areas,
      })
      .from(replicas)
      .where(eq(replicas.id, id(20)));
    expect(kept).toEqual([{ days: 30, pulled: null, sealed: null, areas: ['10-19', '80-89'] }]);
  });

  it('keeps a desktop replica', async () => {
    await db().execute(replicaInsert({ id: id(27), platform: 'desktop' }));
    const kept = await db()
      .select({ platform: replicas.platform })
      .from(replicas)
      .where(eq(replicas.id, id(27)));
    expect(kept).toEqual([{ platform: 'desktop' }]);
  });

  it.each([
    ['a malformed area', { id: id(21), areas: '{10-29}' }, 'replicas_areas_known'],
    ['a blank label', { id: id(22), label: '  ' }, 'replicas_label_bounded'],
    ['an unknown platform', { id: id(23), platform: 'phone' }, 'replicas_platform_known'],
    ['an offline age of 0 days', { id: id(24), days: 0 }, 'replicas_offline_days_bounded'],
    ['a half-set revoke', { id: id(25), revokedBy: author }, 'replicas_revoked_together'],
    ['a revoke with no revoker', { id: id(26), revokedAt: atText }, 'replicas_revoked_together'],
  ])('refuses %s', async (_label, values, constraint) => {
    expect(await refusal(db().execute(replicaInsert(values)))).toEqual({
      code: '23514',
      constraint,
    });
  });
}

function describeTarget(target: DatabaseTarget): void {
  const db = openDatabase(target);
  describe('the change log records every write to a sync table', () => triggerRules(db));
  describe('an area change is recorded in both areas', () => areaChangeRules(db));
  describe('the change log', () => changeLogRules(db));
  describe('replicas', () => replicaRules(db));
}

describe.each(databaseTargets.map((target) => [target.name, target] as const))(
  'on the %s database',
  (_name, target) => describeTarget(target),
);
