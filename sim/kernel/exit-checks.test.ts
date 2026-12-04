import type { Principal } from '@uw/contracts';
import { closeEmbeddedTemplate } from '@uw/db/embedded';
import { software, type Caller, type KernelOutcome, type PullRequestFacts } from '@uw/harness';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createSimHarness,
  readSpend,
  simAdvance,
  simAgent,
  simCaller,
  simPerson,
  simPlan,
} from '../fixtures.ts';
import { approvedBy, greenFacts, shipPullRequest, simSha } from '../ship-fixtures.ts';
import { createWorld, type World } from '../world.ts';

afterAll(closeEmbeddedTemplate);

const area = { scopeKind: 'jd_area', scopeArea: '80-89' } as const;
const head = simSha('e75e');

type Scene = {
  readonly world: World;
  readonly harnessId: string;
  readonly editor: Principal;
  readonly builder: Caller;
  readonly other: Caller;
};

function value<T>(outcome: KernelOutcome<T>): T {
  if (outcome.status !== 'accepted') throw new Error(`refused: ${outcome.reason}`);
  return outcome.value;
}

function refusal(outcome: KernelOutcome<unknown>) {
  return outcome.status === 'error' ? { reason: outcome.reason, detail: outcome.detail } : null;
}

async function inScene(work: (scene: Scene) => Promise<void>): Promise<void> {
  const world = await createWorld();
  try {
    const { harness } = await createSimHarness(world, software, { exitChecks: 'template' });
    await readSpend(world);
    const editor = await simPerson(world, 6, [{ role: 'editor', ...area }]);
    const agent = (name: string) =>
      simCaller(world, simAgent(editor, `${editor.personId}/${name}`, { interactive: true }));
    await work({
      world,
      harnessId: harness.id,
      editor,
      builder: agent('builder'),
      other: agent('laptop'),
    });
  } finally {
    await world.close();
  }
}

function sceneIt(title: string, work: (scene: Scene) => Promise<void>): void {
  it(title, () => inScene(work));
}

async function atScope(scene: Scene): Promise<string> {
  const caller = simCaller(scene.world, scene.editor);
  const { itemId } = value(
    await scene.world.kernel.items.enqueue(caller, {
      harnessId: scene.harnessId,
      title: 'Retry the sync job',
      pageId: null,
      priority: 1,
      due: null,
      delegationId: null,
    }),
  );
  await simAdvance(scene.world, {
    harnessId: scene.harnessId,
    itemId,
    worker: scene.editor,
    through: ['package'],
  });
  return itemId;
}

function claim(scene: Scene, caller: Caller, itemId: string) {
  return scene.world.kernel.items.claim(caller, { itemId, delegationId: null });
}

function submit(
  scene: Scene,
  itemId: string,
  change: { pullRequest: typeof shipPullRequest; head: string } | null = null,
) {
  return scene.world.kernel.items.submit(scene.builder, { itemId, to: null, evidence: {}, change });
}

async function step(scene: Scene, caller: Caller, itemId: string, which: 'scout' | 'plan') {
  const runId = scene.world.adapters.ids.next();
  value(
    await scene.world.kernel.items.recordRunStep(caller, {
      itemId,
      runId,
      step: which,
      tokensIn: 1,
      tokensOut: 1,
      costBasis: 'subscription',
    }),
  );
  return runId;
}

function facts(
  scene: Scene,
  itemId: string,
  over: Partial<PullRequestFacts> = {},
): PullRequestFacts {
  const green = greenFacts(scene.world, { itemId, head, reviews: [] });
  return { ...green, ...over };
}

const change = { pullRequest: shipPullRequest, head };

async function premiseStage(scene: Scene, itemId: string): Promise<void> {
  value(await claim(scene, scene.builder, itemId));
  expect(value(await submit(scene, itemId))).toMatchObject({
    result: 'checks_failed',
    failures: ['premise_holds: no holds verdict since the item entered the stage'],
    item: { stageKey: 'scope', gateStatus: 'checks_failed' },
  });
  const runId = await step(scene, scene.builder, itemId, 'scout');
  const reason = 'the sync still drops jobs';
  value(await scene.world.kernel.items.recordPremise(scene.builder, { itemId, runId, reason }));
  expect(value(await submit(scene, itemId)).item.stageKey).toBe('plan');
}

async function planStage(scene: Scene, itemId: string): Promise<void> {
  value(await claim(scene, scene.builder, itemId));
  expect(value(await submit(scene, itemId))).toMatchObject({
    result: 'checks_failed',
    failures: ['plan_attached: no plan page'],
    item: { stageKey: 'plan' },
  });
  const runId = await step(scene, scene.builder, itemId, 'plan');
  value(await scene.world.kernel.items.attachPlan(scene.builder, { itemId, runId, plan: simPlan }));
  expect(value(await submit(scene, itemId)).item.stageKey).toBe('build');
}

