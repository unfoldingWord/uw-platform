import assert from 'node:assert/strict';
import type { Caller } from '@uw/harness';
import {
  beatOf,
  detailOf,
  itemEvents,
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
  value(await scene.world.kernel.runs.attachPlan(host, runId, { report }));
  value(await stepOn(scene, beat, { runId, step: 'submit' }));
  return { runId, result: await submit(scene, beat) };
}

function planOf(scene: RunWorld) {
  return scene.world.adapters.store.transaction((tx) => tx.pages.read.planFor(scene.itemId));
}

async function buildRefusesAPlan(scene: RunWorld): Promise<unknown> {
  const { runId } = value(await startOn(scene));
  const beat = await beatOf(scene);
  value(await stepOn(scene, beat, { runId, step: 'read' }));
  const step = await stepOn(scene, beat, { runId, step: 'plan' });
  assert.deepEqual(detailOf(step), { why: 'plan_outside_plan' });
  const attached = await scene.world.kernel.runs.attachPlan(systemCaller(scene), runId, { report });
  assert.deepEqual(detailOf(attached), { why: 'plan_outside_plan' });
  return detailOf(step);
}

async function byDefault(scene: RunWorld) {
  await scoped(scene);
  const premise = (await itemEvents(scene, scene.itemId)).find(
    (event) => event.name === 'premise_verified',
  );
  assert.equal(premise?.evidence['reason'], 'still wanted');
  assert.equal(await stageOf(scene), 'plan');
  const { runId, result } = await planned(scene);
  assert.equal(result, 'advanced');
  value(
    await scene.world.kernel.runs.complete(systemCaller(scene), runId, {
      result: 'submitted',
      review: null,
    }),
  );
  const page = await planOf(scene);
  assert.ok(page, 'no plan page for the item');
  assert.equal(page.frontmatter['item'], scene.itemId);
  const attached = (await itemEvents(scene, scene.itemId)).filter(
    (event) => event.name === 'plan_attached',
  );
  assert.equal(attached.length, 1, 'a replayed plan was attached twice');
  assert.deepEqual(attached[0]?.evidence, { pageId: page.id, runId });
  assert.equal(page.version, 1);
  assert.equal(await stageOf(scene), 'build');
  const refused = await buildRefusesAPlan(scene);
  return { planAttached: true, refused };
}

export const scenario = defineScenario({
  id: 'PE-11',
  title:
    "the Builder's run at Plan approved writes one plan page linked to the item, the item moves to Commits to PR, and a plan step there is refused",
  run: async (world) => ({ state: await byDefault(await runWorld(world)) }),
});
