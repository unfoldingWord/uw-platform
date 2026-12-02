import { closeEmbeddedTemplate } from '@uw/db/embedded';
import { rewritePageFrontmatter } from '@uw/db/test-seed';
import { HOSTED_RUN_CEILING_MINOR } from '@uw/harness';
import { afterAll, describe, expect, it } from 'vitest';
import { simCaller } from '../fixtures.ts';
import {
  beatOf,
  builderFrontmatter,
  detailOf,
  itemEvents,
  itemInScope,
  reasonOf,
  runWorld,
  startOn,
  value,
  type RunWorld,
} from '../runs.ts';
import { createWorld } from '../world.ts';

afterAll(closeEmbeddedTemplate);

const CEILING = HOSTED_RUN_CEILING_MINOR;

async function inWorld(work: (scene: RunWorld) => Promise<void>): Promise<void> {
  const world = await createWorld();
  try {
    await work(await runWorld(world));
  } finally {
    await world.close();
  }
}

function budgetOf(scene: RunWorld, monthlyMinor: number) {
  return rewritePageFrontmatter(
    scene.world.database.db,
    scene.pageId,
    builderFrontmatter(scene, { budget: { monthly_minor: monthlyMinor, currency: 'USD' } }),
  );
}

async function revoke(scene: RunWorld): Promise<void> {
  const caller = simCaller(scene.world, scene.owner);
  value(await scene.world.kernel.delegations.revoke(caller, { delegationId: scene.delegationId }));
}

async function budgetRefusals(scene: RunWorld, itemId: string) {
  const events = await itemEvents(scene, itemId);
  return events.filter((event) => event.name === 'budget_refused');
}

async function startUnauthorised(scene: RunWorld): Promise<void> {
  await budgetOf(scene, 0);
  await revoke(scene);
  const outcome = await startOn(scene);
  expect(reasonOf(outcome)).toBe('delegation_lapsed');
  expect(await budgetRefusals(scene, scene.itemId)).toEqual([]);
}

async function claimUnauthorised(scene: RunWorld): Promise<void> {
  const beat = await beatOf(scene);
  await budgetOf(scene, 0);
  await revoke(scene);
  const claim = { itemId: scene.itemId, delegationId: scene.delegationId };
  const outcome = await scene.world.kernel.items.claim(beat, claim);
  expect(reasonOf(outcome)).toBe('delegation_lapsed');
  expect(await budgetRefusals(scene, scene.itemId)).toEqual([]);
}

async function runsInFlightHoldTheirCeiling(scene: RunWorld): Promise<void> {
  await budgetOf(scene, 2 * CEILING);
  value(await startOn(scene));
  const second = await itemInScope(scene, 'A second run');
  value(await startOn(scene, { itemId: second }));
  const third = await itemInScope(scene, 'A third run');
  const refused = await startOn(scene, { itemId: third });
  expect(reasonOf(refused)).toBe('persona_budget_spent');
  expect(detailOf(refused)).toEqual({
    persona: 'agent:builder',
    spentMinor: 2 * CEILING,
    budgetMinor: 2 * CEILING,
    currency: 'USD',
  });
}

async function aBudgetBelowOneCeilingAdmitsNoRun(scene: RunWorld): Promise<void> {
  await budgetOf(scene, CEILING - 1);
  expect(reasonOf(await startOn(scene))).toBe('persona_budget_spent');
  await budgetOf(scene, CEILING);
  value(await startOn(scene));
}

async function workflowRunsHoldTheirCeiling(scene: RunWorld): Promise<void> {
  const admin = simCaller(scene.world, scene.admin);
  const budget = { harnessId: scene.harnessId, monthlyMinor: CEILING };
  value(await scene.world.kernel.stages.setWorkflowBudget(admin, budget));
  value(await startOn(scene));
  const second = await itemInScope(scene, 'A second run');
  const refused = await startOn(scene, { itemId: second });
  expect(reasonOf(refused)).toBe('workflow_budget_spent');
  expect(detailOf(refused)).toMatchObject({ spentMinor: CEILING, budgetMinor: CEILING });
}

describe('HE-11 a budget refusal comes only after the start or claim is authorised', () => {
  it('HE-11 a start with a spent budget and a revoked delegation is refused for the delegation, recording no budget refusal', () =>
    inWorld(startUnauthorised));

  it('HE-11 a claim with a spent budget by a beat whose delegation was revoked records no budget refusal', () =>
    inWorld(claimUnauthorised));
});

describe('HE-11 admission reserves a per-run ceiling for every run still going', () => {
  it('HE-11 a persona admits a run only while its runs in flight, each at its ceiling, leave room for one more', () =>
    inWorld(runsInFlightHoldTheirCeiling));

  it('HE-11 a persona budget below one run ceiling admits no hosted run', () =>
    inWorld(aBudgetBelowOneCeilingAdmitsNoRun));

  it('HE-12 a workflow admits a run only while its runs in flight leave room for one more ceiling', () =>
    inWorld(workflowRunsHoldTheirCeiling));
});