async function buildStage(scene: Scene, itemId: string): Promise<void> {
  value(await claim(scene, scene.builder, itemId));
  expect(value(await submit(scene, itemId))).toMatchObject({
    result: 'checks_failed',
    failures: ['pull_request_declared: no_pull_request'],
    item: { stageKey: 'build' },
  });
  scene.world.adapters.githubFacts.given(facts(scene, itemId, { declaration: null }));
  expect(value(await submit(scene, itemId, change)).failures).toEqual([
    'pull_request_declared: declaration_missing',
  ]);
  scene.world.adapters.githubFacts.given(facts(scene, itemId));
  expect(value(await submit(scene, itemId, change)).item.stageKey).toBe('check');
}

async function checkStage(scene: Scene, itemId: string): Promise<void> {
  value(await claim(scene, scene.builder, itemId));
  const running = facts(scene, itemId).checks.map((check, index) =>
    index === 0 ? { ...check, conclusion: null } : check,
  );
  scene.world.adapters.githubFacts.given(facts(scene, itemId, { checks: running }));
  expect(value(await submit(scene, itemId))).toMatchObject({
    result: 'checks_failed',
    failures: ['checks_green: checks_pending', 'reviewer_approved_head: no_reviewer_approval'],
    item: { stageKey: 'check' },
  });
  const approved = [approvedBy('uw-reviewer[bot]', 'Anthropic', head, 9100000301)];
  scene.world.adapters.githubFacts.given(facts(scene, itemId, { reviews: approved }));
  expect(value(await submit(scene, itemId)).item.stageKey).toBe('ship');
}

async function walksToShip(scene: Scene): Promise<void> {
  const itemId = await atScope(scene);
  await premiseStage(scene, itemId);
  await planStage(scene, itemId);
  await buildStage(scene, itemId);
  await checkStage(scene, itemId);
}

async function personVouches(scene: Scene): Promise<void> {
  const itemId = await atScope(scene);
  const person = simCaller(scene.world, scene.editor);
  const input = { itemId, to: null, evidence: {}, change: null };
  for (const next of ['plan', 'build']) {
    value(await claim(scene, person, itemId));
    const submitted = value(await scene.world.kernel.items.submit(person, input));
    expect(submitted.item.stageKey).toBe(next);
  }
}

async function heldBy(
  scene: Scene,
  step: 'scout' | null,
): Promise<{ itemId: string; runId: string }> {
  const itemId = await atScope(scene);
  value(await claim(scene, scene.builder, itemId));
  const runId = step === null ? scene.world.adapters.ids.next() : await stepRun(scene, itemId);
  return { itemId, runId };
}

function stepRun(scene: Scene, itemId: string): Promise<string> {
  return step(scene, scene.builder, itemId, 'scout');
}

async function notTheHolder(scene: Scene): Promise<void> {
  const held = await heldBy(scene, 'scout');
  const premise = await scene.world.kernel.items.recordPremise(scene.other, {
    ...held,
    reason: 'it holds',
  });
  expect(refusal(premise)).toMatchObject({ reason: 'not_holder' });
}

async function wrongStage(scene: Scene): Promise<void> {
  const held = await heldBy(scene, 'scout');
  const plan = await scene.world.kernel.items.attachPlan(scene.builder, { ...held, plan: simPlan });
  expect(refusal(plan)).toMatchObject({
    reason: 'not_permitted',
    detail: { why: 'plan_outside_plan' },
  });
}

async function neverStarted(scene: Scene): Promise<void> {
  const held = await heldBy(scene, null);
  const premise = await scene.world.kernel.items.recordPremise(scene.builder, {
    ...held,
    reason: 'it holds',
  });
  expect(refusal(premise)).toMatchObject({ reason: 'run_not_found' });
}

async function twoLines(scene: Scene): Promise<void> {
  const held = await heldBy(scene, 'scout');
  const premise = await scene.world.kernel.items.recordPremise(scene.builder, {
    ...held,
    reason: 'one\ntwo',
  });
  expect(refusal(premise)).toMatchObject({ reason: 'malformed_command' });
}

describe('PE-10 each middle stage holds an item until its own result is in', () => {
  sceneIt(
    'holds one item at each stage from Premise verified to Ship until its result is recorded',
    walksToShip,
  );
  sceneIt(
    "lets a person's submit at Premise verified and Plan approved count as their judgement",
    personVouches,
  );
});

describe('PE-10 record_premise and attach_plan are for the holder, at their own stage, on their own run', () => {
  sceneIt('refuses a caller who does not hold the item', notTheHolder);
  sceneIt('refuses a plan outside Plan approved', wrongStage);
  sceneIt('refuses a run that was never started', neverStarted);
  sceneIt('refuses a reason that is not one line', twoLines);
});
