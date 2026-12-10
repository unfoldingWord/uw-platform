import {
  SYNC_PROTOCOL,
  decodeSyncCursor,
  refusalSchema,
  registerReplicaReplySchema,
  syncPullReplySchema,
  type ReplicaPlatform,
  type SyncPullReply,
} from '@uw/contracts';
import { applyPull } from './apply.ts';
import { postJson, type Answer } from './http.ts';
import { replay, type ReplayReport } from './outbox.ts';
import { adoptOutbox, forgetReplica, ownerBefore } from './owner.ts';
import { purgeUnreadable } from './purge.ts';
import { purgeLapsedHolds } from './holds.ts';
import { eraseIfExpired } from './seal.ts';
import { emptyMeta, type ReplicaMeta, type ReplicaStore } from './store.ts';

export const MAX_ROUNDS = 50;
const REGISTER_PATH = '/api/sync/replicas';
const PULL_PATH = '/api/sync/pull';

export type SyncDeps = {
  readonly fetch: typeof fetch;
  readonly store: ReplicaStore;
  readonly now: () => Date;
  readonly platform: ReplicaPlatform;
  readonly label: string;
};

export type SyncOutcome =
  'synced' | 'offline' | 'signed_out' | 'refused' | 'revoked' | 'update_needed';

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
type Round = { readonly kind: 'more' | 'done' | 'restart' | 'revoked' } | Stop;

function reasonOf(answer: Answer): string {
  const refusal = refusalSchema.safeParse(answer.kind === 'answered' ? answer.body : null);
  return refusal.success ? refusal.data.reason : 'internal_error';
}

function protocolOf(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return undefined;
  return new Map(Object.entries(body)).get('protocol');
}

function otherProtocol(answer: Answer): boolean {
  if (answer.kind !== 'answered') return false;
  const spoken = protocolOf(answer.body);
  if (spoken !== undefined && spoken !== SYNC_PROTOCOL) return true;
  if (answer.status >= 200 && answer.status < 300) return true;
  return reasonOf(answer) === 'malformed_command';
}

function stopOf(deps: SyncDeps, run: Run, answer: Answer): Promise<Stop> | Stop {
  if (answer.kind === 'network') return { outcome: 'offline', reason: null };
  if (answer.kind === 'signed_out') return markSignedOut(deps, run);
  if (otherProtocol(answer)) return { outcome: 'update_needed', reason: null };
  return { outcome: 'refused', reason: reasonOf(answer) };
}

function parsedIn<T extends { readonly protocol: number }>(
  parsed: { success: true; data: T } | { success: false },
): T | null {
  return parsed.success && parsed.data.protocol === SYNC_PROTOCOL ? parsed.data : null;
}

async function markRevoked(deps: SyncDeps, run: Run): Promise<Stop> {
  run.erased = run.erased || run.meta.replicaId !== null;
  await deps.store.erase();
  run.meta = { ...emptyMeta, revoked: true };
  await deps.store.putMeta(run.meta);
  return { outcome: 'revoked', reason: null };
}

async function markSignedOut(deps: SyncDeps, run: Run): Promise<Stop> {
  run.meta = { ...run.meta, signedOut: true };
  await deps.store.putMeta(run.meta);
  return { outcome: 'signed_out', reason: null };
}

function readable(cursor: string | null): boolean {
  return cursor !== null && decodeSyncCursor(cursor) !== null;
}

async function register(deps: SyncDeps, run: Run): Promise<Stop | null> {
  if (run.meta.replicaId !== null && readable(run.meta.cursor)) return null;
  if (run.meta.revoked) return { outcome: 'revoked', reason: null };
  const owner = await ownerBefore(deps.store, run.meta);
  if (run.meta.cursor !== null) run.meta = await forgetReplica(deps.store, run.meta);
  const answer = await postJson(deps.fetch, REGISTER_PATH, {
    protocol: SYNC_PROTOCOL,
    platform: deps.platform,
    label: deps.label,
  });
  const reply = parsedIn(
    registerReplicaReplySchema.safeParse(answer.kind === 'answered' ? answer.body : null),
  );
  if (reply === null) return stopOf(deps, run, answer);
  if (await adoptOutbox(deps.store, owner, reply.person.id)) run.erased = true;
  run.meta = {
    ...run.meta,
    replicaId: reply.replicaId,
    cursor: reply.cursor,
    person: reply.person,
    held: [],
    holds: [],
    maxOfflineDays: reply.maxOfflineDays,
    cacheDays: reply.cacheDays,
    signedOut: false,
    revoked: false,
    checkOwner: false,
  };
  await deps.store.putMeta(run.meta);
  return null;
}

