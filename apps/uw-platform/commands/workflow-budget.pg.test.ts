import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { Database } from '@uw/db/client';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { command, eventsNamed, softwareHarness } from '../testing/commands.ts';

const ROWAN_EMAIL = 'rowan.test@unfoldingword.org';

async function budgetOf(db: Database, harnessId: string): Promise<number | null> {
  const rows = await db.execute<{ budget_monthly_minor: number | null }>(
    sql`SELECT budget_monthly_minor FROM harnesses WHERE id = ${harnessId}`,
  );
  return rows[0]?.budget_monthly_minor ?? null;
}

async function adminSetsAndClears(db: Database): Promise<void> {
  const scene = await softwareHarness(db);
  const set = { requestId: randomUUID(), monthlyMinor: 50_000 };
  const name = 'set_workflow_budget';
  const byAdmin = await command(db, { email: ROWAN_EMAIL }, scene.harnessId, name, set);
  expect(byAdmin.body).toEqual({ status: 'accepted', requestId: set.requestId });
  expect(await budgetOf(db, scene.harnessId)).toBe(50_000);
  const clear = { requestId: randomUUID(), monthlyMinor: null };
  await command(db, { email: ROWAN_EMAIL }, scene.harnessId, name, clear);
  expect(await budgetOf(db, scene.harnessId)).toBeNull();
  const events = await eventsNamed(db, scene.harnessId, 'workflow_budget_set');
  expect(events.map((event) => [event.evidence, event.requestId])).toEqual([
    [{ monthlyMinor: 50_000 }, set.requestId],
    [{ monthlyMinor: null }, clear.requestId],
  ]);
}

async function editorRefused(db: Database): Promise<void> {
  const scene = await softwareHarness(db);
  const requestId = randomUUID();
  const body = { requestId, monthlyMinor: 100 };
  const sent = await command(db, scene.editor, scene.harnessId, 'set_workflow_budget', body);
  expect(sent.body).toEqual({ status: 'error', requestId, reason: 'not_permitted' });
  expect(await budgetOf(db, scene.harnessId)).toBeNull();
  expect(await eventsNamed(db, scene.harnessId, 'workflow_budget_set')).toEqual([]);
}

describe.skipIf(!testServer)('the workflow budget command', () => {
  it('HE-12 an area admin sets a workflow budget through set_workflow_budget and clears it, each recorded', () =>
    withAppDatabase(adminSetsAndClears));

  it('HE-12 an editor is refused not_permitted and the budget stays unset', () =>
    withAppDatabase(editorRefused));
});
