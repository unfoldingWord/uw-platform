import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { Database } from '@uw/db/client';
import type { Clock } from '@uw/harness';
import { boardWorld, meteredRun, type BoardWorld } from '../testing/board-world.ts';
import { kernelOn } from '../testing/kernel.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { getHtml } from '../testing/views.ts';
import { callerOf } from '../testing/commands.ts';
import { flowPath } from './parts/paths.ts';

const seedClock: Clock = { now: () => new Date('2026-10-02T06:00:00.000Z') };
const viewClock: Clock = { now: () => new Date('2026-10-02T09:00:00.000Z') };

async function inFlow(work: (world: BoardWorld) => Promise<void>): Promise<void> {
  await withAppDatabase(async (db: Database) => work(await boardWorld(db, seedClock)));
}

async function automationOf(world: BoardWorld, email = world.rowanEmail) {
  const page = await getHtml(world.db, email, flowPath(world.harnessId), {}, viewClock);
  const document = new JSDOM(page.text).window.document;
  const section = document.querySelector('main [data-automation-cost]')?.closest('section');
  const figures = [...(section?.querySelectorAll('dl') ?? [])].map((list) =>
    [...list.children].map((part) => part.textContent?.trim()),
  );
  return { section, figures, document };
}

async function monthsShown(world: BoardWorld): Promise<void> {
  const september = new Date('2026-09-15T12:00:00.000Z');
  await meteredRun(
    world.db,
    { harnessId: world.harnessId, itemId: world.unheld, at: september },
    'completed',
  );
  const { figures, section } = await automationOf(world);
  expect(figures).toEqual([
    ['This month', '$1.50', 'Since 2026-10-01, and 1,200 subscription tokens'],
    ['Last month', '$1.50', 'From 2026-09-01, and no subscription tokens'],
    ['Monthly budget', 'None', 'No workflow budget: only the platform cap applies.'],
  ]);
  expect(section?.querySelector('[data-budget-spent]')).toBeNull();
  expect(section?.querySelector('form[data-command="set_workflow_budget"]')).not.toBeNull();
}

async function spentShown(world: BoardWorld): Promise<void> {
  const kernel = kernelOn(world.db, viewClock);
  const set = await kernel.stages.setWorkflowBudget(callerOf(world.rowan), {
    harnessId: world.harnessId,
    monthlyMinor: 100,
  });
  expect(set.status).toBe('accepted');
  const { figures, section } = await automationOf(world);
  expect(figures[2]).toEqual(['Monthly budget', '$1.00', '$0.00 left this month']);
  expect(section?.querySelector('[data-budget-spent]')?.textContent).toContain(
    'no hosted run starts on this workflow until next month',
  );
}

async function viewerSeesNoControl(world: BoardWorld): Promise<void> {
  const { section } = await automationOf(world, world.viewer.email);
  expect(section?.querySelector('[data-automation-cost]')).not.toBeNull();
  expect(section?.querySelector('form[data-command="set_workflow_budget"]')).toBeNull();
}

describe.skipIf(!testServer)('the Flow screen automation cost', () => {
  it('HE-13 shows this month and last month for every run of the workflow, metered and subscription apart', () =>
    inFlow(monthsShown));

  it('HE-12 shows the workflow budget, what is left and, once spent, that no hosted run starts', () =>
    inFlow(spentShown));

  it('HE-12 a viewer sees the cost and no budget control', () => inFlow(viewerSeesNoControl));
});
