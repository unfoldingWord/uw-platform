import { planReportSchema, type Harness, type ItemState, type PlanReport } from '@uw/contracts';
import type { Caller } from '../caller.ts';
import { accepted, refused, type KernelOutcome, type Refused } from '../outcome.ts';
import type { Ports, RunRow, StoreTransaction } from '../ports.ts';
import { isPremiseReason } from '../runs/evidence-rules.ts';
import { writeItemPlan } from '../runs/plan-write.ts';
import { stepStageRefusal } from '../runs/stage-step.ts';
import { expireLapsedLease, leaseLapsed } from './leases.ts';
import { pausedRefusal } from './paused.ts';
import { draft, recordContext, recordItemEvents, type RecordContext } from './record.ts';
import { heldStanding, holderRefusal } from './run-steps.ts';

type ResultPorts = Pick<Ports, 'clock' | 'grants' | 'ids' | 'store'>;

export type PremiseInput = {
  readonly itemId: string;
  readonly runId: string;
  readonly reason: string;
};

export type PlanInput = {
  readonly itemId: string;
  readonly runId: string;
  readonly plan: PlanReport;
};

export type StageResult = { readonly itemId: string };

type Held = {
  readonly item: ItemState;
  readonly harness: Harness;
  readonly run: RunRow;
  readonly context: RecordContext;
};

type Target = { readonly itemId: string; readonly runId: string; readonly step: 'scout' | 'plan' };

function runRefusal(run: RunRow, caller: Caller, item: ItemState): Refused | null {
  const elsewhere =
    run.itemId !== item.itemId ||
    run.persona !== caller.actor.identity ||
    (run.runShape === 'workflow-run' && run.delegationId !== item.delegationId);
  if (elsewhere) return refused('not_permitted', { why: 'run_elsewhere' });
  return run.outcome === 'running' ? null : refused('not_permitted', { why: `run_${run.outcome}` });
}

async function pausedAt(tx: StoreTransaction, caller: Caller, item: ItemState, harness: Harness) {
  const stages = await tx.harnessStages.read.forHarness(harness.id);
  const stage = stages.find((entry) => entry.key === item.stageKey);
  return stage === undefined ? null : pausedRefusal(caller, harness, stage);
}

async function heldWithin(
  ports: ResultPorts,
  tx: StoreTransaction,
  caller: Caller,
  target: Target,
): Promise<Held | Refused> {
  const context = recordContext(ports, caller, ports.clock.now());
  const item = await tx.harnessItems.read.lock(target.itemId);
  if (item === null) return refused('item_not_found', { itemId: target.itemId });
  const harness = await tx.harnesses.read.byId(item.harnessId);
  if (harness === null) return refused('harness_not_found', { harnessId: item.harnessId });
  const denied =
    (await holderRefusal(tx, caller, item)) ??
    (await pausedAt(tx, caller, item, harness)) ??
    (await heldStanding(tx, ports, context, { caller, item }));
  if (denied !== null) return denied;
  if (leaseLapsed(item, context.at)) {
    await expireLapsedLease(tx, context, item);
    return refused('lease_expired', { itemId: item.itemId, leaseExpiresAt: item.leaseExpiresAt });
  }
  const run = await tx.harnessRuns.read.lock(target.runId);
  if (run === null) return refused('run_not_found', { runId: target.runId });
  const unfit = runRefusal(run, caller, item) ?? stepStageRefusal(target.step, item);
  if (unfit !== null) return unfit;
  return { item, harness, run, context };
}

export async function recordPremise(
  ports: ResultPorts,
  caller: Caller,
  input: PremiseInput,
): Promise<KernelOutcome<StageResult>> {
  if (!isPremiseReason(input.reason)) return refused('malformed_command', { why: 'reason' });
  return ports.store.transaction(async (tx) => {
    const held = await heldWithin(ports, tx, caller, { ...input, step: 'scout' });
    if ('status' in held) return held;
    await recordItemEvents(tx, held.context, held.item.itemId, [
      draft('premise_verified', { runId: held.run.id, reason: input.reason }),
    ]);
    return accepted({ itemId: held.item.itemId });
  });
}

export async function attachPlan(
  ports: ResultPorts,
  caller: Caller,
  input: PlanInput,
): Promise<KernelOutcome<StageResult>> {
  const parsed = planReportSchema.safeParse(input.plan);
  if (!parsed.success) return refused('malformed_command', { why: 'plan' });
  return ports.store.transaction(async (tx) => {
    const held = await heldWithin(ports, tx, caller, { ...input, step: 'plan' });
    if ('status' in held) return held;
    await writeItemPlan(tx, ports, held.context, held, parsed.data);
    return accepted({ itemId: held.item.itemId });
  });
}
