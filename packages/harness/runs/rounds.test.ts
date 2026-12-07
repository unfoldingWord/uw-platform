import { eventSchema, type HarnessEvent, type ReviewRecord } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { redRoundsAfter, roundsAfter, type RoundCycle } from './rounds.ts';

const at = '2026-12-06T09:00:00.000Z';
const looping: RoundCycle = { stageKey: 'check', loopTo: 'build' };
const fixed: RoundCycle = { stageKey: 'check', loopTo: null };
let position = 0;

function event(name: string, evidence: Record<string, unknown>): HarnessEvent {
  position += 1;
  return eventSchema.parse({
    eventId: `00000000-0000-4000-8000-${String(position).padStart(12, '0')}`,
    harnessId: '00000000-0000-4000-8000-0000000004a1',
    itemId: '00000000-0000-4000-8000-0000000004b1',
    name,
    position,
    at,
    actor: 'agent:reviewer',
    evidence,
    traceId: '00000000-0000-4000-8000-0000000004c1',
    requestId: null,
  });
}

function review(reviewId: number): ReviewRecord {
  return {
    reviewer: 'uw-reviewer',
    provider: 'deepinfra',
    model: 'z-ai/glm-5.3',
    verdict: 'request_changes',
    findings: [{ text: 'The empty state is gone.', weight: 'real' }],
    reviewId,
  };
}

function posted(reviewId: number): HarnessEvent {
  return event('run_completed', {
    runId: '00000000-0000-4000-8000-0000000004d1',
    result: 'review_posted',
    gates: [],
    review: review(reviewId),
  });
}

const intoBuild = event('stage_advanced', { from: 'plan', to: 'build' });
const intoCheck = event('stage_advanced', { from: 'build', to: 'check' });

function back(reason: 'checks_not_green' | 'changes_requested'): HarnessEvent {
  return event('loop_edge_taken', { from: 'check', to: 'build', reason });
}

describe('PE-10 rounds carry across a failed Check that sends the item back', () => {
  it('counts review rounds across loops back to Commits to PR', () => {
    const events = [intoBuild, intoCheck, posted(1), back('changes_requested'), intoCheck];
    expect(roundsAfter(events, looping, review(2))).toEqual({ rounds: 2, exhausted: false });
    const twice = [...events, posted(2), back('changes_requested'), intoCheck];
    expect(roundsAfter(twice, looping, review(3))).toEqual({ rounds: 3, exhausted: true });
  });

  it('counts red CI loops as rounds, for a review and for red CI', () => {
    const events = [intoBuild, intoCheck, back('checks_not_green'), intoCheck];
    expect(redRoundsAfter(events, looping)).toEqual({ rounds: 2, exhausted: false });
    const twice = [...events, posted(1), back('changes_requested'), intoCheck];
    expect(redRoundsAfter(twice, looping)).toEqual({ rounds: 3, exhausted: true });
    expect(
      roundsAfter([...events, back('checks_not_green'), intoCheck], looping, review(1)),
    ).toEqual({ rounds: 3, exhausted: true });
  });

  it('starts again when the item comes into Commits to PR another way', () => {
    const events = [intoBuild, intoCheck, posted(1), back('changes_requested'), intoCheck];
    const again = [...events, posted(2), intoBuild, intoCheck];
    expect(roundsAfter(again, looping, review(3))).toEqual({ rounds: 1, exhausted: false });
  });

  it('does not count, or send the item back again for, a review it already counted', () => {
    const events = [
      intoBuild,
      intoCheck,
      posted(1),
      back('changes_requested'),
      intoCheck,
      posted(2),
    ];
    expect(roundsAfter(events, looping, review(2))).toBeNull();
  });

  it('counts only since the item entered the stage when the stage sends nothing back', () => {
    const events = [intoCheck, posted(1), posted(2), intoCheck];
    expect(roundsAfter(events, fixed, review(3))).toEqual({ rounds: 1, exhausted: false });
    expect(roundsAfter([intoCheck, posted(1), posted(2)], fixed, review(3))).toEqual({
      rounds: 3,
      exhausted: true,
    });
  });
});
