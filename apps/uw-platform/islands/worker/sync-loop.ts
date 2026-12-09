import type { SyncReport } from '@uw/sync-client/engine';

export const NAVIGATION_GAP_MS = 60_000;

export type LoopState = { readonly syncing: boolean; readonly report: SyncReport | null };

export type LoopDeps = {
  readonly sync: () => Promise<SyncReport>;
  readonly publish: (state: LoopState) => Promise<void>;
  readonly now: () => number;
};

export type SyncLoop = {
  readonly run: () => Promise<SyncReport>;
  readonly afterNavigation: () => Promise<SyncReport | null>;
  readonly hold: (work: () => Promise<void>) => Promise<void>;
  readonly state: () => LoopState;
};

const failed: SyncReport = {
  outcome: 'refused',
  reason: 'internal_error',
  rounds: 0,
  erased: false,
  sent: 0,
  held: 0,
  waiting: 0,
  syncedAt: null,
};

const signingOut: SyncReport = { ...failed, outcome: 'signed_out', reason: null };

export function createSyncLoop(deps: LoopDeps): SyncLoop {
  let inFlight: Promise<SyncReport> | null = null;
  let holding = false;
  let startedAt: number | null = null;
  let state: LoopState = { syncing: false, report: null };
  const settle = async (report: SyncReport): Promise<SyncReport> => {
    state = { syncing: false, report };
    inFlight = null;
    await deps.publish(state);
    return report;
  };
  const start = async (): Promise<SyncReport> => {
    startedAt = deps.now();
    state = { ...state, syncing: true };
    await deps.publish(state);
    return settle(await deps.sync().catch(() => failed));
  };
  const run = (): Promise<SyncReport> =>
    holding ? Promise.resolve(signingOut) : (inFlight ??= start());
  const hold = async (work: () => Promise<void>): Promise<void> => {
    holding = true;
    try {
      while (inFlight !== null) await inFlight;
      await work();
    } finally {
      holding = false;
    }
  };
  const afterNavigation = async (): Promise<SyncReport | null> => {
    if (startedAt !== null && deps.now() - startedAt < NAVIGATION_GAP_MS) return null;
    return run();
  };
  return { run, afterNavigation, hold, state: () => state };
}
