import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { identitySchema, type PlanReport } from '@uw/contracts';
import { planBodyMd, type Caller, type RunStart } from '@uw/harness';
import { systemPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { platformStore } from '../ports/store.ts';
import { allEvents } from '../testing/commands.ts';
import { withAppDatabase } from '../testing/postgres.ts';
import {
  fakeSteps,
  runDepsFor,
  scriptedEngines,
  startedRun,
  type HostRig,
} from '../testing/run-host.ts';
import {
  done,
  itemRow,
  runNames,
  runRow,
  runningAs,
  worker,
  type Calls,
} from '../testing/run-core-rig.ts';
import { runWorkflow } from './run-core.ts';

const host: Caller = { actor: systemPrincipal(), traceId: randomUUID(), requestId: null };
const running = runningAs(host);

const report: PlanReport = {
  changes: 'Add a retry to the sync job when the remote answers 503.',
  files: ['apps/sync/job.ts', 'apps/sync/job.test.ts'],
  proof: 'A test serves two 503 answers and then a 200 and expects one sync.',
  riskTier: 'low',
  riskDomains: [],
};

const planned = { input: report };

function planFor(rig: HostRig) {
  return platformStore(rig.db).transaction((tx) => tx.pages.read.planFor(rig.itemId));
}

async function writesThePlan(db: Database): Promise<void> {
  const r = await running(db, { stage: 'plan' }, done, planned);
  expect(await r.run()).toBe('submitted');
  expect(r.steps.names).toEqual(['read', 'plan', 'attach plan', 'submit', 'close']);
  expect(r.calls).toMatchObject({ scout: 1, work: 0 });
  expect(r.calls.scouts[0]?.checkout).toBeNull();
  expect(r.calls.scouts[0]?.step?.tool.name).toBe('report_plan');
  const run = await runRow(r.rig, r.runId);
  expect(run?.steps.map((step) => step.step)).toEqual(['read', 'plan', 'submit']);
  const plan = await planFor(r.rig);
  expect(plan).toMatchObject({
    type: 'plan',
    status: 'active',
    version: 1,
    bodyMd: planBodyMd(report),
    frontmatter: { item: r.rig.itemId, risk_tier: 'low', risk_domains: [], files: report.files },
  });
  const events = await allEvents(r.rig.db, r.rig.harnessId);
  const attached = events.find((event) => event.name === 'plan_attached');
  expect(attached?.evidence).toEqual({ pageId: plan?.id, runId: r.runId });
  expect((await itemRow(r.rig))?.stageKey).toBe('build');
}

async function asksOnceMoreThenHandsOver(db: Database): Promise<void> {
  const r = await running(db, { stage: 'plan' }, done, [null, null]);
  expect(await r.run()).toBe('failed');
  expect(r.calls.scout).toBe(2);
  expect(await runRow(r.rig, r.runId)).toMatchObject({
    outcome: 'failed',
    failure: 'plan_unreadable',
  });
  expect(await planFor(r.rig)).toBeNull();
  const names = await runNames(r.rig);
  expect(names).toContain('handed_to_person');
  expect(names).not.toContain('plan_attached');
}

async function recordsAHoldingPremise(db: Database): Promise<void> {
  const r = await running(db, { stage: 'scope' });
  expect(await r.run()).toBe('submitted');
  expect(r.steps.names).toEqual(['read', 'scout', 'verify premise', 'submit', 'close']);
  const events = await allEvents(r.rig.db, r.rig.harnessId);
  const verified = events.find((event) => event.name === 'premise_verified');
  expect(verified?.evidence).toEqual({ runId: r.runId, reason: 'the plan still stands' });
}

async function buildRunReadsThePlan(db: Database): Promise<void> {
  const r = await running(db, { stage: 'plan' }, done, planned);
  expect(await r.run()).toBe('submitted');
  const calls: Calls = { scout: 0, work: 0, works: [], scouts: [] };
  const engines = scriptedEngines({ 'claude-messages': worker(calls, done) });
  const runId = await startedRun(r.rig);
  const start: RunStart = {
    runId,
    harnessId: r.rig.harnessId,
    itemId: r.rig.itemId,
    persona: 'agent:builder',
    runShape: 'workflow-run',
    engine: 'claude-messages',
    traceId: randomUUID(),
  };
  const deps = runDepsFor(r.rig, host, engines);
  expect(await runWorkflow(start, fakeSteps(), deps)).toBe('submitted');
  expect(calls.work).toBe(1);
  const prompt = calls.works[0]?.prompt ?? '';
  expect(prompt).toContain(report.changes);
  expect(prompt).toContain('apps/sync/job.test.ts');
  expect(prompt).toContain("following the item's plan");
}

async function secondPlanIsANewVersion(db: Database): Promise<void> {
  const r = await running(db, { stage: 'plan' }, done, planned);
  expect(await r.run()).toBe('submitted');
  const first = await planFor(r.rig);
  const second = { ...report, changes: 'Retry twice, then stop and report.' };
  await platformStore(r.rig.db).transaction((tx) =>
    tx.pages.write.writePlan({
      pageId: randomUUID(),
      itemId: r.rig.itemId,
      jdArea: first?.jdArea ?? '',
      slug: `plan-${r.rig.itemId}`,
      title: first?.title ?? 'Plan',
      frontmatter: first?.frontmatter ?? {},
      bodyMd: planBodyMd(second),
      editSource: identitySchema.parse('agent:builder'),
      traceId: randomUUID(),
    }),
  );
  const again = await planFor(r.rig);
  expect(again?.id).toBe(first?.id);
  expect(again?.version).toBe(2);
  expect(again?.bodyMd).toContain(second.changes);
}

describe('PE-11 the plan step', () => {
  it('a Builder at Plan approved reports a plan, which becomes one plan page linked to the item', () =>
    withAppDatabase(writesThePlan));

  it('an unreadable plan is asked for once more, then the item goes to a person', () =>
    withAppDatabase(asksOnceMoreThenHandsOver));

  it('a scout verdict that holds is recorded with its reason', () =>
    withAppDatabase(recordsAHoldingPremise));

  it('the Commits to PR run reads the plan in its context', () =>
    withAppDatabase(buildRunReadsThePlan));

  it('a second plan for the same item is a new version of the same page', () =>
    withAppDatabase(secondPlanIsANewVersion));
});
