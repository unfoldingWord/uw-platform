import { readFileSync } from 'node:fs';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '@uw/contracts';
import { closeEmbeddedTemplate } from './embedded.ts';
import { pages, pageVersions, personas } from './schema.ts';
import { bindPersonas } from './store/personas.ts';
import { seedHarness } from './test-seed.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

type Db = OpenedDatabase['db'];

const migration = readFileSync(
  new URL('./migrations/0108_persona_activated_version.sql', import.meta.url),
  'utf8',
);

const harnessId = '00000000-0000-4000-8000-0000000000f0';
const unsnapshotted = '00000000-0000-4000-8000-0000000000f1';
const matching = '00000000-0000-4000-8000-0000000000f2';
const suggested = '00000000-0000-4000-8000-0000000000f3';
const stale = '00000000-0000-4000-8000-0000000000f4';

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

function frontmatterOf(identity: string, toolset: readonly string[]) {
  return {
    identity,
    owner: 'human:00000000-0000-4000-8000-000000000001',
    harness: harnessId,
    toolset,
    run_shape: 'workflow-run',
    engine: 'openrouter-messages',
    model: 'z-ai/glm-5.3',
    provider: 'z-ai',
    budget: { monthly_minor: 5000, currency: 'USD' },
    capability: 'build',
    requires_tools: toolset,
    status: 'active',
  };
}

type Seeded = { readonly id: string; readonly identity: string; readonly status: string };

async function persona(db: Db, page: Seeded, version: number): Promise<void> {
  const frontmatter = JSON.stringify(frontmatterOf(page.identity, ['read_page']));
  const slug = `persona-${page.id.slice(-2)}`;
  const body = `live body of ${page.id.slice(-2)}`;
  await db.execute(sql`INSERT INTO pages (id, type, jd_area, slug, title, frontmatter, body_md, version, status)
    VALUES (${page.id}, 'persona', '80-89', ${slug}, 'A persona', ${frontmatter}::jsonb, ${body}, ${version}, ${page.status})`);
  await db.execute(
    sql`INSERT INTO personas (identity, harness_id, page_id) VALUES (${page.identity}, ${harnessId}, ${page.id})`,
  );
}

type Snapshot = {
  readonly identity: string;
  readonly body: string;
  readonly toolset: readonly string[];
};

async function snapshotAt(db: Db, pageId: string, snapshot: Snapshot): Promise<void> {
  const { identity, body, toolset } = snapshot;
  const [page] = await db.select().from(pages).where(eq(pages.id, pageId));
  if (page === undefined) throw new Error(`no page ${pageId}`);
  const frontmatter = body === page.bodyMd ? page.frontmatter : frontmatterOf(identity, toolset);
  await db.insert(pageVersions).values({
    pageId,
    version: page.version,
    type: page.type,
    jdArea: page.jdArea,
    slug: page.slug,
    title: page.title,
    parentId: page.parentId,
    frontmatter,
    bodyMd: body,
    status: page.status,
    editSource: 'agent:seed',
  });
}

async function beforeTheMigration(db: Db): Promise<void> {
  await db.execute(
    sql.raw('ALTER TABLE "personas" DROP CONSTRAINT "personas_activated_version_positive"'),
  );
  await db.execute(sql.raw('ALTER TABLE "personas" DROP COLUMN "activated_version"'));
  await seedHarness(db, { id: harnessId, key: 'activated-version', jdArea: '80-89' });
  await persona(db, { id: unsnapshotted, identity: 'agent:direct', status: 'active' }, 3);
  await persona(db, { id: matching, identity: 'agent:kept', status: 'active' }, 2);
  await snapshotAt(db, matching, {
    identity: 'agent:kept',
    body: 'live body of f2',
    toolset: ['read_page'],
  });
  await persona(db, { id: suggested, identity: 'agent:waiting', status: 'suggested' }, 1);
  await persona(db, { id: stale, identity: 'agent:rewritten', status: 'active' }, 2);
  await snapshotAt(db, stale, {
    identity: 'agent:rewritten',
    body: 'the old body',
    toolset: ['read_page', 'write_page'],
  });
}

async function migrate(db: Db): Promise<void> {
  for (const statement of migration.split('--> statement-breakpoint')) {
    await db.execute(sql.raw(statement));
  }
}

function snapshots(db: Db, pageId: string) {
  return db
    .select({ version: pageVersions.version, body: pageVersions.bodyMd })
    .from(pageVersions)
    .where(eq(pageVersions.pageId, pageId))
    .orderBy(asc(pageVersions.version));
}

function backfills(db: () => Db): void {
  it('PE-13 counts the live version of each active persona as activated, and drops the rows no persona runs from', async () => {
    await beforeTheMigration(db());
    await migrate(db());
    const rows = await db()
      .select({ identity: personas.identity, version: personas.activatedVersion })
      .from(personas)
      .orderBy(asc(personas.identity));
    expect(rows).toEqual([
      { identity: 'agent:direct', version: 3 },
      { identity: 'agent:kept', version: 2 },
      { identity: 'agent:rewritten', version: 3 },
    ]);
  });

  it('PE-13 snapshots a live version that has none, and keeps a matching snapshot as it is', async () => {
    expect(await snapshots(db(), unsnapshotted)).toEqual([{ version: 3, body: 'live body of f1' }]);
    expect(await snapshots(db(), matching)).toEqual([{ version: 2, body: 'live body of f2' }]);
    expect(await snapshots(db(), suggested)).toEqual([]);
  });

  it('PE-13 a live page that differs from its snapshot at the same version keeps running its live text, as a new version', async () => {
    expect(await snapshots(db(), stale)).toEqual([
      { version: 2, body: 'the old body' },
      { version: 3, body: 'live body of f4' },
    ]);
    const running = await bindPersonas(db()).read.active('agent:rewritten' as Identity, harnessId);
    expect(running).toMatchObject({ id: stale, version: 3, bodyMd: 'live body of f4' });
    expect(running?.frontmatter['toolset']).toEqual(['read_page']);
  });
}

describe('the activated persona version migration', () => {
  describe.each(databaseTargets.map((target) => [target.name, target] as const))(
    'on the %s database',
    (_name, target) => backfills(openDatabase(target)),
  );
});
