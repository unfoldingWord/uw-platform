import {
  refusalSchema,
  registerReplicaReplySchema,
  syncPullReplySchema,
  type SyncPullReply,
} from '@uw/contracts';
import { applyPull } from './apply.ts';
import { postJson, type Answer } from './http.ts';
import { replay } from './outbox.ts';
import { sealState } from './seal.ts';
import { emptyMeta, type ReplicaMeta, type ReplicaStore } from './store.ts';

export const MAX_ROUNDS = 50;
const REGISTER_PATH = '/api/sync/replicas';
const PULL_PATH = '/api/sync/pull';

export type SyncDeps = {
  readonly fetch: typeof fetch;
  readonly store: ReplicaStore;
  readonly now: () => Date;
  readonly label: string;
};

export type SyncOutcome = 'synced' | 'offline' | 'signed_out' | 'refused';

export type SyncReport = {
  readonly outcome: SyncOutcome;
  readonly reason: string | null;
  readonly rounds: number;
  readonly erased: boolean;
  readonly sent: number;
  readonly held: number;
  readonly waiting: number;
  readonly syncedAt: string | null;
};

type Run = { meta: ReplicaMeta; rounds: number; erased: boolean; restarted: boolean };
type Stop = { readonly outcome: Exclude<SyncOutcome, 'synced'>; readonly reason: string | null };
type Round = { readonly kind: 'more' | 'done' | 'restart' } | Stop;

function stopOf(deps: SyncDeps, run: Run, answer: Answer): Promise<Stop> | Stop {
  if (answer.kind === 'network') return { outcome: 'offline', reason: null };
  if (answer.kind === 'signed_out') return markSignedOut(deps, run);
  const refusal = refusalSchema.safeParse(answer.body);
  return { outcome: 'refused', reason: refusal.success ? refusal.data.reason : 'internal_error' };
}

async function markSignedOut(deps: SyncDeps, run: Run): Promise<Stop> {
  run.meta = { ...run.meta, signedOut: true };
  await deps.store.putMeta(run.meta);
  return { outcome: 'signed_out', reason: null };
}

async function register(deps: SyncDeps, run: Run): Promise<Stop | null> {
  if (run.meta.replicaId !== null && run.meta.cursor !== null) return null;
  const answer = await postJson(deps.fetch, REGISTER_PATH, {
    platform: 'browser',
    label: deps.label,
  });
  const reply = registerReplicaReplySchema.safeParse(
    answer.kind === 'answered' ? answer.body : null,
  );
  if (!reply.success) return stopOf(deps, run, answer);
  run.meta = {
    ...run.meta,
    replicaId: reply.data.replicaId,
    cursor: reply.data.cursor,
    person: reply.data.person,
    held: [],
    maxOfflineDays: reply.data.maxOfflineDays,
    cacheDays: reply.data.cacheDays,
    signedOut: false,
  };
  await deps.store.putMeta(run.meta);
  return null;
}

async function resync(deps: SyncDeps, run: Run, cursor: string): Promise<void> {
  const outbox = await deps.store.listOutbox();
  await deps.store.erase();
  run.meta = { ...run.meta, cursor, held: [] };
  await deps.store.putMeta(run.meta);
  for (const entry of outbox) await deps.store.putOutbox(entry);
}

async function settleReply(deps: SyncDeps, run: Run, reply: SyncPullReply): Promise<Round> {
  if (reply.status === 'sealed' || reply.status === 'revoked') return { kind: 'restart' };
  if (reply.status === 'resync') {
    await resync(deps, run, reply.cursor);
    return { kind: 'more' };
  }
  run.meta = await applyPull(deps.store, run.meta, reply);
  return { kind: reply.more ? 'more' : 'done' };
}

async function pullRound(deps: SyncDeps, run: Run): Promise<Round> {
  const request = { replicaId: run.meta.replicaId, cursor: run.meta.cursor, held: run.meta.held };
  const answer = await postJson(deps.fetch, PULL_PATH, request);
  run.rounds += 1;
  const reply = syncPullReplySchema.safeParse(answer.kind === 'answered' ? answer.body : null);
  if (!reply.success) return stopOf(deps, run, answer);
  return settleReply(deps, run, reply.data);
}

async function restart(deps: SyncDeps, run: Run): Promise<Stop | null> {
  if (run.restarted) return { outcome: 'refused', reason: 'not_permitted' };
  await deps.store.erase();
  run.meta = { ...emptyMeta };
  run.erased = true;
  run.restarted = true;
  return register(deps, run);
}

async function pullAll(deps: SyncDeps, run: Run, until: number): Promise<Stop | null> {
  while (run.rounds < until) {
    const round = await pullRound(deps, run);
    if ('outcome' in round) return round;
    if (round.kind === 'done') return null;
    if (round.kind === 'restart') {
      const stopped = await restart(deps, run);
      if (stopped !== null) return stopped;
    }
  }
  return null;
}

async function startRun(deps: SyncDeps): Promise<Run> {
  const meta = (await deps.store.getMeta()) ?? { ...emptyMeta };
  if (sealState(meta, deps.now()).kind !== 'erase') {
    return { meta, rounds: 0, erased: false, restarted: false };
  }
  await deps.store.erase();
  return { meta: { ...emptyMeta }, rounds: 0, erased: true, restarted: false };
}

async function waitingCount(store: ReplicaStore): Promise<number> {
  const outbox = await store.listOutbox();
  return outbox.filter((entry) => entry.state === 'waiting' || entry.state === 'sending').length;
}

async function stoppedReport(deps: SyncDeps, run: Run, stop: Stop): Promise<SyncReport> {
  return {
    ...stop,
    rounds: run.rounds,
    erased: run.erased,
    sent: 0,
    held: 0,
    waiting: await waitingCount(deps.store),
    syncedAt: run.meta.lastSyncedAt,
  };
}

export async function syncOnce(deps: SyncDeps): Promise<SyncReport> {
  const run = await startRun(deps);
  const stop = (await register(deps, run)) ?? (await pullAll(deps, run, MAX_ROUNDS));
  if (stop !== null) return stoppedReport(deps, run, stop);
  const replayed = await replay({
    fetch: deps.fetch,
    store: deps.store,
    refresh: async () => {
      await pullAll(deps, run, run.rounds + MAX_ROUNDS);
    },
  });
  if (replayed.stopped === 'signed_out') await markSignedOut(deps, run);
  const outcome = replayed.stopped ?? 'synced';
  return {
    outcome,
    reason: null,
    rounds: run.rounds,
    erased: run.erased,
    sent: replayed.sent,
    held: replayed.held,
    waiting: replayed.waiting,
    syncedAt: run.meta.lastSyncedAt,
  };
}
