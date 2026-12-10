import { allowed } from '../access.ts';
import type { Caller } from '../caller.ts';
import { accepted, refused, type KernelOutcome } from '../outcome.ts';
import type { Ports, TimerRow } from '../ports.ts';

type ReadPorts = Pick<Ports, 'clock' | 'grants' | 'store'>;

export function timersOn(
  ports: ReadPorts,
  caller: Caller,
  harnessId: string,
): Promise<KernelOutcome<readonly TimerRow[]>> {
  const at = ports.clock.now();
  return ports.store.transaction(async (tx) => {
    const harness = await tx.harnesses.read.byId(harnessId);
    if (harness === null) return refused('harness_not_found', { harnessId });
    const { personId } = caller.actor;
    const grants = personId === null ? [] : await ports.grants.resolveIn(tx, personId, at);
    if (!allowed({ ...caller.actor, grants: [...grants] }, 'read', harness, at)) {
      return refused('not_permitted', { harnessId });
    }
    return accepted(await tx.harnessTimers.read.forHarness(harness.id));
  });
}
