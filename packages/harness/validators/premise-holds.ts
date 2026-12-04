import type { HarnessEvent } from '@uw/contracts';
import type { ValidationContext } from './context.ts';

const noVerdict = ['premise_holds: no holds verdict since the item entered the stage'];

function entersStage(event: HarnessEvent, stageKey: string): boolean {
  if (event.name === 'item_created') return event.evidence['stage'] === stageKey;
  if (event.name === 'stage_advanced' || event.name === 'loop_edge_taken') {
    return event.evidence['to'] === stageKey;
  }
  return false;
}

export function premiseHolds(context: ValidationContext): readonly string[] {
  if (context.byPerson === true) return [];
  const { events, item } = context;
  const entered = events.findLastIndex((event) => entersStage(event, item.stageKey));
  const verified = events.findLastIndex((event) => event.name === 'premise_verified');
  return verified > entered ? [] : noVerdict;
}
