import type { ErrorReason } from '@uw/contracts';
import { rigPlan } from './stage-results.ts';

type Call = { readonly verb: string; readonly args: Readonly<Record<string, unknown>> };

export function stageResultCalls(): Call[] {
  const ids = { itemId: crypto.randomUUID(), runId: crypto.randomUUID() };
  return [
    { verb: 'record_premise', args: { ...ids, reason: 'it still holds' } },
    { verb: 'attach_plan', args: { ...ids, plan: rigPlan } },
  ];
}

export const stageResultOutcomes = new Map<string, 'accepted' | ErrorReason>([
  ['record_premise', 'item_not_found'],
  ['attach_plan', 'item_not_found'],
]);
