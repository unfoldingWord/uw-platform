import { eventSchema, identitySchema, type HarnessEvent } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { approvedAtHead, backingOff, reviewedAtHead } from './backoff.ts';

const reviewer = identitySchema.parse('agent:reviewer');
const runId = '00000000-0000-4000-8000-0000000003d1';
const at = '2026-12-03T09:00:00.000Z';
let position = 0;

function event(name: string, actor: string, evidence: Record<string, unknown>): HarnessEvent {
  position += 1;
  return eventSchema.parse({
    eventId: `00000000-0000-4000-8000-${String(position).padStart(12, '0')}`,
    harnessId: '00000000-0000-4000-8000-0000000003a1',
    itemId: '00000000-0000-4000-8000-0000000003b1',
    name,
    position,
    at,
    actor,
    evidence,
    traceId: '00000000-0000-4000-8000-0000000003c1',
    requestId: null,
  });
}

function posted(verdict: 'approve' | 'request_changes'): HarnessEvent {
  return event('run_completed', reviewer, {
    runId,
    result: 'review_posted',
    gates: [],
    review: {
      reviewer: 'uw-reviewer',
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      verdict,
      findings: [],
      reviewId: 9600000001,
    },
  });
}

const newHead = event('submitted_to_gate', 'agent:builder', {
  stage: 'build',
  result: 'advanced',
  to: null,
  expectedHead: 'b'.repeat(40),
  pullRequest: { repo: 'unfoldingWord/uw-platform', number: 275 },
  evidence: {},
});

const heldAtCheck = [
  event('checks_failed', reviewer, { stage: 'check', failures: ['checks_green: checks_pending'] }),
  event('run_completed', reviewer, { runId, result: 'submitted', gates: [], review: null }),
];

describe('PE-10 the Reviewer comes back to submit a head it approved', () => {
  it('knows a head it approved, and not one it asked to change', () => {
    expect(approvedAtHead([posted('approve')], reviewer)).toBe(true);
    expect(approvedAtHead([posted('request_changes')], reviewer)).toBe(false);
    expect(approvedAtHead([posted('approve'), posted('request_changes')], reviewer)).toBe(false);
    expect(reviewedAtHead([posted('approve')], reviewer)).toBe(true);
  });

  it('reviews again once its own submit finds the approval gone, as after a dismissal on GitHub', () => {
    const dismissed = event('checks_failed', reviewer, {
      stage: 'check',
      failures: ['reviewer_approved_head: no_reviewer_approval'],
    });
    expect(approvedAtHead([posted('approve'), dismissed], reviewer)).toBe(false);
    expect(reviewedAtHead([posted('approve'), dismissed], reviewer)).toBe(false);
    const pending = heldAtCheck[0];
    if (pending === undefined) throw new Error('no held event');
    expect(approvedAtHead([posted('approve'), pending], reviewer)).toBe(true);
  });

  it('forgets the approval once a new head is pushed', () => {
    expect(approvedAtHead([posted('approve'), newHead], reviewer)).toBe(false);
  });

  it('forgets the approval once a failed Check sends the item back, and does not review that head again', () => {
    const looped = event('loop_edge_taken', reviewer, {
      from: 'check',
      to: 'build',
      reason: 'checks_not_green',
    });
    expect(approvedAtHead([posted('approve'), looped], reviewer)).toBe(false);
    expect(reviewedAtHead([posted('approve'), looped], reviewer)).toBe(true);
  });

  it('backs off after a submit its checks held, and not after one that went through', () => {
    const now = new Date(at);
    expect(backingOff([posted('approve'), ...heldAtCheck], reviewer, now)).toBe(true);
    const through = event('run_completed', reviewer, {
      runId,
      result: 'submitted',
      gates: [],
      review: null,
    });
    expect(backingOff([posted('approve'), through], reviewer, now)).toBe(false);
    const later = new Date(Date.parse(at) + 16 * 60 * 1000);
    expect(backingOff([posted('approve'), ...heldAtCheck], reviewer, later)).toBe(false);
  });
});
