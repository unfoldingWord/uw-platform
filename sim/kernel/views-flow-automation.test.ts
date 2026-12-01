import { closeEmbeddedTemplate } from '@uw/db/embedded';
import { afterAll, describe, expect, it } from 'vitest';
import { simCaller } from '../fixtures.ts';
import { value } from '../runs.ts';
import { flowWorld, type FlowWorld } from '../views.ts';
import { createWorld } from '../world.ts';

afterAll(closeEmbeddedTemplate);

async function inFlow(work: (scene: FlowWorld) => Promise<void>): Promise<void> {
  const world = await createWorld();
  try {
    await work(await flowWorld(world));
  } finally {
    await world.close();
  }
}

function automationOf(scene: FlowWorld) {
  const caller = simCaller(scene.world, scene.admin);
  return scene.world.kernel.views
    .flow(caller, { harnessId: scene.harnessId })
    .then((outcome) => value(outcome).automation);
}

const october = {
  meteredMinor: 3,
  computeMinor: 0,
  subscriptionTokens: 1200,
};
const none = { meteredMinor: 0, computeMinor: 0, subscriptionTokens: 0 };

describe('HE-13 the Flow view shows what the workflow automation costs', () => {
  it('HE-13 every run of the workflow this month counts, metered and subscription apart, against no budget', () =>
    inFlow(async (scene) => {
      expect(await automationOf(scene)).toEqual({
        month: october,
        previous: none,
        monthStart: new Date('2026-10-01T00:00:00.000Z'),
        previousStart: new Date('2026-09-01T00:00:00.000Z'),
        budgetMinor: null,
        currency: 'USD',
      });
    }));

  it('HE-13 HE-12 next month the same runs are last month, and the month shows the workflow budget', () =>
    inFlow(async (scene) => {
      const caller = simCaller(scene.world, scene.admin);
      value(
        await scene.world.kernel.stages.setWorkflowBudget(caller, {
          harnessId: scene.harnessId,
          monthlyMinor: 5000,
        }),
      );
      scene.world.adapters.clock.set(new Date('2026-11-03T12:00:00.000Z'));
      expect(await automationOf(scene)).toEqual({
        month: none,
        previous: october,
        monthStart: new Date('2026-11-01T00:00:00.000Z'),
        previousStart: new Date('2026-10-01T00:00:00.000Z'),
        budgetMinor: 5000,
        currency: 'USD',
      });
    }));
});
