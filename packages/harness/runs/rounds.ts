import { eventEvidenceSchemas, type HarnessEvent, type ReviewRecord } from '@uw/contracts';
import { countsAsRound } from './weights.ts';

const REVIEW_ROUND_LIMIT = 3;

export type RoundCycle = { readonly stageKey: string; readonly loopTo: string | null };

function entersStage(event: HarnessEvent, stageKey: string): boolean {
  if (event.name === 'item_created') return event.evidence['stage'] === stageKey;
  if (event.name === 'stage_advanced' || event.name === 'loop_edge_taken') {
    return event.evidence['to'] === stageKey;
  }
  return false;
}

function loopsBack(event: HarnessEvent, cycle: RoundCycle): boolean {
  return event.name === 'loop_edge_taken' && event.evidence['from'] === cycle.stageKey;
}

function cycleStart(events: readonly HarnessEvent[], cycle: RoundCycle): number {
  const { loopTo } = cycle;
  if (loopTo === null) return events.findLastIndex((event) => entersStage(event, cycle.stageKey));
  return events.findLastIndex((event) => entersStage(event, loopTo) && !loopsBack(event, cycle));
}

function countedReview(event: HarnessEvent): ReviewRecord | null {
  if (event.name !== 'run_completed') return null;
  const { result, review } = eventEvidenceSchemas.run_completed.parse(event.evidence);
  if (result !== 'review_posted' || review === null || review.reviewId === null) return null;
  return countsAsRound(review) ? review : null;
}

type Rounds = {
  readonly reviews: ReadonlyMap<string, ReadonlySet<number>>;
  readonly red: number;
};

function roundsSinceStart(events: readonly HarnessEvent[], cycle: RoundCycle): Rounds {
  const reviews = new Map<string, Set<number>>();
  let red = 0;
  for (const event of events.slice(cycleStart(events, cycle) + 1)) {
    if (loopsBack(event, cycle) && event.evidence['reason'] === 'checks_not_green') red += 1;
    const review = countedReview(event);
    if (review === null || review.reviewId === null) continue;
    const ids = reviews.get(review.reviewer) ?? new Set<number>();
    ids.add(review.reviewId);
    reviews.set(review.reviewer, ids);
  }
  return { reviews, red };
}

export type Round = { readonly rounds: number; readonly exhausted: boolean };

function roundOf(rounds: number): Round {
  return { rounds, exhausted: rounds >= REVIEW_ROUND_LIMIT };
}

export function roundsAfter(
  events: readonly HarnessEvent[],
  cycle: RoundCycle,
  review: ReviewRecord,
): Round | null {
  if (!countsAsRound(review) || review.reviewId === null) return null;
  const { reviews, red } = roundsSinceStart(events, cycle);
  const earlier = reviews.get(review.reviewer) ?? new Set<number>();
  if (earlier.has(review.reviewId)) return null;
  return roundOf(earlier.size + red + 1);
}

export function redRoundsAfter(events: readonly HarnessEvent[], cycle: RoundCycle): Round {
  const { reviews, red } = roundsSinceStart(events, cycle);
  const reviewed = Math.max(0, ...[...reviews.values()].map((ids) => ids.size));
  return roundOf(reviewed + red + 1);
}
