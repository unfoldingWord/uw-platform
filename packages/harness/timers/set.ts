import {
  personaIdentitySchema,
  timerCadenceSchema,
  timerTitleSchema,
  type Harness,
  type Identity,
  type TimerCadence,
} from '@uw/contracts';
import type { Caller } from '../caller.ts';
import { capabilityReaches } from '../delegations/capability.ts';
import { draft, recordContext, recordHarnessEvents } from '../items/record.ts';
import { lockKeys } from '../lock-keys.ts';
import { accepted, refused, type KernelOutcome, type Refused } from '../outcome.ts';
import { activePersonaOn } from '../personas/projection.ts';
import type { Ports, StoreTransaction, TimerRow } from '../ports.ts';
import { personaPageOf } from '../runs/persona.ts';
import { adminRefusal } from '../stages/rules.ts';
import { cadenceFields, slotAfter } from './cadence.ts';

type TimerPorts = Pick<Ports, 'clock' | 'grants' | 'ids' | 'store'>;

export type SetTimerInput = {
  readonly harnessId: string;
  readonly persona: Identity;
  readonly cadence: TimerCadence;
  readonly title: string;
  readonly inputPageId: string | null;
};

function malformed(input: SetTimerInput): Refused | null {
  if (!personaIdentitySchema.safeParse(input.persona).success) {
    return refused('malformed_command', { why: 'persona' });
  }
  if (!timerCadenceSchema.safeParse(input.cadence).success) {
    return refused('malformed_command', { why: 'cadence' });
  }
  if (!timerTitleSchema.safeParse(input.title).success) {
    return refused('malformed_command', { why: 'title' });
  }
  return null;
}

async function pickupRefusal(
  tx: StoreTransaction,
  harness: Harness,
  persona: Identity,
): Promise<Refused | null> {
  const page = personaPageOf((await activePersonaOn(tx, persona, harness.id)) ?? undefined);
  if (page?.frontmatter.run_shape !== 'workflow-run') {
    return refused('not_permitted', { why: 'persona_not_hosted', persona });
  }
  const stages = await tx.harnessStages.read.forHarness(harness.id);
  const first = [...stages].sort((a, b) => a.position - b.position)[0];
  if (first === undefined) return refused('stage_not_found', { harnessId: harness.id });
  const reaches = capabilityReaches(page.frontmatter.capability, first.bracket);
  if (first.agentPickup === 'none' || !reaches) {
    return refused('not_permitted', { why: 'first_stage_unreachable', stage: first.key });
  }
  return null;
}

async function inputRefusal(tx: StoreTransaction, pageId: string | null): Promise<Refused | null> {
  if (pageId === null) return null;
  const [page] = await tx.pages.read.facts([pageId]);
  return page === undefined ? refused('page_not_found', { pageId }) : null;
}

function rowOf(input: SetTimerInput, id: string, setBy: string, at: Date): TimerRow {
  const fields = cadenceFields(input.cadence);
  return {
    id,
    harnessId: input.harnessId,
    persona: input.persona,
    ...fields,
    title: input.title.trim(),
    inputPageId: input.inputPageId,
    nextRunAt: slotAfter(fields, at),
    lastSlot: null,
    lastItemId: null,
    setBy,
    setAt: at,
    clearedAt: null,
  };
}

export async function setTimer(
  ports: TimerPorts,
  caller: Caller,
  input: SetTimerInput,
): Promise<KernelOutcome<TimerRow>> {
  const bad = malformed(input);
  if (bad !== null) return bad;
  const at = ports.clock.now();
  return ports.store.transaction(async (tx) => {
    await tx.lock(lockKeys.harnessStages(input.harnessId));
    const harness = await tx.harnesses.read.byId(input.harnessId);
    if (harness === null) return refused('harness_not_found', { harnessId: input.harnessId });
    const denied = await adminRefusal(ports, tx, caller, harness, at);
    if (denied !== null) return denied;
    const unfit =
      (await pickupRefusal(tx, harness, input.persona)) ??
      (await inputRefusal(tx, input.inputPageId));
    if (unfit !== null) return unfit;
    const context = recordContext(ports, caller, at);
    const live = await tx.harnessTimers.read.liveFor(harness.id, input.persona);
    if (live !== null) await tx.harnessTimers.write.clear(live.id, at);
    const fresh = rowOf(input, ports.ids.next(), caller.actor.personId ?? '', at);
    const carried = live === null ? {} : { lastSlot: live.lastSlot, lastItemId: live.lastItemId };
    const row = { ...fresh, ...carried };
    await tx.harnessTimers.write.insert(row);
    await recordHarnessEvents(tx, context, harness.id, [
      draft('timer_set', {
        timerId: row.id,
        persona: input.persona,
        cadence: input.cadence,
        nextRunAt: row.nextRunAt.toISOString(),
      }),
    ]);
    return accepted(row);
  });
}

export type ClearTimerInput = { readonly harnessId: string; readonly persona: Identity };

export async function clearTimer(
  ports: TimerPorts,
  caller: Caller,
  input: ClearTimerInput,
): Promise<KernelOutcome<{ readonly cleared: boolean }>> {
  const at = ports.clock.now();
  return ports.store.transaction(async (tx) => {
    await tx.lock(lockKeys.harnessStages(input.harnessId));
    const harness = await tx.harnesses.read.byId(input.harnessId);
    if (harness === null) return refused('harness_not_found', { harnessId: input.harnessId });
    const denied = await adminRefusal(ports, tx, caller, harness, at);
    if (denied !== null) return denied;
    const live = await tx.harnessTimers.read.liveFor(harness.id, input.persona);
    if (live === null || !(await tx.harnessTimers.write.clear(live.id, at))) {
      return accepted({ cleared: false });
    }
    await recordHarnessEvents(tx, recordContext(ports, caller, at), harness.id, [
      draft('timer_cleared', { timerId: live.id, persona: input.persona }),
    ]);
    return accepted({ cleared: true });
  });
}
