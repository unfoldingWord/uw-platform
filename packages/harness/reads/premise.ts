import { eventEvidenceSchemas } from '@uw/contracts';
import type { Caller } from '../caller.ts';
import { readAllEvents } from '../items/record.ts';
import { accepted, type KernelOutcome } from '../outcome.ts';
import type { Ports, StoreTransaction } from '../ports.ts';
import { readOnly } from '../store-read.ts';
import { itemScene, type ScenePorts } from './scene.ts';

export type VerifiedPremise = { readonly reason: string; readonly at: string };

async function verifiedPremise(
  tx: StoreTransaction,
  harnessId: string,
  itemId: string,
): Promise<VerifiedPremise | null> {
  const events = await readAllEvents(tx, harnessId, itemId);
  const latest = events.filter((event) => event.name === 'premise_verified').at(-1);
  if (latest === undefined) return null;
  const parsed = eventEvidenceSchemas.premise_verified.safeParse(latest.evidence);
  return parsed.success ? { reason: parsed.data.reason, at: latest.at } : null;
}

export function premiseRead(
  ports: ScenePorts & Pick<Ports, 'store'>,
  caller: Caller,
  itemId: string,
  at: Date,
): Promise<KernelOutcome<VerifiedPremise | null>> {
  return readOnly(ports.store, async (tx) => {
    const scene = await itemScene(ports, tx, caller, itemId, at);
    if (scene.status !== 'accepted') return scene;
    return accepted(await verifiedPremise(tx, scene.value.harness.id, scene.value.item.itemId));
  });
}
