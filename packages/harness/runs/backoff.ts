import type { HarnessEvent, Identity } from '@uw/contracts';

const FIRST_BACKOFF_MS = 15 * 60 * 1000;
const BACKOFF_CAP_MS = 24 * 60 * 60 * 1000;
const fruitless: ReadonlySet<unknown> = new Set(['premise_held', 'review_refused']);

type Streak = {
  readonly count: number;
  readonly last: string | null;
  readonly runs: ReadonlySet<unknown>;
  readonly held: boolean;
};

const none: Streak = { count: 0, last: null, runs: new Set(), held: false };

export function setsHead(event: HarnessEvent): boolean {
  if (event.name === 'branch_adopted') return true;
  return event.name === 'submitted_to_gate' && event.evidence['expectedHead'] != null;
}

function counted(streak: Streak, event: HarnessEvent): Streak {
  return { ...streak, count: streak.count + 1, last: event.at, held: false };
}

function ended(streak: Streak, event: HarnessEvent): Streak {
  const fruitlessEnd = fruitless.has(event.evidence['result']) || streak.held;
  return fruitlessEnd ? counted(streak, event) : { ...none, runs: streak.runs };
}

function leaseLost(streak: Streak, event: HarnessEvent): boolean {
  return (
    event.name === 'run_stopped' &&
    event.evidence['why'] === 'lease_expired' &&
    streak.runs.has(event.evidence['runId'])
  );
}

function started(streak: Streak, event: HarnessEvent, persona: Identity): Streak {
  if (event.name !== 'run_started' || event.evidence['persona'] !== persona) return streak;
  return { ...streak, runs: new Set([...streak.runs, event.evidence['runId']]) };
}

function next(streak: Streak, event: HarnessEvent, persona: Identity): Streak {
  if (setsHead(event)) return { ...none, runs: streak.runs };
  if (leaseLost(streak, event)) return counted(streak, event);
  if (event.actor !== persona) return streak;
  if (event.name === 'run_started') return started(streak, event, persona);
  if (event.name === 'run_failed') return counted(streak, event);
  if (event.name === 'checks_failed') return { ...streak, held: true };
  if (event.name !== 'run_completed') return streak;
  return ended(streak, event);
}

export function backingOff(events: readonly HarnessEvent[], persona: Identity, at: Date): boolean {
  const streak = events.reduce<Streak>((current, event) => next(current, event, persona), none);
  if (streak.last === null) return false;
  const window = Math.min(FIRST_BACKOFF_MS * 2 ** (streak.count - 1), BACKOFF_CAP_MS);
  return at.getTime() - new Date(streak.last).getTime() < window;
}

const reviewed: ReadonlySet<unknown> = new Set(['review_posted', 'review_withheld']);

const APPROVAL_GONE = 'reviewer_approved_head: no_reviewer_approval';

function approvalGone(event: HarnessEvent, persona: Identity): boolean {
  const failures = event.evidence['failures'];
  return (
    event.name === 'checks_failed' &&
    event.actor === persona &&
    Array.isArray(failures) &&
    failures.includes(APPROVAL_GONE)
  );
}

function reviewedNext(done: boolean, event: HarnessEvent, persona: Identity): boolean {
  if (setsHead(event) || approvalGone(event, persona)) return false;
  if (event.actor !== persona || event.name !== 'run_completed') return done;
  return done || reviewed.has(event.evidence['result']);
}

export function reviewedAtHead(events: readonly HarnessEvent[], persona: Identity): boolean {
  return events.reduce<boolean>((done, event) => reviewedNext(done, event, persona), false);
}

function verdictOf(event: HarnessEvent): unknown {
  const review = event.evidence['review'];
  return typeof review === 'object' && review !== null && 'verdict' in review
    ? review.verdict
    : null;
}

function approvedNext(approved: boolean, event: HarnessEvent, persona: Identity): boolean {
  if (setsHead(event) || approvalGone(event, persona)) return false;
  if (event.name === 'loop_edge_taken') return false;
  if (event.actor !== persona || event.name !== 'run_completed') return approved;
  if (event.evidence['result'] !== 'review_posted') return approved;
  return verdictOf(event) === 'approve';
}

export function approvedAtHead(events: readonly HarnessEvent[], persona: Identity): boolean {
  return events.reduce<boolean>((approved, event) => approvedNext(approved, event, persona), false);
}

const handedToPerson: ReadonlySet<unknown> = new Set(['engine_refused', 'review_unreadable']);

export function waitingOnPerson(events: readonly HarnessEvent[]): boolean {
  const refusal = events.findLastIndex(
    (event) => event.name === 'run_failed' && handedToPerson.has(event.evidence['why']),
  );
  return (
    refusal !== -1 && !events.slice(refusal + 1).some((event) => event.actor.startsWith('human:'))
  );
}
