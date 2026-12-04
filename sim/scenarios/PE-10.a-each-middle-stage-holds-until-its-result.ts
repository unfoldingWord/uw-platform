import assert from 'node:assert/strict';
import { software, type Caller, type KernelOutcome } from '@uw/harness';
import {
  createSimHarness,
  readSpend,
  simAdvance,
  simAgent,
  simCaller,
  simPerson,
  simPlan,
} from '../fixtures.ts';
import { defineScenario } from '../scenario.ts';
import { approvedBy, greenFacts, shipPullRequest, simSha } from '../ship-fixtures.ts';
import type { World } from '../world.ts';

const head = simSha('a10e');

function valueOf<T>(outcome: KernelOutcome<T>): T {
  if (outcome.status !== 'accepted') throw new Error(`refused: ${outcome.reason}`);
  return outcome.value;
}

type Cast = { readonly world: World; readonly itemId: string; readonly builder: Caller };

type Change = { readonly pullRequest: typeof shipPullRequest; readonly head: string } | null;

async function cast(world: World): Promise<Cast> {
  const { harness } = await createSimHarness(world, software, { exitChecks: 'template' });
  await readSpend(world);
  const owner = await simPerson(world, 2, [
    { role: 'editor', scopeKind: 'jd_area', scopeArea: '80-89' },
  ]);
  const { itemId } = valueOf(
    await world.kernel.items.enqueue(simCaller(world, owner), {
      harnessId: harness.id,
      title: 'Retry the sync job',
      pageId: null,
      priority: 1,
      due: null,
      delegationId: null,
    }),
  );
  await simAdvance(world, { harnessId: harness.id, itemId, worker: owner, through: ['package'] });
  const builder = simCaller(
    world,
    simAgent(owner, `${owner.personId}/builder`, { interactive: true }),
  );
  return { world, itemId, builder };
}

async function heldThenPassed(
  scene: Cast,
  expected: readonly string[],
  record: () => Promise<Change>,
): Promise<string> {
  const { world, itemId, builder } = scene;
  valueOf(await world.kernel.items.claim(builder, { itemId, delegationId: null }));
  const submit = (change: Change) =>
    world.kernel.items.submit(builder, { itemId, to: null, evidence: {}, change });
  const held = valueOf(await submit(null));
  assert.equal(held.result, 'checks_failed');
  assert.deepEqual(held.failures, expected);
  const passed = valueOf(await submit(await record()));
  assert.equal(passed.result, 'advanced');
  return passed.item.stageKey;
}

async function stepRun(scene: Cast, step: 'scout' | 'plan'): Promise<string> {
  const runId = scene.world.adapters.ids.next();
  valueOf(
    await scene.world.kernel.items.recordRunStep(scene.builder, {
      itemId: scene.itemId,
      runId,
      step,
      tokensIn: 1,
      tokensOut: 1,
      costBasis: 'subscription',
    }),
  );
  return runId;
}

async function walk(scene: Cast): Promise<readonly string[]> {
  const { world, itemId, builder } = scene;
  const given = (reviews: Parameters<typeof greenFacts>[1]['reviews']) =>
    world.adapters.githubFacts.given(greenFacts(world, { itemId, head, reviews }));
  return [
    await heldThenPassed(
      scene,
      ['premise_holds: no holds verdict since the item entered the stage'],
      async () => {
        const runId = await stepRun(scene, 'scout');
        valueOf(
          await world.kernel.items.recordPremise(builder, {
            itemId,
            runId,
            reason: 'still wanted',
          }),
        );
        return null;
      },
    ),
    await heldThenPassed(scene, ['plan_attached: no plan page'], async () => {
      const runId = await stepRun(scene, 'plan');
      valueOf(await world.kernel.items.attachPlan(builder, { itemId, runId, plan: simPlan }));
      return null;
    }),
    await heldThenPassed(scene, ['pull_request_declared: no_pull_request'], async () => {
      given([]);
      return { pullRequest: shipPullRequest, head };
    }),
    await heldThenPassed(scene, ['reviewer_approved_head: no_reviewer_approval'], async () => {
      given([approvedBy('uw-reviewer[bot]', 'Anthropic', head, 9100000401)]);
      return null;
    }),
  ];
}

export const scenario = defineScenario({
  id: 'PE-10',
  title:
    'each stage between Package and Ship holds an item, naming the check, until its own result is in: a holds verdict, a plan page, a declared pull request, green checks and a Reviewer approval of the head',
  run: async (world) => {
    const scene = await cast(world);
    const stages = await walk(scene);
    assert.deepEqual(stages, ['plan', 'build', 'check', 'ship']);
    return { state: { stages } };
  },
});
