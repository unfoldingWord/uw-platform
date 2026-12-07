import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeEmbeddedTemplate } from './embedded.ts';
import { harnesses, harnessStages } from './schema.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

type Db = OpenedDatabase['db'];

const migration = readFileSync(
  new URL('./migrations/0110_software_exit_checks.sql', import.meta.url),
  'utf8',
);

const software = '00000000-0000-4000-8000-000000000a10';
const bml = '00000000-0000-4000-8000-000000000a20';
const seededAt = new Date('2026-12-03T09:00:00.000Z');

const middle = ['scope', 'plan', 'build', 'check'] as const;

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
    key: `exit-${template}`,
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
      position: (n + 2) * 10,
      bracket: 'build_package' as const,
      agentPickup: 'allowed' as const,
      exitGate: 'checks' as const,
    })),
  );
}

async function validatorsOf(db: Db, harnessId: string): Promise<Record<string, string[]>> {
  const rows = await db
    .select({ key: harnessStages.key, validators: harnessStages.validators })
    .from(harnessStages)
    .where(eq(harnessStages.harnessId, harnessId));
  return Object.fromEntries(rows.map((row) => [row.key, row.validators]));
}

function addsTheExitChecks(db: () => Db): void {
  it('PE-10 gives the middle stages of a software workflow their exit checks', async () => {
    await seedWorkflow(db(), software, 'software');
    await seedWorkflow(db(), bml, 'bml');
    await db()
      .update(harnessStages)
      .set({ validators: ['learning_attached'] })
      .where(eq(harnessStages.id, stageId(software, 1)));
    await db()
      .update(harnessStages)
      .set({ exitGate: 'human_approval' })
      .where(eq(harnessStages.id, stageId(software, 2)));
    await db().execute(sql.raw(migration));

    expect(await validatorsOf(db(), software)).toEqual({
      scope: ['premise_holds'],
      plan: ['learning_attached'],
      build: [],
      check: ['checks_green', 'reviewer_approved_head'],
    });
  });

  it('PE-10 leaves a workflow from another template alone', async () => {
    expect(await validatorsOf(db(), bml)).toEqual({ scope: [], plan: [], build: [], check: [] });
  });

  it('PE-10 changes nothing when it runs again', async () => {
    await db().execute(sql.raw(migration));
    expect((await validatorsOf(db(), software))['scope']).toEqual(['premise_holds']);
  });
}

describe('the software exit checks migration', () => {
  describe.each(databaseTargets.map((target) => [target.name, target] as const))(
    'on the %s database',
    (_name, target) => addsTheExitChecks(openDatabase(target)),
  );
});
