import type { CapabilityWord, ItemState } from '@uw/contracts';
import { refused, type Refused } from '../outcome.ts';

export const SCOUT_STAGE = 'scope';
export const PLAN_STAGE = 'plan';
export const TASK_STAGE = 'task';

export type StageWork = 'scout' | 'plan' | 'task' | 'work' | 'review' | 'fix';

export function stageStepOf(capability: CapabilityWord, stageKey: string): StageWork {
  if (capability === 'review') return 'review';
  if (capability === 'fix') return 'fix';
  if (stageKey === TASK_STAGE) return 'task';
  if (capability !== 'build') return 'work';
  if (stageKey === SCOUT_STAGE) return 'scout';
  if (stageKey === PLAN_STAGE) return 'plan';
  return 'work';
}

const stepStages: ReadonlyMap<string, { readonly stage: string; readonly why: string }> = new Map([
  ['scout', { stage: SCOUT_STAGE, why: 'scout_outside_scope' }],
  ['plan', { stage: PLAN_STAGE, why: 'plan_outside_plan' }],
]);

export function stepStageRefusal(step: string, item: Pick<ItemState, 'stageKey'>): Refused | null {
  const owned = stepStages.get(step);
  if (owned === undefined || item.stageKey === owned.stage) return null;
  return refused('not_permitted', { why: owned.why });
}
