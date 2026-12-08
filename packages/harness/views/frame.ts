import type { Harness } from '@uw/contracts';
import type { Caller } from '../caller.ts';
import type { Ports } from '../ports.ts';
import type { StoreTransaction } from '../store-ports.ts';
import { decidableGates } from './gates.ts';
import { readableHarnesses } from './readable.ts';
import { waitingOn } from './waiting.ts';

type FramePorts = Pick<Ports, 'grants' | 'githubFacts'>;

export type FrameHarness = { readonly harness: Harness; readonly open: number };

export type FrameCounts = {
  readonly harnesses: readonly FrameHarness[];
  readonly waiting: number;
  readonly gatesOpen: number;
  readonly agentsWorking: number;
};

export async function frameCounts(
  ports: FramePorts,
  tx: StoreTransaction,
  caller: Caller,
  at: Date,
): Promise<FrameCounts> {
  const shown = await readableHarnesses(ports, tx, caller, at);
  const ids = shown.map((harness) => harness.id);
  const [counts, live, waiting, gates] = await Promise.all([
    tx.harnessItems.read.openCounts(ids),
    tx.harnessRuns.read.live(null),
    waitingOn(ports, tx, caller, at),
    decidableGates(ports, tx, caller, at),
  ]);
  const open = new Map(counts.map((count) => [count.harnessId, count.open]));
  const readable = new Set(ids);
  return {
    harnesses: shown.map((harness) => ({ harness, open: open.get(harness.id) ?? 0 })),
    waiting: waiting.rows.length + waiting.uncounted,
    gatesOpen: gates.rows.length,
    agentsWorking: live.filter((run) => readable.has(run.harnessId)).length,
  };
}
