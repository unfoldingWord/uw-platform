import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { systemPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import type { Caller } from '@uw/harness';
import { allEvents } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import { done, itemRow, runNames, runRow, runningAs } from '../testing/run-core-rig.ts';

const host: Caller = { actor: systemPrincipal(), traceId: randomUUID(), requestId: null };
const running = runningAs(host);

const report = (premise: string, reason: string) => ({ input: { premise, reason } });

async function toolVerdictHolds(db: Database): Promise<void> {
  const r = await running(db, { stage: 'scope' }, done, [report('holds', 'the plan still stands')]);
  expect(await r.run()).toBe('submitted');
  expect(r.calls.scout).toBe(1);
  expect(r.calls.scouts[0]?.step?.tool.name).toBe('report_premise');
}

async function toolVerdictHeld(db: Database): Promise<void> {
  const r = await running(db, { stage: 'scope' }, done, [
    report('held', 'the issue was closed upstream'),
  ]);
  expect(await r.run()).toBe('premise_held');
  expect(r.calls).toMatchObject({ scout: 1, work: 0 });
  const held = (await allEvents(db, r.rig.harnessId)).find((e) => e.name === 'premise_held');
  expect(held?.evidence).toMatchObject({ reason: 'the issue was closed upstream' });
}

async function retriedOnce(db: Database): Promise<void> {
  const r = await running(db, { stage: 'scope' }, done, [
    'I think it holds.',
    report('holds', 'still needed'),
  ]);
  expect(await r.run()).toBe('submitted');
  expect(r.calls.scout).toBe(2);
  expect(r.calls.scouts[1]?.prompt).toContain('report_premise');
  expect(r.calls.scouts[1]?.turnLimit).toBe(2);
  const scoutSteps = (await runRow(r.rig, r.runId))?.steps.filter((s) => s.step === 'scout');
  expect(scoutSteps).toHaveLength(1);
  expect(scoutSteps?.[0]).toMatchObject({ tokensIn: 240, tokensOut: 60 });
}

async function unreadableTwice(db: Database): Promise<void> {
  const r = await running(db, { stage: 'scope' }, done, ['no verdict', report('maybe', 'unsure')]);
  expect(await r.run()).toBe('failed');
  expect(r.calls).toMatchObject({ scout: 2, work: 0 });
  expect(await runRow(r.rig, r.runId)).toMatchObject({
    outcome: 'failed',
    failure: 'scout_unreadable',
  });
  const names = await runNames(r.rig);
  expect(names).not.toContain('premise_held');
  expect(names.slice(-2)).toEqual(['run_failed', 'item_released']);
  const failed = (await allEvents(db, r.rig.harnessId)).find((e) => e.name === 'run_failed');
  expect(failed?.evidence).toMatchObject({ step: 'scout', why: 'scout_unreadable' });
  expect((await itemRow(r.rig))?.holder).toBeNull();
}

describe.skipIf(!testServer)('PE-5 the scout reports its verdict through a tool', () => {
  it('PE-5 a verdict reported through the tool that holds lets the work go on', () =>
    withAppDatabase(toolVerdictHolds));

  it('PE-5 a verdict reported through the tool that is held records premise_held', () =>
    withAppDatabase(toolVerdictHeld));

  it('PE-5 an unreadable scout answer is asked once more and a readable second answer is used', () =>
    withAppDatabase(retriedOnce));

  it('PE-5 a scout answer still unreadable fails the run scout_unreadable, not premise_held', () =>
    withAppDatabase(unreadableTwice));
});
