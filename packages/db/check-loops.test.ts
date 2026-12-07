import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeEmbeddedTemplate } from './embedded.ts';
import { harnessEvents, harnesses, harnessStages } from './schema.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

type Db = OpenedDatabase['db'];

const migration = readFileSync(
  new URL('./migrations/0111_check_loops_to_build.sql', import.meta.url),
  'utf8',
);

const software = '00000000-0000-4000-8000-000000000b10';
const edited = '00000000-0000-4000-8000-000000000b20';
const bml = '00000000-0000-4000-8000-000000000b30';
const emptied = '00000000-0000-4000-8000-000000000b40';
const seededAt = new Date('2026-12-06T09:00:00.000Z');

const middle = ['build', 'check', 'close'] as const;

function stageId(harness: string, n: number): string {
  return `${harness.slice(0, -1)}${(n + 1).toString()}`;
}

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

async function seedWorkflow(db: Db, id: string, template: string): Promise<void> {
  await db.insert(harnesses).values({
    id,
    key: `loop-${id.slice(-3)}`,
    title: template,
    jdArea: '80-89',
    template,
    createdAt: seededAt,
  });
  await db.insert(harnessStages).values(
    middle.map((key, n) => ({
      id: stageId(id, n),
      harnessId: id,
      key,
      title: key,
      position: (n + 4) * 10,
      bracket: 'build_package' as const,
      agentPickup: 'allowed' as const,
      exitGate: 'checks' as const,
    })),
  );
}

async function editedCheck(db: Db, harnessId: string): Promise<void> {
  await db.insert(harnessEvents).values({
    id: '00000000-0000-4000-8000-000000000b4e',
    harnessId,
    itemId: null,
    name: 'stage_edited',
    position: 1,
    at: seededAt,
    actor: 'human:00000000-0000-4000-8000-000000000b4f',
    evidence: { stageId: stageId(harnessId, 1), key: 'check', before: null, after: {} },
    traceId: '00000000-0000-4000-8000-000000000b4d',
    requestId: null,
  });
}

async function feedsOf(db: Db, harnessId: string): Promise<Record<string, string[]>> {
  const rows = await db
    .select({ key: harnessStages.key, feeds: harnessStages.feeds })
    .from(harnessStages)
    .where(eq(harnessStages.harnessId, harnessId));
  return Object.fromEntries(rows.map((row) => [row.key, row.feeds]));
}

function loopsCheckBack(db: () => Db): void {
  it('PE-10 has the Check stage of a software workflow feed Commits to PR', async () => {
    await seedWorkflow(db(), software, 'software');
    await seedWorkflow(db(), edited, 'software');
    await seedWorkflow(db(), bml, 'bml');
    await seedWorkflow(db(), emptied, 'software');
    await editedCheck(db(), emptied);
    await db()
      .update(harnessStages)
      .set({ feeds: ['close'] })
      .where(eq(harnessStages.id, stageId(edited, 1)));
    await db().execute(sql.raw(migration));

    expect(await feedsOf(db(), software)).toEqual({ build: [], check: ['build'], close: [] });
  });

  it('PE-10 leaves a Check stage a person has edited alone', async () => {
    expect((await feedsOf(db(), edited))['check']).toEqual(['close']);
  });

  it('PE-10 leaves a Check stage a person edited back to no feeds alone', async () => {
    expect((await feedsOf(db(), emptied))['check']).toEqual([]);
  });

  it('PE-10 leaves a workflow from another template alone', async () => {
    expect(await feedsOf(db(), bml)).toEqual({ build: [], check: [], close: [] });
  });

  it('PE-10 changes nothing when it runs again', async () => {
    await db().execute(sql.raw(migration));
    expect((await feedsOf(db(), software))['check']).toEqual(['build']);
  });
}

describe('the check loops to build migration', () => {
  describe.each(databaseTargets.map((target) => [target.name, target] as const))(
    'on the %s database',
    (_name, target) => loopsCheckBack(openDatabase(target)),
  );
});
