import { randomUUID } from 'node:crypto';
import type { Database } from '@uw/db/client';
import type { Caller, PullRequestFacts, RunStart } from '@uw/harness';
import type { EngineWork, EngineWorkResult } from '../engines/seam.ts';
import { platformStore } from '../ports/store.ts';
import { runWorkflow } from '../runs/run-core.ts';
import { accepted, allEvents, callerOf } from './commands.ts';
import {
  ended,
  fakeSteps,
  hostRig,
  runDepsFor,
  scriptedEngines,
  startedRun,
  type HostRig,
  type RigOptions,
  type Script,
} from './run-host.ts';

export const head = `c0ffee${'0'.repeat(34)}`;
export const holds = '```harness-scout\npremise: holds\nreason: the plan still stands\n```';
export const held = '```harness-scout\npremise: held\nreason: the issue was closed upstream\n```';

export type Calls = { scout: number; work: number; works: EngineWork[]; scouts: EngineWork[] };

type ScoutAnswer = string | null | { readonly input: unknown };
export type ScoutAnswers = ScoutAnswer | readonly ScoutAnswer[];

export function scout(calls: Calls, answers: ScoutAnswers = holds): Script {
  const list: readonly ScoutAnswer[] = Array.isArray(answers) ? answers : [answers];
  return async (work) => {
    calls.scout += 1;
    calls.scouts.push(work);
    const answer = list[Math.min(calls.scout, list.length) - 1] ?? null;
    const served = { resolvedProvider: 'z-ai', resolvedModel: 'z-ai/glm-5.3-flash' };
    if (answer === null || typeof answer === 'string') return ended(answer, served);
    return ended(null, { ...served, reported: answer, history: [] });
  };
}

export function worker(
  calls: Calls,
  body: (work: EngineWork, n: number) => Promise<EngineWorkResult>,
) {
  return async (work: EngineWork) => {
    calls.work += 1;
    calls.works.push(work);
    return body(work, calls.work);
  };
}

export const done = () => Promise.resolve(ended('done'));

export const runningAs = (host: Caller) =>
  async function running(
    db: Database,
    options: RigOptions,
    work: (work: EngineWork, n: number) => Promise<EngineWorkResult> = done,
    scoutText: ScoutAnswers = holds,
  ) {
    const rig = await hostRig(db, host, options);
    const calls: Calls = { scout: 0, work: 0, works: [], scouts: [] };
    const engines = scriptedEngines({
      'openrouter-messages': scout(calls, scoutText),
      'claude-messages': worker(calls, work),
    });
    const runId = await startedRun(rig);
    const start: RunStart = {
      runId,
      harnessId: rig.harnessId,
      itemId: rig.itemId,
      persona: 'agent:builder',
      runShape: 'workflow-run',
      engine: options.engine ?? 'claude-messages',
      traceId: randomUUID(),
    };
    const steps = fakeSteps();
    const deps = runDepsFor(rig, host, engines);
    return { rig, steps, calls, runId, run: () => runWorkflow(start, steps, deps) };
  };

export function runRow(rig: HostRig, runId: string) {
  return platformStore(rig.db).transaction((tx) => tx.harnessRuns.read.byId(runId));
}

export function itemRow(rig: HostRig) {
  return platformStore(rig.db).transaction((tx) => tx.harnessItems.read.byId(rig.itemId));
}

export async function runNames(rig: HostRig): Promise<string[]> {
  const events = await allEvents(rig.db, rig.harnessId);
  return events.filter((event) => event.itemId === rig.itemId).map((event) => event.name);
}

function factsFor(itemId: string): PullRequestFacts {
  return {
    ref: { repo: 'unfoldingWord/uw-platform', number: 7 },
    state: 'open',
    draft: false,
    head,
    headRef: `harness/${itemId}`,
    headRepo: 'unfoldingWord/uw-platform',
    base: '0'.repeat(40),
    baseRef: 'main',
    defaultBranch: 'main',
    checks: [],
    reviews: [],
    files: null,
    declaration: null,
    closes: [],
    comparison: null,
    freshAt: new Date(),
  };
}

export async function onPullRequest(rig: HostRig): Promise<void> {
  rig.facts = factsFor(rig.itemId);
  const person = callerOf(rig.admin);
  accepted(await rig.kernel.items.claim(person, { itemId: rig.itemId, delegationId: null }));
  const change = { pullRequest: { repo: 'unfoldingWord/uw-platform', number: 7 }, head };
  accepted(
    await rig.kernel.items.submit(person, { itemId: rig.itemId, to: null, evidence: {}, change }),
  );
}
