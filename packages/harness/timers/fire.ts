import { formatDate } from '@uw/core/dates';
import { TIMER_DATE_TOKEN, type Harness, type TimerMiss } from '@uw/contracts';
import { allowed, isSystemPrincipal } from '../access.ts';
import type { Caller } from '../caller.ts';
import { actingPrincipal, isRefusal } from '../delegations/acting.ts';
import { policyOf } from '../delegations/capability.ts';
import { enqueueIn } from '../items/enqueue.ts';
import { draft, recordContext, recordHarnessEvents, type RecordContext } from '../items/record.ts';
import { accepted, refused, type KernelOutcome } from '../outcome.ts';
import type { Delegation, Ports, StoreTransaction, TimerRow } from '../ports.ts';
import { seedOf } from '../runs/beat.ts';
import { dueSlots } from './cadence.ts';

type FirePorts = Pick<Ports, 'clock' | 'grants' | 'ids' | 'store'>;

export type FireTimersInput = { readonly limit: number };
export type FiredTimers = { readonly fired: number; readonly missed: number };
type Firing = { readonly fired: number; readonly missed: number };

const FIRE_MOST = 100;
const KEEP_LATE = 31;
const nothing: Firing = { fired: 0, missed: 0 };

function titleFor(timer: TimerRow, slot: Date): string {
  return timer.title.replaceAll(TIMER_DATE_TOKEN, formatDate(slot)).slice(0, 200);
}

async function liveDelegation(
  tx: StoreTransaction,
  timer: TimerRow,
  at: Date,
): Promise<Delegation | null> {
  const filter = { personId: null, persona: timer.persona, harnessId: timer.harnessId };
  const live = await tx.delegations.read.live(filter, at);
  const working = live
    .filter((row) => row.capability !== 'none' && policyOf(row.capability).workflowBeat)
    .sort((a, b) => a.id.localeCompare(b.id));
  return working[0] ?? null;
}

async function previousOpen(tx: StoreTransaction, timer: TimerRow): Promise<boolean> {
  return (await tx.harnessTimers.read.openFor(timer.harnessId, timer.persona)) !== null;
}

async function recordMisses(
  tx: StoreTransaction,
  context: RecordContext,
  timer: TimerRow,
  misses: readonly { readonly slot: Date; readonly why: TimerMiss }[],
): Promise<void> {
  await recordHarnessEvents(
    tx,
    context,
    timer.harnessId,
    misses.map(({ slot, why }) =>
      draft('timer_missed', { timerId: timer.id, slot: slot.toISOString(), why }),
    ),
  );
}

type Added = { readonly itemId: string } | { readonly why: TimerMiss };

async function addItem(
  ports: FirePorts,
  tx: StoreTransaction,
  caller: Caller,
  scene: { readonly timer: TimerRow; readonly harness: Harness; readonly slot: Date },
  delegation: Delegation,
): Promise<Added> {
  const { timer, harness, slot } = scene;
  const seed: Caller = { actor: seedOf(delegation), traceId: caller.traceId, requestId: null };
  const context = recordContext(ports, seed, ports.clock.now());
  const input = { caller: seed, harness, delegationId: delegation.id, context };
  const actor = await actingPrincipal(ports, tx, input);
  if (isRefusal(actor)) {
    return { why: actor.reason === 'delegation_lapsed' ? 'no_live_delegation' : 'not_permitted' };
  }
  if (!allowed(actor, 'write', harness, context.at)) return { why: 'not_permitted' };
  const recorded = await enqueueIn(tx, context, harness, {
    title: titleFor(timer, slot),
    pageId: timer.inputPageId,
    priority: null,
    due: null,
    issue: null,
  });
  if (recorded.status !== 'accepted') return { why: 'stage_not_found' };
  const { itemId } = recorded.value.item;
  const { persona } = timer;
  await tx.harnessTimers.write.reserve({
    itemId,
    harnessId: harness.id,
    timerId: timer.id,
    persona,
    slot,
  });
  return { itemId };
}

async function outcomeFor(
  ports: FirePorts,
  tx: StoreTransaction,
  caller: Caller,
  scene: { readonly timer: TimerRow; readonly harness: Harness | null; readonly slot: Date },
  at: Date,
): Promise<Added> {
  const { timer, harness, slot } = scene;
  if (harness === null) return { why: 'not_permitted' };
  if (await previousOpen(tx, timer)) return { why: 'previous_open' };
  const delegation = await liveDelegation(tx, timer, at);
  if (delegation === null) return { why: 'no_live_delegation' };
  const added = await addItem(ports, tx, caller, { timer, harness, slot }, delegation);
  if ('itemId' in added) {
    await recordHarnessEvents(tx, recordContext(ports, caller, at), timer.harnessId, [
      draft('timer_fired', {
        timerId: timer.id,
        slot: slot.toISOString(),
        itemId: added.itemId,
        delegationId: delegation.id,
      }),
    ]);
  }
  return added;
}

async function fireOne(
  ports: FirePorts,
  caller: Caller,
  timerId: string,
  at: Date,
): Promise<Firing> {
  return ports.store.transaction(async (tx) => {
    const timer = await tx.harnessTimers.read.byId(timerId);
    if (timer === null || timer.clearedAt !== null) return nothing;
    const due = dueSlots(timer, timer.nextRunAt, at, KEEP_LATE);
    if (due === null) return nothing;
    const context = recordContext(ports, caller, at);
    const late = due.late.map((slot) => ({ slot, why: 'late' as const }));
    await recordMisses(tx, context, timer, late);
    const harness = await tx.harnesses.read.byId(timer.harnessId);
    const added = await outcomeFor(ports, tx, caller, { timer, harness, slot: due.fire }, at);
    const itemId = 'itemId' in added ? added.itemId : null;
    if (itemId === null && 'why' in added) {
      await recordMisses(tx, context, timer, [{ slot: due.fire, why: added.why }]);
    }
    await tx.harnessTimers.write.advance({
      id: timer.id,
      nextRunAt: due.next,
      lastSlot: due.fire,
      lastItemId: itemId,
    });
    const fired = itemId === null ? 0 : 1;
    return { fired, missed: late.length + 1 - fired };
  });
}

export async function fireDueTimers(
  ports: FirePorts,
  caller: Caller,
  input: FireTimersInput,
): Promise<KernelOutcome<FiredTimers>> {
  if (!isSystemPrincipal(caller.actor)) {
    return refused('not_permitted', { actor: caller.actor.identity });
  }
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > FIRE_MOST) {
    return refused('malformed_command', { why: 'limit_out_of_range' });
  }
  const at = ports.clock.now();
  const due = await ports.store.transaction((tx) => tx.harnessTimers.read.due(at, input.limit));
  let fired = 0;
  let missed = 0;
  for (const timer of due) {
    const outcome = await fireOne(ports, caller, timer.id, at);
    fired += outcome.fired;
    missed += outcome.missed;
  }
  return accepted({ fired, missed });
}
