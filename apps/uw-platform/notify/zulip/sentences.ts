import type { WakeReason } from '@uw/contracts';

type PostingReason = 'gate_waiting' | 'delegation_lapsed' | 'run_failed' | 'handed_to_person';

export const reasonSentence = {
  gate_waiting: 'A gate is waiting on a person',
  delegation_lapsed: 'A delegation lapsed',
  run_failed: 'A run failed',
  handed_to_person: 'An item was handed to a person',
} as const satisfies Record<PostingReason, string>;

const sentences: ReadonlyMap<string, string> = new Map(Object.entries(reasonSentence));

export function sentenceFor(reason: WakeReason): string | null {
  return sentences.get(reason) ?? null;
}
