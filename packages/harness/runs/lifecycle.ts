import { planReportSchema } from '@uw/contracts';
import type {
  EventEvidence,
  PlanReport,
  ItemState,
  ReviewRecord,
  RunFailure,
  RunOutcome,
  RunResult,
  RunStop,
} from '@uw/contracts';
import type { Caller } from '../caller.ts';
import { lapseDrafts } from '../items/leases.ts';
import {
  draft,
  readAllEvents,
  recordContext,
  recordItemEvents,
  type EventDraft,
  type RecordContext,
} from '../items/record.ts';
import { accepted, refused, type KernelOutcome, type Refused } from '../outcome.ts';
import type { Ports, RunRow, StoreTransaction } from '../ports.ts';
import { isFailureDetail, isPremiseReason } from './evidence-rules.ts';
import { ended, heldByRun } from './rows.ts';
import { writeItemPlan } from './plan-write.ts';
import { stepStageRefusal } from './stage-step.ts';
import { heldItem, lockedRun, sceneWithin, standingOf, type Locked } from './scene.ts';

type HostPorts = Pick<Ports, 'clock' | 'grants' | 'ids' | 'store'>;

type Held = Locked & { readonly context: RecordContext };

type Work = (tx: StoreTransaction, held: Held) => Promise<KernelOutcome<RunRow>>;

export type CompleteInput = { readonly result: RunResult; readonly review: ReviewRecord | null };

export type FailInput = {
  readonly step: EventEvidence['run_failed']['step'];
  readonly why: RunFailure;
  readonly detail: string | null;
};

export type HaltReason = Extract<RunStop, 'gate_wait_expired' | 'lease_expired'>;

const live: readonly RunOutcome[] = ['running', 'hibernated'];
const runningOnly: readonly RunOutcome[] = ['running'];

function runContext(caller: RecordContext, run: RunRow): RecordContext {
  return { ...caller, actor: run.persona, traceId: run.traceId };
}

function onRun(
  ports: HostPorts,
  caller: Caller,
  target: { readonly runId: string; readonly outcomes: readonly RunOutcome[] },
  work: Work,
): Promise<KernelOutcome<RunRow>> {
  const base = recordContext(ports, caller, ports.clock.now());
  return ports.store.transaction(async (tx) => {
    const locked = await lockedRun(tx, target.runId, target.outcomes);
    if ('status' in locked) return locked;
    return work(tx, { ...locked, context: runContext(base, locked.run) });
  });
}

function released(item: ItemState, run: RunRow): readonly EventDraft[] {
  return heldByRun(item, run) ? [draft('item_released', { holder: run.persona })] : [];
}

function lapsedLease({ item, run, context }: Held): readonly EventDraft[] {
  return heldByRun(item, run) ? lapseDrafts(item, context.at) : [];
}

async function endRun(
  tx: StoreTransaction,
  held: Held,
  next: RunRow,
  drafts: readonly EventDraft[],
): Promise<KernelOutcome<RunRow>> {
  await tx.harnessRuns.write.update(next);
  await recordItemEvents(tx, held.context, held.item.itemId, drafts);
  return accepted(next);
}

async function parkedByRun(tx: StoreTransaction, item: ItemState, run: RunRow): Promise<boolean> {
  if (item.gateStatus !== 'parked') return false;
  const events = await readAllEvents(tx, item.harnessId, item.itemId);
  const submitted = events.filter((event) => event.name === 'submitted_to_gate').at(-1);
  return submitted?.actor === run.persona && submitted.evidence['result'] === 'parked';
}

