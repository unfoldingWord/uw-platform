import { closeEmbeddedTemplate } from '@uw/db/embedded';
import { afterAll, describe, expect, it } from 'vitest';
import { simAgent, simCaller } from '../fixtures.ts';
import { readWorldLog } from '../runner/log.ts';
import { reviewHead, reviewWorld, type ReviewWorld } from '../review-runs.ts';
import { itemEvents, itemOf, reasonOf, startOn, value } from '../runs.ts';
import { greenFacts, shipPullRequest } from '../ship-fixtures.ts';
import { createWorld } from '../world.ts';

afterAll(closeEmbeddedTemplate);

const changes = {
  verdict: 'request_changes' as const,
  findings: [{ text: 'The board change drops the empty state.', weight: 'real' as const }],
  resolvedProvider: 'deepinfra',
  resolvedModel: 'z-ai/glm-5.3',
};

async function inWorld(
  work: (scene: ReviewWorld) => Promise<void>,
  checkLoop = false,
): Promise<void> {
  const world = await createWorld();
  try {
    await work(await reviewWorld(world, { checkLoop }));
    expect((await readWorldLog(world.adapters.store)).drift).toEqual([]);
  } finally {
    await world.close();
  }
}

async function round(
  scene: ReviewWorld,
  runId: string | null,
  verdict: 'request_changes' | 'approve' = 'request_changes',
): Promise<void> {
  const id = runId ?? value(await startOn(scene)).runId;
  value(await scene.world.kernel.runs.postReview(scene.host, id, { ...changes, verdict }));
}

async function namesOf(scene: ReviewWorld): Promise<readonly string[]> {
  return (await itemEvents(scene, scene.itemId)).map((event) => event.name);
}

async function handsOff(scene: ReviewWorld): Promise<void> {
  await round(scene, scene.runId);
  await round(scene, null);
  expect(await namesOf(scene)).not.toContain('handed_to_person');
  await round(scene, null);
  const events = await itemEvents(scene, scene.itemId);
  const tail = events.slice(-4);
  expect(tail.map((event) => event.name)).toEqual([
    'run_completed',
    'item_released',
    'checks_failed',
    'handed_to_person',
  ]);
  expect(new Set(tail.map((event) => event.traceId)).size).toBe(1);
  expect(tail[2]?.evidence).toEqual({ stage: 'check', failures: ['review_rounds_exhausted'] });
  const personId = scene.owner.personId ?? '';
  expect(tail[3]?.evidence).toEqual({ personId, why: 'review_rounds_exhausted', rounds: 3 });
  expect(await itemOf(scene.world, scene.itemId)).toMatchObject({
    holder: `human:${personId}`,
    claimantKind: 'person',
    leaseExpiresAt: null,
    delegationId: null,
  });
  expect(reasonOf(await startOn(scene))).not.toBeNull();
}

async function reenters(scene: ReviewWorld): Promise<void> {
  await round(scene, scene.runId);
  await round(scene, null);
  const admin = simCaller(scene.world, scene.admin);
  const change = { feeds: ['check'] };
  const stage = { harnessId: scene.harnessId, stageKey: 'check', change };
  value(await scene.world.kernel.stages.updateStage(admin, stage));
  const { itemId } = scene;
  value(await scene.world.kernel.items.claim(admin, { itemId, delegationId: null }));
  value(
    await scene.world.kernel.items.submit(admin, {
      itemId,
      to: 'check',
      evidence: {},
      change: null,
    }),
  );
  await round(scene, null);
  await round(scene, null);
  expect(await namesOf(scene)).not.toContain('handed_to_person');
  await round(scene, null);
  expect((await namesOf(scene)).filter((name) => name === 'handed_to_person')).toHaveLength(1);
}

async function approvalsAndReuse(scene: ReviewWorld): Promise<void> {
  await round(scene, scene.runId);
  await round(scene, null, 'approve');
  const reused = greenFacts(scene.world, {
    itemId: scene.itemId,
    head: reviewHead,
    reviews: [
      {
        reviewId: 9200000001,
        reviewer: 'uw-reviewer[bot]',
        commit: reviewHead,
        state: 'changes_requested',
        provider: 'deepinfra',
        findings: [],
        submittedAt: null,
      },
    ],
  });
  scene.world.adapters.githubFacts.given(reused);
  await round(scene, null);
  await round(scene, null);
  expect(await namesOf(scene)).not.toContain('handed_to_person');
  const completed = (await itemEvents(scene, scene.itemId)).filter(
    (event) => event.name === 'run_completed',
  );
  expect(
    completed.map((event) => (event.evidence['review'] as { reviewId: number }).reviewId),
  ).toEqual([9200000001, 9200000002, 9200000001, 9200000001]);
}

async function loopsOf(scene: ReviewWorld): Promise<number> {
  return (await namesOf(scene)).filter((name) => name === 'loop_edge_taken').length;
}

async function backAtCheckWith(scene: ReviewWorld, reviewId: number): Promise<void> {
  const { world, admin, itemId } = scene;
  const agent = simAgent(admin, `${admin.personId ?? ''}/builder`, { interactive: true });
  const builder = simCaller(world, agent);
  value(await world.kernel.items.claim(builder, { itemId, delegationId: null }));
  const own = {
    reviewId,
    reviewer: 'uw-reviewer[bot]',
    commit: reviewHead,
    state: 'changes_requested' as const,
    provider: 'deepinfra',
    findings: [],
    submittedAt: null,
  };
  world.adapters.githubFacts.given(greenFacts(world, { itemId, head: reviewHead, reviews: [own] }));
  const change = { pullRequest: shipPullRequest, head: reviewHead };
  value(await world.kernel.items.submit(builder, { itemId, to: null, evidence: {}, change }));
}

async function reusedReviewStays(scene: ReviewWorld): Promise<void> {
  await round(scene, scene.runId);
  expect((await itemOf(scene.world, scene.itemId))?.stageKey).toBe('build');
  await backAtCheckWith(scene, 9200000001);
  await round(scene, null);
  await round(scene, null);
  expect(await loopsOf(scene)).toBe(1);
  expect(await namesOf(scene)).not.toContain('handed_to_person');
  expect((await itemOf(scene.world, scene.itemId))?.stageKey).toBe('check');
}

async function lapsedInFlight(scene: ReviewWorld): Promise<void> {
  const { connectors, clock } = scene.world.adapters;
  const post = connectors.review;
  connectors.review = async (request) => {
    clock.advance(7 * 24 * 60 * 60 * 1000);
    return post(request);
  };
  await round(scene, scene.runId);
  expect(await loopsOf(scene)).toBe(0);
  expect(await namesOf(scene)).toContain('run_completed');
  expect((await itemOf(scene.world, scene.itemId))?.stageKey).toBe('check');
}

describe('PE-10 a failed Check that sends the item back', () => {
  it('does not send the item back again for a review it already counted', () =>
    inWorld(reusedReviewStays, true));
  it('does not move the item when the run lost its lease while the review was posted', () =>
    inWorld(lapsedInFlight, true));
});

describe('review rounds', () => {
  it('PE-6 the third request_changes round hands the item to the delegating person', () =>
    inWorld(handsOff));
  it('PE-6 rounds count only since the item last entered its stage', () => inWorld(reenters));
  it('PE-6 an approve does not count as a round, and a reused review does not count twice', () =>
    inWorld(approvalsAndReuse));
});
