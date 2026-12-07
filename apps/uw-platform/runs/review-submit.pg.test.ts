import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ciJobSchema } from '@uw/contracts';
import { systemPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import type { Caller, CheckFact, RunStart } from '@uw/harness';
import { accepted, allEvents, callerOf } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  ended,
  fakeSteps,
  hostRig,
  personaPrincipal,
  runDepsFor,
  scriptedEngines,
  startedRun,
  type HostRig,
} from '../testing/run-host.ts';
import {
  head,
  itemRow,
  onPullRequest,
  scout,
  worker,
  type Calls,
} from '../testing/run-core-rig.ts';
import { runWorkflow } from './run-core.ts';

const host: Caller = { actor: systemPrincipal(), traceId: randomUUID(), requestId: null };
const approve = '```harness-verdict\nverdict: approve\n```\n- theoretical: The change is small.';

function check(name: string, conclusion: CheckFact['conclusion']): CheckFact {
  const checkId = 9500000001 + ciJobSchema.options.findIndex((job) => job === name);
  return { checkId, name, headSha: head, app: 'github-actions', conclusion };
}

function ciOnHead(running: boolean): CheckFact[] {
  return ciJobSchema.options.map((name, index) =>
    check(name, running && index === 0 ? null : 'success'),
  );
}

const approval = {
  reviewId: 9500000101,
  reviewer: 'uw-reviewer[bot]',
  commit: head,
  state: 'approved' as const,
  provider: 'anthropic',
  findings: [],
  submittedAt: new Date(),
};

async function runOnce(rig: HostRig, calls: Calls): Promise<string> {
  const scripted = scriptedEngines({
    'openrouter-messages': scout(calls),
    'claude-messages': worker(calls, async () =>
      ended(approve, { resolvedProvider: 'anthropic', history: [] }),
    ),
  });
  const runId = await startedRun(rig);
  const start: RunStart = {
    runId,
    harnessId: rig.harnessId,
    itemId: rig.itemId,
    persona: personaPrincipal(rig).identity,
    runShape: 'workflow-run',
    engine: 'claude-messages',
    traceId: randomUUID(),
  };
  return runWorkflow(start, fakeSteps(), runDepsFor(rig, host, scripted));
}

async function checkedStage(rig: HostRig): Promise<void> {
  accepted(
    await rig.kernel.stages.updateStage(callerOf(rig.admin), {
      harnessId: rig.harnessId,
      stageKey: 'check',
      change: { validators: ['checks_green', 'reviewer_approved_head'] },
    }),
  );
}

async function approvedAtCheck(db: Database): Promise<{ rig: HostRig; calls: Calls }> {
  const options = { engine: 'claude-messages', capability: 'review', stage: 'build' } as const;
  const rig = await hostRig(db, host, options);
  await onPullRequest(rig);
  expect(await itemRow(rig)).toMatchObject({ stageKey: 'check' });
  await checkedStage(rig);
  const calls: Calls = { scout: 0, work: 0, works: [], scouts: [] };
  expect(await runOnce(rig, calls)).toBe('reviewed');
  expect(rig.reviews[0]).toMatchObject({ verdict: 'approve' });
  expect(calls.work).toBe(1);
  return { rig, calls };
}

async function lastHeld(db: Database, rig: HostRig): Promise<unknown> {
  const held = (await allEvents(db, rig.harnessId)).filter((e) => e.name === 'checks_failed');
  return held.at(-1)?.evidence['failures'];
}

async function submitsAfterApproval(db: Database): Promise<void> {
  const { rig, calls } = await approvedAtCheck(db);

  rig.facts =
    rig.facts === null ? null : { ...rig.facts, checks: ciOnHead(true), reviews: [approval] };
  expect(await runOnce(rig, calls)).toBe('submitted');
  expect(calls.work).toBe(1);
  expect(await itemRow(rig)).toMatchObject({ stageKey: 'check', gateStatus: 'checks_failed' });
  expect(await lastHeld(db, rig)).toEqual(['checks_green: checks_pending']);

  rig.facts = rig.facts === null ? null : { ...rig.facts, checks: ciOnHead(false) };
  expect(await runOnce(rig, calls)).toBe('submitted');
  expect(calls.work).toBe(1);
  expect(rig.reviews).toHaveLength(1);
  expect(await itemRow(rig)).toMatchObject({ stageKey: 'ship' });
}

async function reviewsAgainAfterDismissal(db: Database): Promise<void> {
  const { rig, calls } = await approvedAtCheck(db);
  rig.facts = rig.facts === null ? null : { ...rig.facts, checks: ciOnHead(false), reviews: [] };
  expect(await runOnce(rig, calls)).toBe('submitted');
  expect(calls.work).toBe(1);
  expect(await lastHeld(db, rig)).toEqual(['reviewer_approved_head: no_reviewer_approval']);

  expect(await runOnce(rig, calls)).toBe('reviewed');
  expect(calls.work).toBe(2);
  expect(rig.reviews).toHaveLength(2);

  rig.facts = rig.facts === null ? null : { ...rig.facts, reviews: [approval] };
  expect(await runOnce(rig, calls)).toBe('submitted');
  expect(calls.work).toBe(2);
  expect(await itemRow(rig)).toMatchObject({ stageKey: 'ship' });
}

describe('PE-10 the hosted Reviewer submits CI and review verdict once it has approved the head', () => {
  it.skipIf(!testServer)(
    'submits without reviewing again, is held while CI runs, and reaches Ship once CI is green',
    () => withAppDatabase(submitsAfterApproval),
  );

  it.skipIf(!testServer)(
    'reviews again when its approval was dismissed on GitHub, then submits the new approval',
    () => withAppDatabase(reviewsAgainAfterDismissal),
  );
});
