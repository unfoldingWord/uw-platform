import assert from 'node:assert/strict';
import { rewritePageFrontmatter } from '@uw/db/test-seed';
import { HOSTED_RUN_CEILING_MINOR } from '@uw/harness';
import {
  beatOf,
  builderFrontmatter,
  detailOf,
  itemEvents,
  itemInScope,
  reasonOf,
  runWorld,
  startOn,
  stepOn,
  value,
  type RunWorld,
} from '../runs.ts';
import { defineScenario } from '../scenario.ts';

function budgetOf(scene: RunWorld, monthlyMinor: number) {
  return rewritePageFrontmatter(
    scene.world.database.db,
    scene.pageId,
    builderFrontmatter(scene, { budget: { monthly_minor: monthlyMinor, currency: 'USD' } }),
  );
}

async function refusalsOn(scene: RunWorld, itemId: string) {
  const events = await itemEvents(scene, itemId);
  return events.filter((event) => event.name === 'budget_refused').map((event) => event.evidence);
}

export const scenario = defineScenario({
  id: 'HE-11',
  title:
    'a persona with no budget starts no run; once its month-to-date run cost, each run still going held at its per-run ceiling, leaves no room for another ceiling the next start is refused persona_budget_spent, recorded once on the item',
  run: async (world) => {
    const scene = await runWorld(world);
    await budgetOf(scene, 0);
    const none = await startOn(scene);
    assert.equal(reasonOf(none), 'persona_budget_spent');
    assert.deepEqual(detailOf(none), {
      persona: 'agent:builder',
      spentMinor: 0,
      budgetMinor: 0,
      currency: 'USD',
    });
    await budgetOf(scene, HOSTED_RUN_CEILING_MINOR);
    const { runId } = value(await startOn(scene));
    const beat = await beatOf(scene);
    for (let step = 0; step < 4; step += 1) {
      value(await stepOn(scene, beat, { runId, step: 'work' }));
    }
    const another = await itemInScope(scene, 'Start once the budget is spent');
    assert.equal(reasonOf(await startOn(scene, { itemId: another })), 'persona_budget_spent');
    assert.equal(reasonOf(await startOn(scene, { itemId: another })), 'persona_budget_spent');
    const first = await refusalsOn(scene, scene.itemId);
    const second = await refusalsOn(scene, another);
    const spent = {
      why: 'persona_budget_spent',
      persona: 'agent:builder',
      spentMinor: HOSTED_RUN_CEILING_MINOR,
      budgetMinor: HOSTED_RUN_CEILING_MINOR,
      currency: 'USD',
    };
    assert.deepEqual(second, [spent]);
    assert.equal(first.length, 1);
    return { state: { first, second } };
  },
});
