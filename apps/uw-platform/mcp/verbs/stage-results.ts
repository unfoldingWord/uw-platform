import { callerOf } from '../context.ts';
import { fromKernel, gatedHandler } from '../handler.ts';
import { hiddenItem, itemArea } from './item-scene.ts';

export const recordPremiseVerb = gatedHandler({
  name: 'record_premise',
  hidden: hiddenItem,
  resource: itemArea,
  run: async (context, input) => {
    const recorded = await context.kernel.items.recordPremise(callerOf(context), input);
    return fromKernel(recorded, (result) => ({ itemId: result.itemId }));
  },
});

export const attachPlanVerb = gatedHandler({
  name: 'attach_plan',
  hidden: hiddenItem,
  resource: itemArea,
  run: async (context, input) => {
    const attached = await context.kernel.items.attachPlan(callerOf(context), input);
    return fromKernel(attached, (result) => ({ itemId: result.itemId }));
  },
});
