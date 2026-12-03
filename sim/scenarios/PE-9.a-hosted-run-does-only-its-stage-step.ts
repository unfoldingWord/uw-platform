import assert from 'node:assert/strict';
import type { Caller } from '@uw/harness';
import { simDelegate } from '../fixtures.ts';
import {
  beatOf,
  builderFrontmatter,
  detailOf,
  itemEvents,
  itemOf,
  personaPrincipal,
  reasonOf,
  runWorld,
  seedPersona,
  startOn,
  stepOn,
  systemCaller,
  value,
  type RunWorld,
} from '../runs.ts';
import { greenFacts, shipPullRequest, simSha } from '../ship-fixtures.ts';
import { defineScenario } from '../scenario.ts';

type Step = 'read' | 'scout' | 'work' | 'submit';

const reviewerPage = '00000000-0000-4000-8000-000000009802';
const head = simSha('a11');
const outsideScope = { why: 'scout_outside_scope' };

async function stageOf(scene: RunWorld): Promise<string> {
  const item = await itemOf(scene.world, scene.itemId);
  assert.ok(item, 'the item is missing');
  return item.stageKey;
}

async function reviewerOn(scene: RunWorld): Promise<RunWorld> {
  const identity = 'agent:reviewer';
  const granted = await simDelegate(scene.world, scene.owner, {
    harnessId: scene.harnessId,
    persona: identity,
    capability: 'review',
    expiresAt: null,
    supersedes: null,
  });
  await seedPersona(scene, {
    id: reviewerPage,
    frontmatter: builderFrontmatter(scene, {
      identity,
      engine: 'openrouter-messages',
      model: 'z-ai/glm-5.3',
      provider: 'deepinfra',
      capability: 'review',
      toolset: ['read_page', 'record_run_step'],
      approve_at: 'no_real_or_plausible',
    }),
  });
  return {
    ...scene,
    delegationId: value(granted).id,
    pageId: reviewerPage,
    persona: personaPrincipal(scene.owner, identity),
  };
}

async function steps(scene: RunWorld, beat: Caller, runId: string, list: readonly Step[]) {
  for (const step of list) value(await stepOn(scene, beat, { runId, step }));
}

async function submitted(scene: RunWorld, beat: Caller, change: boolean): Promise<void> {
  if (change) {
    const facts = { itemId: scene.itemId, head, reviews: [] };
    scene.world.adapters.githubFacts.given(greenFacts(scene.world, facts));
  }
  const sent = await scene.world.kernel.items.submit(beat, {
    itemId: scene.itemId,
    to: null,
    evidence: {},
    change: change ? { pullRequest: shipPullRequest, head } : null,
  });
  assert.equal(value(sent).result, 'advanced');
}

async function oneRun(scene: RunWorld, work: readonly Step[], change: boolean): Promise<string> {
  const { runId } = value(await startOn(scene));
  const beat = await beatOf(scene);
  assert.equal(reasonOf(await startOn(scene)), 'lease_held');
  await steps(scene, beat, runId, ['read']);
  if (!work.includes('scout')) {
    const scouted = await stepOn(scene, beat, { runId, step: 'scout' });
    assert.equal(reasonOf(scouted), 'not_permitted');
    assert.deepEqual(detailOf(scouted), outsideScope);
  }
  await steps(scene, beat, runId, [...work, 'submit']);
  await submitted(scene, beat, change);
  const host = systemCaller(scene);
  value(await scene.world.kernel.runs.complete(host, runId, { result: 'submitted', review: null }));
  return runId;
}

function runSpans(names: readonly string[]): boolean {
  let live = 0;
  for (const name of names) {
    if (name === 'run_started') live += 1;
    if (name === 'run_completed') live -= 1;
    if (live > 1) return false;
  }
  return true;
}

export const scenario = defineScenario({
  id: 'PE-9',
  title:
    'one item walks Premise verified, Plan approved and Commits to PR with one hosted Builder run each, and a Reviewer run at CI and review verdict; only the run at Premise verified scouts, a scout anywhere else is refused, and no two runs on the item overlap',
  run: async (world) => {
    const scene = await runWorld(world);
    const visited: string[] = [];
    visited.push(await stageOf(scene));
    await oneRun(scene, ['scout'], false);
    visited.push(await stageOf(scene));
    await oneRun(scene, [], false);
    visited.push(await stageOf(scene));
    await oneRun(scene, ['work'], true);
    visited.push(await stageOf(scene));
    const reviewer = await reviewerOn(scene);
    const { runId } = value(await startOn(reviewer));
    const beat = await beatOf(reviewer);
    await steps(reviewer, beat, runId, ['read']);
    const scouted = await stepOn(reviewer, beat, { runId, step: 'scout' });
    assert.deepEqual(detailOf(scouted), outsideScope);
    await steps(reviewer, beat, runId, ['work']);
    const held = await world.kernel.runs.holdPremise(systemCaller(reviewer), runId, {
      reason: 'the premise no longer holds',
    });
    assert.deepEqual(detailOf(held), outsideScope);
    const names = (await itemEvents(scene, scene.itemId)).map((event) => event.name);
    const started = names.filter((name) => name === 'run_started').length;
    assert.deepEqual(visited, ['scope', 'plan', 'build', 'check']);
    assert.equal(started, 4);
    assert.ok(runSpans(names), 'two runs on the item overlapped');
    assert.equal(names.includes('premise_held'), false);
    return { state: { visited, started, reviewerScout: detailOf(scouted) } };
  },
});
