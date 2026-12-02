import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Engine } from '@uw/contracts';
import { systemPrincipal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import type { Caller, RunStart } from '@uw/harness';
import { allEvents } from '../testing/commands.ts';
import { testServer, withAppDatabase } from '../testing/postgres.ts';
import {
  ended,
  fakeSteps,
  hostRig,
  personaPrincipal,
  runDepsFor,
  scriptedEngines,
  startedRun,
} from '../testing/run-host.ts';
import {
  itemRow,
  onPullRequest,
  runNames,
  runRow,
  scout,
  worker,
  type Calls,
} from '../testing/run-core-rig.ts';
import { runWorkflow } from './run-core.ts';

const host: Caller = { actor: systemPrincipal(), traceId: randomUUID(), requestId: null };

type Answer = string | { readonly input: unknown };

const report = {
  verdict: 'request_changes',
  findings: [{ weight: 'real', text: 'The retry drops the first try.' }],
};
const block = '```harness-verdict\nverdict: approve\n```\n- theoretical: The change is small.';

const engines: Record<'messages' | 'codex', { engine: Engine; provider: string }> = {
  messages: { engine: 'claude-messages', provider: 'anthropic' },
  codex: { engine: 'codex-sandbox', provider: 'openai' },
};

async function reviewing(db: Database, on: keyof typeof engines, answers: readonly Answer[]) {
  const { engine, provider } = engines[on];
  const rig = await hostRig(db, host, { engine, provider, capability: 'review' });
  await onPullRequest(rig);
  const runId = await startedRun(rig);
  const calls: Calls = { scout: 0, work: 0, works: [], scouts: [] };
  const served =
    on === 'codex' ? { resolvedProvider: provider } : { resolvedProvider: provider, history: [] };
  const answer = (n: number) => {
    const found = answers[Math.min(n, answers.length) - 1] ?? 'no verdict';
    if (typeof found === 'string') return ended(found, served);
    return ended(null, { ...served, reported: found });
  };
  const scripted = scriptedEngines({
    'openrouter-messages': scout(calls),
    [engine]: worker(calls, async (_work, n) => answer(n)),
  });
  const start: RunStart = {
    runId,
    harnessId: rig.harnessId,
    itemId: rig.itemId,
    persona: personaPrincipal(rig).identity,
    runShape: 'workflow-run',
    engine,
    traceId: randomUUID(),
  };
  const run = () => runWorkflow(start, fakeSteps(), runDepsFor(rig, host, scripted));
  return { rig, runId, calls, run };
}

async function byTool(db: Database): Promise<void> {
  const r = await reviewing(db, 'messages', [{ input: report }]);
  expect(await r.run()).toBe('reviewed');
  expect(r.calls.work).toBe(1);
  expect(r.calls.works[0]?.step?.tool.name).toBe('report_review');
  expect(r.calls.works[0]?.prompt).toContain('calling the `report_review` tool');
  expect(r.rig.reviews).toHaveLength(1);
  expect(r.rig.reviews[0]).toMatchObject({ verdict: 'request_changes' });
  expect(r.rig.reviews[0]?.body).toContain('The retry drops the first try.');
}

async function bySchema(db: Database): Promise<void> {
  const r = await reviewing(db, 'codex', [{ input: report }]);
  expect(await r.run()).toBe('reviewed');
  expect(r.calls.works[0]?.step?.tool.name).toBe('report_review');
  expect(r.calls.works[0]?.prompt).not.toContain('report_review');
  expect(r.rig.reviews[0]).toMatchObject({ reviewer: 'uw-reviewer-codex' });
}

async function byBlock(db: Database): Promise<void> {
  const r = await reviewing(db, 'messages', [block]);
  expect(await r.run()).toBe('reviewed');
  expect(r.calls.work).toBe(1);
  expect(r.rig.reviews[0]).toMatchObject({ verdict: 'approve' });
}

async function retriedInConversation(db: Database): Promise<void> {
  const r = await reviewing(db, 'messages', ['Looks fine to me.', { input: report }]);
  expect(await r.run()).toBe('reviewed');
  expect(r.calls.work).toBe(2);
  expect(r.calls.works[1]?.prompt).toBe(
    'You did not report your verdict. Call the `report_review` tool now.',
  );
  expect(r.calls.works[1]?.history).toEqual([]);
  expect(r.calls.works[1]?.turnLimit).toBe(2);
  const work = (await runRow(r.rig, r.runId))?.steps.filter((step) => step.step === 'work');
  expect(work).toHaveLength(1);
  expect(work?.[0]).toMatchObject({ tokensIn: 240, tokensOut: 60 });
  expect(r.rig.reviews).toHaveLength(1);
}

async function retriedFromTheTop(db: Database): Promise<void> {
  const r = await reviewing(db, 'codex', ['Looks fine to me.', { input: report }]);
  expect(await r.run()).toBe('reviewed');
  expect(r.calls.work).toBe(2);
  const [first, second] = r.calls.works;
  expect(first?.prompt).toContain('final message: one JSON object');
  expect(first?.prompt).not.toContain('report_review');
  expect(second?.prompt.startsWith(first?.prompt ?? '-')).toBe(true);
  expect(second?.prompt).toContain('Send it now as your final message');
  expect(second?.prompt).not.toContain('report_review');
  expect(second?.history).toBeUndefined();
}

async function unreadableTwice(db: Database): Promise<void> {
  const r = await reviewing(db, 'messages', ['no verdict', { input: { verdict: 'maybe' } }]);
  expect(await r.run()).toBe('failed');
  expect(r.calls.work).toBe(2);
  expect(r.rig.reviews).toEqual([]);
  expect(await runRow(r.rig, r.runId)).toMatchObject({
    outcome: 'failed',
    failure: 'review_unreadable',
  });
  const names = await runNames(r.rig);
  expect(names.slice(-3)).toEqual(['run_failed', 'item_released', 'handed_to_person']);
  expect(names).not.toContain('run_completed');
  const events = await allEvents(db, r.rig.harnessId);
  const failed = events.find((event) => event.name === 'run_failed');
  expect(failed?.evidence).toMatchObject({ step: 'work', why: 'review_unreadable' });
  const handed = events.find((event) => event.name === 'handed_to_person');
  expect(handed?.evidence).toMatchObject({ why: 'review_unreadable', rounds: null });
  expect((await itemRow(r.rig))?.holder).not.toBe(personaPrincipal(r.rig).identity);
}

describe.skipIf(!testServer)('the Reviewer reports its verdict through a tool', () => {
  it('a verdict reported through the tool is posted', () => withAppDatabase(byTool));

  it('a Codex verdict in the report schema is posted', () => withAppDatabase(bySchema));

  it('the old verdict block is still read until stored pages are corrected', () =>
    withAppDatabase(byBlock));

  it('an unreadable review is asked once more in the same conversation', () =>
    withAppDatabase(retriedInConversation));

  it('a Codex review is asked once more from the top, with the reminder after the prompt', () =>
    withAppDatabase(retriedFromTheTop));

  it('a review still unreadable fails review_unreadable and is handed to a person', () =>
    withAppDatabase(unreadableTwice));
});