async function resync(deps: SyncDeps, run: Run, cursor: string): Promise<void> {
  await deps.store.eraseRowsKeepOutbox();
  run.meta = { ...run.meta, cursor, held: [], holds: [] };
  await deps.store.putMeta(run.meta);
}

async function settleReply(deps: SyncDeps, run: Run, reply: SyncPullReply): Promise<Round> {
  if (reply.status === 'sealed') return { kind: 'restart' };
  if (reply.status === 'revoked') return { kind: 'revoked' };
  if (reply.status === 'resync') {
    await resync(deps, run, reply.cursor);
    return { kind: 'more' };
  }
  const held = new Set<string>(run.meta.held);
  run.meta = await applyPull(deps.store, { ...run.meta, checkOwner: false }, reply);
  await purgeUnreadable(
    deps.store,
    reply.purge.filter((area) => !held.has(area)),
  );
  const lapsed = reply.purge.some((area) => held.has(area));
  return { kind: reply.more || lapsed ? 'more' : 'done' };
}

async function pullRound(deps: SyncDeps, run: Run): Promise<Round> {
  const { replicaId, cursor, held } = run.meta;
  const request = { protocol: SYNC_PROTOCOL, replicaId, cursor, held };
  const answer = await postJson(deps.fetch, PULL_PATH, request);
  run.rounds += 1;
  const reply = parsedIn(
    syncPullReplySchema.safeParse(answer.kind === 'answered' ? answer.body : null),
  );
  if (reply !== null) return settleReply(deps, run, reply);
  if (answer.kind === 'answered' && reasonOf(answer) === 'not_permitted')
    return { kind: 'restart' };
  return stopOf(deps, run, answer);
}

async function restart(deps: SyncDeps, run: Run): Promise<Stop | null> {
  await deps.store.erase();
  run.erased = true;
  if (run.restarted) return { outcome: 'refused', reason: 'not_permitted' };
  run.meta = { ...emptyMeta };
  run.restarted = true;
  return register(deps, run);
}

async function markPartial(deps: SyncDeps, run: Run, partial: boolean): Promise<null> {
  if (run.meta.partial === partial) return null;
  run.meta = { ...run.meta, partial };
  await deps.store.putMeta(run.meta);
  return null;
}

async function pullAll(deps: SyncDeps, run: Run, until: number): Promise<Stop | null> {
  while (run.rounds < until) {
    const round = await pullRound(deps, run);
    if ('outcome' in round) return round;
    if (round.kind === 'done') return markPartial(deps, run, false);
    if (round.kind === 'revoked') return markRevoked(deps, run);
    if (round.kind === 'restart') {
      const stopped = await restart(deps, run);
      if (stopped !== null) return stopped;
    }
  }
  return markPartial(deps, run, true);
}

async function startRun(deps: SyncDeps): Promise<Run> {
  const erased = await eraseIfExpired(deps.store, deps.now());
  await purgeLapsedHolds(deps.store, deps.now());
  const meta = (await deps.store.getMeta()) ?? { ...emptyMeta };
  return { meta, rounds: 0, erased, restarted: false };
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

async function pullSent(deps: SyncDeps, run: Run, replayed: ReplayReport): Promise<Stop | null> {
  if (replayed.stopped !== null || replayed.sent === 0) return null;
  return pullAll(deps, run, run.rounds + MAX_ROUNDS);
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
  const after = await pullSent(deps, run, replayed);
  const counts = { sent: replayed.sent, held: replayed.held };
  if (after !== null) return { ...(await stoppedReport(deps, run, after)), ...counts };
  return {
    outcome: replayed.stopped ?? 'synced',
    reason: null,
    rounds: run.rounds,
    erased: run.erased,
    ...counts,
    waiting: replayed.waiting,
    syncedAt: run.meta.lastSyncedAt,
  };
}
