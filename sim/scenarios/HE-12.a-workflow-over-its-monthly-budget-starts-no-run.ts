import assert from 'node:assert/strict';
import { HOSTED_RUN_CEILING_MINOR } from '@uw/harness';
import { simCaller, simPerson } from '../fixtures.ts';
import {
  beatOf,
  harnessNames,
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

function setBudget(
  scene: RunWorld,
  caller: Parameters<typeof simCaller>[1],
  monthlyMinor: number | null,
) {
  return scene.world.kernel.stages.setWorkflowBudget(simCaller(scene.world, caller), {
    harnessId: scene.harnessId,
    monthlyMinor,
  });
}

export const scenario = defineScenario({
  id: 'HE-12',
  title:
    'an area admin sets a workflow budget; once the workflow month-to-date run cost, each run still going held at its per-run ceiling, leaves no room for another ceiling a hosted start is refused workflow_budget_spent, and clearing it lets the next start through',
  run: async (world) => {
    const scene = await runWorld(world);
    const editor = await simPerson(world, 7, [
      { role: 'editor', scopeKind: 'jd_area', scopeArea: '80-89' },
    ]);
    assert.equal(reasonOf(await setBudget(scene, editor, 5)), 'not_permitted');
    assert.equal(reasonOf(await setBudget(scene, scene.persona, 5)), 'not_permitted');
    const set = value(await setBudget(scene, scene.admin, HOSTED_RUN_CEILING_MINOR));
    assert.equal(set.harness.budgetMonthlyMinor, HOSTED_RUN_CEILING_MINOR);
    const { runId } = value(await startOn(scene));
    const beat = await beatOf(scene);
    value(await stepOn(scene, beat, { runId, step: 'work' }));
    value(await stepOn(scene, beat, { runId, step: 'work' }));
    const another = await itemInScope(scene, 'Start once the workflow budget is spent');
    assert.equal(reasonOf(await startOn(scene, { itemId: another })), 'workflow_budget_spent');
    const refusals = (await itemEvents(scene, another))
      .filter((event) => event.name === 'budget_refused')
      .map((event) => event.evidence);
    assert.deepEqual(refusals, [
      {
        why: 'workflow_budget_spent',
        persona: 'agent:builder',
        spentMinor: HOSTED_RUN_CEILING_MINOR,
        budgetMinor: HOSTED_RUN_CEILING_MINOR,
        currency: 'USD',
      },
    ]);
    const cleared = value(await setBudget(scene, scene.admin, null));
    assert.equal(cleared.harness.budgetMonthlyMinor, null);
    const started = value(await startOn(scene, { itemId: another }));
    const names = (await harnessNames(scene)).filter((name) => name === 'workflow_budget_set');
    assert.deepEqual(names, ['workflow_budget_set', 'workflow_budget_set']);
    return { state: { refusals, started: started.itemId === another, set: names.length } };
  },
});