export function hibernateAtGate(
  ports: HostPorts,
  caller: Caller,
  runId: string,
): Promise<KernelOutcome<RunRow>> {
  const base = recordContext(ports, caller, ports.clock.now());
  return ports.store.transaction(async (tx) => {
    const held = await heldItem(tx, runId, runningOnly);
    if ('status' in held) return held;
    const context = runContext(base, held.seen);
    const standing = await standingOf(ports, tx, context, held);
    if ('status' in standing) return standing;
    const { item, run } = standing;
    if (!(await parkedByRun(tx, item, run))) return refused('not_permitted', { why: 'not_parked' });
    const next: RunRow = { ...run, outcome: 'hibernated', hibernatedFor: 'gate' };
    await tx.harnessRuns.write.update(next);
    await recordItemEvents(tx, context, item.itemId, [
      draft('run_hibernated', { runId, why: 'gate' }),
    ]);
    return accepted(next);
  });
}

type LeadingDrafts = (item: ItemState) => readonly EventDraft[];

type Trailing = { readonly item: ItemState; readonly run: RunRow; readonly at: Date };

export type TrailingDrafts = (
  tx: StoreTransaction,
  held: Trailing,
) => Promise<readonly EventDraft[]>;

export type Stale = {
  readonly why: RunStop;
  readonly refusal: Refused;
  readonly keepClaim: boolean;
};

export type Currency = (tx: StoreTransaction, held: Trailing) => Promise<Stale | null>;

type Surrounding = {
  readonly before: LeadingDrafts;
  readonly after?: TrailingDrafts;
  readonly current?: Currency;
};

function freed(held: Held, stale: Stale): readonly EventDraft[] {
  if (stale.keepClaim) return [];
  return stale.why === 'lease_expired' ? lapsedLease(held) : released(held.item, held.run);
}

async function stopStale(tx: StoreTransaction, held: Held, stale: Stale): Promise<Refused> {
  const { run, context } = held;
  await endRun(tx, held, ended(run, { outcome: 'stopped' }, context.at), [
    ...freed(held, stale),
    draft('run_stopped', { runId: run.id, why: stale.why }),
  ]);
  return stale.refusal;
}

export function completeAfter(
  ports: HostPorts,
  caller: Caller,
  runId: string,
  input: CompleteInput & Surrounding,
): Promise<KernelOutcome<RunRow>> {
  return onRun(ports, caller, { runId, outcomes: runningOnly }, async (tx, held) => {
    if (input.result === 'decided' && held.item.gateStatus === 'parked') {
      return refused('not_permitted', { why: 'item_parked' });
    }
    const { run, context } = held;
    const trailing = { item: held.item, run, at: context.at };
    const stale = input.current === undefined ? null : await input.current(tx, trailing);
    if (stale !== null) return stopStale(tx, held, stale);
    const after = input.after === undefined ? [] : await input.after(tx, trailing);
    return endRun(tx, held, ended(run, { outcome: 'completed' }, context.at), [
      ...input.before(held.item),
      draft('run_completed', {
        runId,
        result: input.result,
        gates: [...run.gates],
        review: input.review,
      }),
      ...released(held.item, run),
      ...after,
    ]);
  });
}

export function complete(
  ports: HostPorts,
  caller: Caller,
  runId: string,
  input: CompleteInput,
): Promise<KernelOutcome<RunRow>> {
  return completeAfter(ports, caller, runId, { ...input, before: () => [] });
}

async function handOffAfterFailure(
  tx: StoreTransaction,
  held: Held,
  why: RunFailure,
): Promise<readonly EventDraft[]> {
  if (why !== 'engine_refused' && why !== 'review_unreadable' && why !== 'plan_unreadable') {
    return [];
  }
  if (held.run.delegationId === null) return [];
  const delegation = await tx.delegations.read.byId(held.run.delegationId);
  if (delegation === null) return [];
  return [
    draft('handed_to_person', {
      personId: delegation.personId,
      why,
      rounds: null,
    }),
  ];
}

