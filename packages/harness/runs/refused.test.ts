import { eventSchema, identitySchema, type HarnessEvent } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { reviewedAtHead, waitingOnPerson } from './backoff.ts';

const runId = '00000000-0000-4000-8000-0000000000d1';
const person = '00000000-0000-4000-8000-000000000001';
let position = 0;

function event(name: string, actor: string, evidence: Record<string, unknown>): HarnessEvent {
  position += 1;
  return eventSchema.parse({
    eventId: `00000000-0000-4000-8000-${String(position).padStart(12, '0')}`,
    harnessId: '00000000-0000-4000-8000-0000000000a1',
    itemId: '00000000-0000-4000-8000-0000000000b1',
    name,
    position,
    at: '2026-10-15T09:00:00.000Z',
    actor,
    evidence,
    traceId: '00000000-0000-4000-8000-0000000000c1',
    requestId: null,
  });
}

const failed = (why: string) =>
  event('run_failed', 'agent:reviewer', { runId, step: 'work', why, detail: null });
const handed = event('handed_to_person', 'agent:reviewer', {
  personId: person,
  why: 'engine_refused',
  rounds: null,
});
const reviewer = identitySchema.parse('agent:reviewer');
const released = event('item_released', `human:${person}`, { holder: `human:${person}` });

describe('GD-3 an engine refusal holds the item until a person acts', () => {
  it('holds after an engine_refused failure and after the hand-off', () => {
    expect(waitingOnPerson([failed('engine_refused'), handed])).toBe(true);
  });

  it('lets go once a person acts on the item', () => {
    expect(waitingOnPerson([failed('engine_refused'), handed, released])).toBe(false);
  });

  it('does not hold for any other failure', () => {
    expect(waitingOnPerson([failed('retries_exhausted')])).toBe(false);
    expect(waitingOnPerson([])).toBe(false);
  });
});

describe('an unreadable review holds the item for a person, not for the head', () => {
  const handedUnreadable = event('handed_to_person', 'agent:reviewer', {
    personId: person,
    why: 'review_unreadable',
    rounds: null,
  });
  const unreadable = [failed('review_unreadable'), handedUnreadable];

  it('holds after a review_unreadable failure until a person acts', () => {
    expect(waitingOnPerson(unreadable)).toBe(true);
    expect(waitingOnPerson([...unreadable, released])).toBe(false);
  });

  it('does not count as reviewed at the head, so the Reviewer can review it again', () => {
    expect(reviewedAtHead(unreadable, reviewer)).toBe(false);
    expect(reviewedAtHead([...unreadable, released], reviewer)).toBe(false);
  });
});
