import type { ItemState, Principal } from '@uw/contracts';
import { isAgent } from '../access.ts';
import type { Caller } from '../caller.ts';
import { refused, type Refused } from '../outcome.ts';
import { personaIdentityFor } from '../personas/projection.ts';
import type { StoreTransaction } from '../ports.ts';

function forOther(actor: Principal, persona: string): boolean {
  return isAgent(actor) && personaIdentityFor(actor.identity) !== persona;
}

export async function withoutOthersTimed(
  tx: StoreTransaction,
  actor: Principal,
  harnessId: string,
  items: readonly ItemState[],
): Promise<readonly ItemState[]> {
  if (!isAgent(actor) || items.length === 0) return items;
  const ids = items.map((item) => item.itemId);
  const reserved = await tx.harnessTimers.read.reservedAmong(harnessId, ids);
  const others = new Set(
    reserved.filter((row) => forOther(actor, row.persona)).map((row) => row.itemId),
  );
  return items.filter((item) => !others.has(item.itemId));
}

export async function timedForOtherRefusal(
  tx: StoreTransaction,
  caller: Caller,
  item: ItemState,
): Promise<Refused | null> {
  if (!isAgent(caller.actor)) return null;
  const [reserved] = await tx.harnessTimers.read.reservedAmong(item.harnessId, [item.itemId]);
  if (reserved === undefined || !forOther(caller.actor, reserved.persona)) return null;
  return refused('not_permitted', { why: 'timed_for_another_persona', persona: reserved.persona });
}
