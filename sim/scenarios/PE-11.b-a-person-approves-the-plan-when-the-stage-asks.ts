import assert from 'node:assert/strict';
import type { Caller } from '@uw/harness';
import { simCaller, simSeenHead } from '../fixtures.ts';
import {
  beatOf,
  itemOf,
  runWorld,
  startOn,
  stepOn,
  systemCaller,
  value,
  type RunWorld,
} from '../runs.ts';
import { defineScenario } from '../scenario.ts';
import type { PlanReport } from '@uw/contracts';

const report: PlanReport = {
  changes: 'Wire the run host to the queue.',
  files: ['apps/run-host/queue.ts'],
  proof: 'A test enqueues one item and sees one run start.',
  riskTier: 'standard',
  riskDomains: [],
};

async function stageOf(scene: RunWorld): Promise<string> {
  const item = await itemOf(scene.world, scene.itemId);
  assert.ok(item, 'the item is missing');
  return item.stageKey;
}

async function submit(scene: RunWorld, beat: Caller): Promise<string> {
  const sent = await scene.world.kernel.items.submit(beat, {
    itemId: scene.itemId,
    to: null,
    evidence: {},
    change: null,
  });
  return value(sent).result;
}

async function scoped(scene: RunWorld): Promise<void> {
  const { runId } = value(await startOn(scene));
  const beat = await beatOf(scene);
  for (const step of ['read', 'scout'] as const) value(await stepOn(scene, beat, { runId, step }));
  const host = systemCaller(scene);
  value(await scene.world.kernel.runs.verifyPremise(host, runId, { reason: 'still wanted' }));
  value(await stepOn(scene, beat, { runId, step: 'submit' }));
  assert.equal(await submit(scene, beat), 'advanced');
  value(await scene.world.kernel.runs.complete(host, runId, { result: 'submitted', review: null }));
}

async function planned(
  scene: RunWorld,
): Promise<{ readonly runId: string; readonly result: string }> {
  const { runId } = value(await startOn(scene));
  const beat = await beatOf(scene);
  for (const step of ['read', 'plan'] as const) value(await stepOn(scene, beat, { runId, step }));
  const host = systemCaller(scene);
  value(await scene.world.kernel.runs.attachPlan(host, runId, { report }));
  value(await stepOn(scene, beat, { runId, step: 'submit' }));
  return { runId, result: await submit(scene, beat) };
}

function planOf(scene: RunWorld) {
  return scene.world.adapters.store.transaction((tx) => tx.pages.read.planFor(scene.itemId));
}

async function toPersonApproval(scene: RunWorld): Promise<void> {
  const stages = await scene.world.adapters.store.transaction((tx) =>
    tx.harnessStages.read.forHarness(scene.harnessId),
  );
  const plan = stages.find((stage) => stage.key === 'plan');
  assert.ok(plan, 'no Plan approved stage');
  const rules = {
    id: plan.id,
    agentPickup: plan.agentPickup,
    exitGate: 'human_approval' as const,
    wipLimit: plan.wipLimit,
    instructionsPageId: plan.instructionsPageId,
    validators: plan.validators,
  };
  const caller = simCaller(scene.world, scene.admin);
  value(
    await scene.world.kernel.stages.setStageRules(caller, {
      harnessId: scene.harnessId,
      stages: [rules],
    }),
  );
}

async function personApproves(scene: RunWorld) {
  await toPersonApproval(scene);
  await scoped(scene);
  const { result } = await planned(scene);
  assert.equal(result, 'parked');
  assert.equal(await stageOf(scene), 'plan');
  const page = await planOf(scene);
  assert.ok(page, 'the parked item has no plan to show');
  const decided = await scene.world.kernel.gates.decide(simCaller(scene.world, scene.admin), {
    itemId: scene.itemId,
    decision: 'approve',
    reason: null,
    findings: [],
    seenHead: await simSeenHead(scene.world, scene.itemId),
  });
  value(decided);
  assert.equal(await stageOf(scene), 'build');
  return { parkedWithPlan: page.type === 'plan' };
}

export const scenario = defineScenario({
  id: 'PE-11',
  title:
    "switched to a person's approval, the item parks at Plan approved with its plan page until a person approves it, then moves to Commits to PR",
  run: async (world) => ({ state: await personApproves(await runWorld(world)) }),
});
