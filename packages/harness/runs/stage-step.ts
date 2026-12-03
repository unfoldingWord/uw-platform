import type { CapabilityWord, ItemState } from '@uw/contracts';
import { refused, type Refused } from '../outcome.ts';

export const SCOUT_STAGE = 'scope';
const PLAN_STAGE = 'plan';

export type StageWork = 'scout' | 'plan' | 'work' | 'review' | 'fix';

export function stageStepOf(capability: CapabilityWord, stageKey: string): StageWork {
  if (capability === 'review') return 'review';
  if (capability === 'fix') return 'fix';
  if (capability !== 'build') return 'work';
  if (stageKey === SCOUT_STAGE) return 'scout';
  if (stageKey === PLAN_STAGE) return 'plan';
  return 'work';
}

export function scoutRefusal(step: string, item: Pick<ItemState, 'stageKey'>): Refused | null {
  if (step !== 'scout' || item.stageKey === SCOUT_STAGE) return null;
  return refused('not_permitted', { why: 'scout_outside_scope' });
}
