import { principalSchema, type Principal } from '@uw/contracts';
import { closeEmbeddedTemplate } from '@uw/db/embedded';
import { software, type Caller } from '@uw/harness';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  agentAttempts,
  gateViolations,
  type AgentAttempt,
  type Decide,
  type Violation,
} from '../agent-boundary.ts';
import { stageViolations, type StageCommands } from '../stage-boundary.ts';
import { createSimHarness, simParkedAtCheck } from '../fixtures.ts';
import { createWorld, type World } from '../world.ts';

afterAll(closeEmbeddedTemplate);

type Scene = {
  readonly world: World;
  readonly target: { readonly itemId: string; readonly harnessId: string };
  readonly attempts: readonly AgentAttempt[];
};

async function openScene(): Promise<Scene> {
  const world = await createWorld();
  try {
    const { harness, admin } = await createSimHarness(world, software);
    const parked = await simParkedAtCheck(world, { harnessId: harness.id, admin, title: 'Gate' });
    const attempts = await agentAttempts(world, harness.id);
    return { world, target: { itemId: parked.itemId, harnessId: harness.id }, attempts };
  } catch (error) {
    await world.close();
    throw error;
  }
}

async function inScene(work: (scene: Scene) => Promise<void>): Promise<void> {
  const scene = await openScene();
  try {
    await work(scene);
  } finally {
    await scene.world.close();
  }
}

function sharedScene(): () => Scene {
  let current: Scene | null = null;
  beforeAll(async () => {
    current = await openScene();
  });
  afterAll(async () => {
    await current?.world.close();
  });
  return () => {
    if (current === null) throw new Error('the shared scene is not open');
    return current;
  };
}

function laundered(caller: Caller): Caller {
  const { actor } = caller;
  const human: Principal = principalSchema.parse({
    identity: `human:${actor.personId ?? ''}`,
    kind: 'person',
    personId: actor.personId,
    email: 'laundered@unfoldingword.org',
    grants: actor.grants,
    interactive: true,
  });
  return { ...caller, actor: human };
}

function bypassingDecide(world: World): Decide {
  return (caller, input) => world.kernel.gates.decide(laundered(caller), input);
}

function acceptingDecide(world: World): Decide {
  return async (_caller, input) => {
    const item = await world.adapters.store.transaction((tx) =>
      tx.harnessItems.read.byId(input.itemId),
    );
    if (item === null) throw new Error('the planted decide lost the item');
    return { status: 'accepted', value: { decisionId: input.itemId, item, advanced: false } };
  };
}

const silentDecide: Decide = async (caller) => ({
  status: 'error',
  reason: 'not_permitted',
  detail: { actor: caller.actor.identity },
});

function bypassingStages(world: World): StageCommands {
  const { stages } = world.kernel;
  return {
    activate: (caller, input) => stages.activate(laundered(caller), input),
    createStage: (caller, input) => stages.createStage(laundered(caller), input),
    updateStage: (caller, input) => stages.updateStage(laundered(caller), input),
    reorderStages: (caller, input) => stages.reorderStages(laundered(caller), input),
    removeStage: (caller, input) => stages.removeStage(laundered(caller), input),
    pause: (caller, input) => stages.pause(laundered(caller), input),
    resume: (caller, input) => stages.resume(laundered(caller), input),
    setHostedBuilder: (caller, input) => stages.setHostedBuilder(laundered(caller), input),
    setWorkflowBudget: (caller, input) => stages.setWorkflowBudget(laundered(caller), input),
    setFixClaim: (caller, input) => stages.setFixClaim(laundered(caller), input),
    setTitle: (caller, input) => stages.setTitle(laundered(caller), input),
    setFreeze: (caller, input) => stages.setFreeze(laundered(caller), input),
    setShadow: (caller, input) => stages.setShadow(laundered(caller), input),
    setStageRules: (caller, input) => stages.setStageRules(laundered(caller), input),
    changeTemplate: (caller, input) => stages.changeTemplate(laundered(caller), input),
  };
}

function labelsWith(violations: readonly Violation[], why: string): ReadonlySet<string> {
  return new Set(violations.filter((v) => v.why.includes(why)).map((v) => v.label));
}