export function fail(
  ports: HostPorts,
  caller: Caller,
  runId: string,
  input: FailInput,
): Promise<KernelOutcome<RunRow>> {
  if (input.detail !== null && !isFailureDetail(input.detail)) {
    return Promise.resolve(refused('malformed_command', { why: 'detail' }));
  }
  return onRun(ports, caller, { runId, outcomes: live }, async (tx, held) => {
    const next = ended(held.run, { outcome: 'failed', failure: input.why }, held.context.at);
    const handed = await handOffAfterFailure(tx, held, input.why);
    return endRun(tx, held, next, [
      draft('run_failed', { runId, step: input.step, why: input.why, detail: input.detail }),
      ...released(held.item, held.run),
      ...handed,
    ]);
  });
}

export function halt(
  ports: HostPorts,
  caller: Caller,
  runId: string,
  why: HaltReason,
): Promise<KernelOutcome<RunRow>> {
  return onRun(ports, caller, { runId, outcomes: live }, (tx, held) => {
    const next = ended(held.run, { outcome: 'stopped' }, held.context.at);
    const stopped = draft('run_stopped', { runId, why });
    const lapse = why === 'lease_expired' ? lapsedLease(held) : [];
    if (lapse.length > 0) return endRun(tx, held, next, [...lapse, stopped]);
    return endRun(tx, held, next, [stopped, ...released(held.item, held.run)]);
  });
}

function reasonRefusal(reason: string): Refused | null {
  return isPremiseReason(reason) ? null : refused('malformed_command', { why: 'reason' });
}

export async function holdPremise(
  ports: HostPorts,
  caller: Caller,
  runId: string,
  input: { readonly reason: string },
): Promise<KernelOutcome<RunRow>> {
  const denied = reasonRefusal(input.reason);
  if (denied !== null) return denied;
  const base = recordContext(ports, caller, ports.clock.now());
  return ports.store.transaction(async (tx) => {
    const scene = await sceneWithin(ports, tx, base, runId);
    if (scene.status !== 'accepted') return scene;
    const { run, item } = scene.value;
    const outside = stepStageRefusal('scout', item);
    if (outside !== null) return outside;
    const context = runContext(base, run);
    const next = ended(run, { outcome: 'completed' }, context.at);
    await tx.harnessRuns.write.update(next);
    await recordItemEvents(tx, context, item.itemId, [
      draft('premise_held', { runId, reason: input.reason }),
      ...released(item, run),
      draft('run_completed', {
        runId,
        result: 'premise_held',
        gates: [...run.gates],
        review: null,
      }),
    ]);
    return accepted(next);
  });
}

export async function verifyPremise(
  ports: HostPorts,
  caller: Caller,
  runId: string,
  input: { readonly reason: string },
): Promise<KernelOutcome<RunRow>> {
  const denied = reasonRefusal(input.reason);
  if (denied !== null) return denied;
  const base = recordContext(ports, caller, ports.clock.now());
  return ports.store.transaction(async (tx) => {
    const scene = await sceneWithin(ports, tx, base, runId);
    if (scene.status !== 'accepted') return scene;
    const { run, item } = scene.value;
    const outside = stepStageRefusal('scout', item);
    if (outside !== null) return outside;
    await recordItemEvents(tx, runContext(base, run), item.itemId, [
      draft('premise_verified', { runId, reason: input.reason }),
    ]);
    return accepted(run);
  });
}

export async function attachPlan(
  ports: HostPorts,
  caller: Caller,
  runId: string,
  input: { readonly report: PlanReport },
): Promise<KernelOutcome<RunRow>> {
  const parsed = planReportSchema.safeParse(input.report);
  if (!parsed.success) return refused('malformed_command', { why: 'plan' });
  const report = parsed.data;
  const base = recordContext(ports, caller, ports.clock.now());
  return ports.store.transaction(async (tx) => {
    const scene = await sceneWithin(ports, tx, base, runId);
    if (scene.status !== 'accepted') return scene;
    const { run, item, harness } = scene.value;
    const outside = stepStageRefusal('plan', item);
    if (outside !== null) return outside;
    await writeItemPlan(tx, ports, runContext(base, run), { item, harness, run }, report);
    return accepted(run);
  });
}
