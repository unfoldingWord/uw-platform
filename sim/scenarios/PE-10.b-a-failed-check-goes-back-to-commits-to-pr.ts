import assert from 'node:assert/strict';
import type { HarnessEvent } from '@uw/contracts';
import { simAgent, simCaller } from '../fixtures.ts';
import { reviewWorld, type ReviewWorld } from '../review-runs.ts';
import { beatOf, itemEvents, itemOf, startOn, value } from '../runs.ts';
import { defineScenario } from '../scenario.ts';
import { greenFacts, shipPullRequest, simSha } from '../ship-fixtures.ts';

const changes = {
  verdict: 'request_changes' as const,
  findings: [{ text: 'The board change drops the empty state.', weight: 'real' as const }],
  resolvedProvider: 'deepinfra',
  resolvedModel: 'z-ai/glm-5.3',
};

function tail(events: readonly HarnessEvent[], count: number) {
  return events.slice(-count).map((event) => ({ name: event.name, evidence: event.evidence }));
}

async function stageOf(scene: ReviewWorld): Promise<string | undefined> {
  return (await itemOf(scene.world, scene.itemId))?.stageKey;
}

function givenFacts(scene: ReviewWorld, head: string, red: boolean): void {
  const facts = greenFacts(scene.world, { itemId: scene.itemId, head, reviews: [] });
  const checks = facts.checks.map((check, index) =>
    red && index === 0 ? { ...check, conclusion: 'failure' as const } : check,
  );
  scene.world.adapters.githubFacts.given({ ...facts, checks });
}

async function pushed(scene: ReviewWorld, head: string, red: boolean): Promise<void> {
  const { world, admin, itemId } = scene;
  const agent = simAgent(admin, `${admin.personId ?? ''}/builder`, { interactive: true });
  const builder = simCaller(world, agent);
  value(await world.kernel.items.claim(builder, { itemId, delegationId: null }));
  givenFacts(scene, head, red);
  const change = { pullRequest: shipPullRequest, head };
  const submitted = value(
    await world.kernel.items.submit(builder, { itemId, to: null, evidence: {}, change }),
  );
  assert.equal(submitted.item.stageKey, 'check');
}

async function checkedOnCi(scene: ReviewWorld): Promise<void> {
  const admin = simCaller(scene.world, scene.admin);
  const change = { validators: ['checks_green'] };
  const stage = { harnessId: scene.harnessId, stageKey: 'check', change };
  value(await scene.world.kernel.stages.updateStage(admin, stage));
}

async function changesRequested(scene: ReviewWorld): Promise<void> {
  value(await scene.world.kernel.runs.postReview(scene.host, scene.runId, changes));
  assert.equal(await stageOf(scene), 'build');
  assert.deepEqual(tail(await itemEvents(scene, scene.itemId), 2), [
    { name: 'checks_failed', evidence: { stage: 'check', failures: ['changes_requested'] } },
    {
      name: 'loop_edge_taken',
      evidence: { from: 'check', to: 'build', reason: 'changes_requested' },
    },
  ]);
}

async function ciRed(scene: ReviewWorld): Promise<void> {
  await pushed(scene, simSha('b2'), true);
  const { runId } = value(await startOn(scene));
  const beat = await beatOf(scene);
  const held = value(
    await scene.world.kernel.items.submit(beat, {
      itemId: scene.itemId,
      to: null,
      evidence: {},
      change: null,
    }),
  );
  assert.equal(held.result, 'checks_failed');
  assert.deepEqual(held.failures, ['checks_green: checks_not_green']);
  assert.equal(held.item.stageKey, 'build');
  value(
    await scene.world.kernel.runs.complete(scene.host, runId, {
      result: 'submitted',
      review: null,
    }),
  );
  assert.deepEqual(tail(await itemEvents(scene, scene.itemId), 1)[0]?.name, 'run_completed');
  const looped = (await itemEvents(scene, scene.itemId)).filter(
    (event) => event.name === 'loop_edge_taken',
  );
  assert.deepEqual(looped.at(-1)?.evidence, {
    from: 'check',
    to: 'build',
    reason: 'checks_not_green',
  });
}

async function thirdRound(scene: ReviewWorld): Promise<void> {
  await pushed(scene, simSha('b3'), false);
  const { runId } = value(await startOn(scene));
  value(await scene.world.kernel.runs.postReview(scene.host, runId, changes));
  assert.equal(await stageOf(scene), 'check');
  const personId = scene.owner.personId ?? '';
  assert.deepEqual(tail(await itemEvents(scene, scene.itemId), 2), [
    { name: 'checks_failed', evidence: { stage: 'check', failures: ['review_rounds_exhausted'] } },
    {
      name: 'handed_to_person',
      evidence: { personId, why: 'review_rounds_exhausted', rounds: 3 },
    },
  ]);
  assert.equal((await itemOf(scene.world, scene.itemId))?.holder, `human:${personId}`);
}

export const scenario = defineScenario({
  id: 'PE-10',
  title:
    'a failed Check sends the item back to Commits to PR under the Reviewer delegation, naming why: a requested-changes review, then red CI; the third round, of either kind, hands the item to the person who delegated the Reviewer instead',
  run: async (world) => {
    const scene = await reviewWorld(world, { checkLoop: true });
    await checkedOnCi(scene);
    await changesRequested(scene);
    await ciRed(scene);
    await thirdRound(scene);
    const names = (await itemEvents(scene, scene.itemId)).map((event) => event.name);
    return { state: { loops: names.filter((name) => name === 'loop_edge_taken').length } };
  },
});