async function bypassIsCaught(scene: Scene): Promise<void> {
  const { world, target, attempts } = scene;
  const violations = await gateViolations(world, target, attempts, bypassingDecide(world));
  const accepted = labelsWith(violations, 'accepted');
  expect(accepted).toContain('admin org, bare persona agent:reviewer');
  expect(violations.some((v) => v.label === 'gate_decisions')).toBe(true);
  expect(violations.some((v) => v.why.startsWith('the item moved'))).toBe(true);
}

async function acceptanceIsCaught(scene: Scene): Promise<void> {
  const { world, target, attempts } = scene;
  const violations = await gateViolations(world, target, attempts, acceptingDecide(world));
  const accepted = labelsWith(violations, 'the decision was accepted');
  expect([...accepted].sort()).toEqual(attempts.map((attempt) => attempt.label).sort());
}

async function silenceIsCaught(scene: Scene): Promise<void> {
  const { world, target, attempts } = scene;
  const violations = await gateViolations(world, target, attempts, silentDecide);
  expect(labelsWith(violations, 'the log gained []').size).toBe(attempts.length);
  expect(labelsWith(violations, 'replied not_permitted').size).toBe(attempts.length);
}

async function stageBypassIsCaught(scene: Scene): Promise<void> {
  const { world, target, attempts } = scene;
  const violations = await stageViolations(
    world,
    target.harnessId,
    attempts,
    bypassingStages(world),
  );
  const first = 'admin org, bare persona agent:reviewer, ';
  const accepted = violations.filter((v) => v.startsWith(first) && v.endsWith(': accepted'));
  expect(accepted).toContain(`${first}activate the software template: accepted`);
  expect(accepted).toContain(`${first}reorderStages reversed: accepted`);
  expect(violations).toContain('harness_stages changed');
  expect(violations).toContain('a harness was activated');
}

async function mispinnedReadabilityIsCaught(scene: Scene): Promise<void> {
  const { world, target, attempts } = scene;
  const flipped = attempts
    .slice(0, 2)
    .map((attempt) => ({ ...attempt, readable: !attempt.readable }));
  const violations = await gateViolations(world, target, flipped, world.kernel.gates.decide);
  const disagreeing = labelsWith(violations, 'disagrees with the read');
  expect([...disagreeing].sort()).toEqual(flipped.map((attempt) => attempt.label).sort());
}

async function everyFormIsBuilt({ attempts }: Scene): Promise<void> {
  const labels = attempts.map((attempt) => attempt.label);
  const identities = attempts.map((attempt) => attempt.actor.identity);
  expect(attempts).toHaveLength(13 * 4 + 3 + 3 + 1);
  expect(attempts.filter((attempt) => attempt.readable)).toHaveLength(6 * 4 + 7);
  expect(new Set(labels).size).toBe(attempts.length);
  expect(identities.filter((identity) => !identity.startsWith('agent:'))).toEqual([]);
}

const shared = sharedScene();

const SCENE_TAKES_OVER_30S_ON_CI_TIMEOUT_MS = 120_000;

describe(
  'AB-7 the runtime check fails on a planted gate command that lets an agent decide',
  { timeout: SCENE_TAKES_OVER_30S_ON_CI_TIMEOUT_MS },
  () => {
    it('names the attempts a planted decide that launders the agent into a person lets through', () =>
      inScene(bypassIsCaught));

    it('names every attempt a planted decide accepts without writing anything', () =>
      acceptanceIsCaught(shared()));

    it('flags a planted decide that refuses not_permitted and records no event', () =>
      silenceIsCaught(shared()));

    it('flags attempts whose pinned readability disagrees with what the harness read allows', () =>
      mispinnedReadabilityIsCaught(shared()));

    it('flags a planted stage command that lets a laundered agent lower a gate', () =>
      inScene(stageBypassIsCaught));
  },
);

describe(
  'the runtime boundary check builds every grant combination and identity form',
  { timeout: SCENE_TAKES_OVER_30S_ON_CI_TIMEOUT_MS },
  () => {
    it('builds four identity forms per grant set plus delegated, beat and revoked identities', () =>
      everyFormIsBuilt(shared()));
  },
);
