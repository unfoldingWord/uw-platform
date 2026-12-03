import { readFileSync } from 'node:fs';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeEmbeddedTemplate } from './embedded.ts';
import { pageVersions, personas } from './schema.ts';
import { seedHarness } from './test-seed.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

type Db = OpenedDatabase['db'];

const migration = readFileSync(
  new URL('./migrations/0108_persona_activated_version.sql', import.meta.url),
  'utf8',
);

const harnessId = '00000000-0000-4000-8000-0000000000f0';
const active = '00000000-0000-4000-8000-0000000000f1';
const snapshotted = '00000000-0000-4000-8000-0000000000f2';
const suggested = '00000000-0000-4000-8000-0000000000f3';

function openDatabase(target: DatabaseTarget): () => Db {
  let opened: OpenedDatabase | undefined;
  beforeAll(async () => {
    opened = await target.open();
  }, 60_000);
  afterAll(() => opened?.close());
  return () => {
    if (!opened) throw new Error('the database did not open');
    return opened.db;
  };
}

async function persona(db: Db, id: string, identity: string, status: string, version: number) {
  const frontmatter = JSON.stringify({ identity, harness: harnessId });
  await db.execute(sql`INSERT INTO pages (id, type, jd_area, slug, title, frontmatter, body_md, version, status)
    VALUES (${id}, 'persona', '80-89', ${`persona-${id.slice(-2)}`}, 'A persona', ${frontmatter}::jsonb, ${`body of ${id.slice(-2)}`}, ${version}, ${status})`);
  await db.execute(
    sql`INSERT INTO personas (identity, harness_id, page_id) VALUES (${identity}, ${harnessId}, ${id})`,
  );
}

async function beforeTheMigration(db: Db): Promise<void> {
  await db.execute(
    sql.raw('ALTER TABLE "personas" DROP CONSTRAINT "personas_activated_version_positive"'),
  );
  await db.execute(sql.raw('ALTER TABLE "personas" DROP COLUMN "activated_version"'));
  await seedHarness(db, { id: harnessId, key: 'activated-version', jdArea: '80-89' });
  await persona(db, active, 'agent:direct', 'active', 3);
  await persona(db, snapshotted, 'agent:kept', 'active', 2);
  await db.execute(sql`INSERT INTO page_versions (page_id, version, type, jd_area, slug, title, frontmatter, body_md, status, edit_source)
    VALUES (${snapshotted}, 2, 'persona', '80-89', 'persona-f2', 'A persona', '{}'::jsonb, 'the activated body', 'active', 'agent:seed')`);
  await persona(db, suggested, 'agent:waiting', 'suggested', 1);
}

function backfills(db: () => Db): void {
  it('PE-13 counts the current version of each active persona as activated, and drops the rows no persona runs from', async () => {
    await beforeTheMigration(db());
    for (const statement of migration.split('--> statement-breakpoint')) {
      await db().execute(sql.raw(statement));
    }
    const rows = await db()
      .select({ identity: personas.identity, version: personas.activatedVersion })
      .from(personas)
      .orderBy(asc(personas.identity));
    expect(rows).toEqual([
      { identity: 'agent:direct', version: 3 },
      { identity: 'agent:kept', version: 2 },
    ]);
  });

  it('PE-13 snapshots a current version that has none, and keeps a snapshot already there', async () => {
    const snapshot = (pageId: string) =>
      db()
        .select({ version: pageVersions.version, body: pageVersions.bodyMd })
        .from(pageVersions)
        .where(eq(pageVersions.pageId, pageId));
    expect(await snapshot(active)).toEqual([{ version: 3, body: 'body of f1' }]);
    expect(await snapshot(snapshotted)).toEqual([{ version: 2, body: 'the activated body' }]);
    expect(await snapshot(suggested)).toEqual([]);
  });
}

describe('the activated persona version migration', () => {
  describe.each(databaseTargets.map((target) => [target.name, target] as const))(
    'on the %s database',
    (_name, target) => backfills(openDatabase(target)),
  );
});
