import {
  decodeSyncCursor,
  encodeSyncCursor,
  syncPullReplySchema,
  syncRowsSchema,
  type ErrorReason,
  type SyncBoot,
  type SyncCursor,
  type SyncPullReply,
  type SyncPullRequest,
  type SyncTable,
} from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { accessCheck, holdsNothing, recordAccess } from './access.ts';
import { holdableAreas } from './areas.ts';
import { bootStep, type Upserts } from './boot.ts';
import { initialCursor, readChanges } from './changes.ts';
import { heldAreasOf } from './interest.ts';
import { planPull, type PullPlan } from './plan.ts';
import { markPulled, replicaById, sealReplica, type StoredReplica } from './replicas.ts';
import { reread, type Reread } from './reread.ts';
import { syncSources } from './sources/registry.ts';

export const CACHE_DAYS = 7;
export const CHANGE_LOG_DAYS = 35;
const DAY_MS = 24 * 60 * 60 * 1000;

export type PullResult =
  | { readonly ok: true; readonly reply: SyncPullReply }
  | { readonly ok: false; readonly reason: ErrorReason };

type Pulling = { readonly db: Executor; readonly actor: Principal; readonly at: Date };

type Step = Reread & { readonly cursor: SyncCursor; readonly more: boolean };

const readableTables: readonly SyncTable[] = [...syncSources.values()]
  .filter((source) => source.scope === 'readable')
  .map((source) => source.table);

export async function freshCursor(db: Executor): Promise<string> {
  const start = await initialCursor(db);
  const boot: SyncBoot = { areas: [], readable: true, source: 0, after: null };
  return encodeSyncCursor({ ...start, boot });
}

function daysSince(replica: StoredReplica, at: Date): number {
  return (at.getTime() - (replica.lastPulledAt ?? replica.createdAt).getTime()) / DAY_MS;
}

async function resyncOf(pulling: Pulling, replica: StoredReplica): Promise<SyncPullReply> {
  await markPulled(pulling.db, replica.id, { areas: [], at: pulling.at });
  return { status: 'resync', cursor: await freshCursor(pulling.db) };
}

async function haltOf(pulling: Pulling, replica: StoredReplica): Promise<SyncPullReply | null> {
  const { db, at } = pulling;
  if (replica.revokedAt !== null) return { status: 'revoked' };
  if (replica.sealedAt !== null) return { status: 'sealed' };
  const idle = daysSince(replica, at);
  if (idle > replica.maxOfflineDays) {
    await sealReplica(db, replica.id, at);
    return { status: 'sealed' };
  }
  if (idle <= CHANGE_LOG_DAYS) return null;
  return resyncOf(pulling, replica);
}

async function accessHalt(
  pulling: Pulling,
  replica: StoredReplica,
  fresh: boolean,
): Promise<SyncPullReply | null> {
  const access = await accessCheck(pulling.db, replica.id, pulling.actor, pulling.at);
  if (access.stored === access.digest) return null;
  if (!fresh) return resyncOf(pulling, replica);
  await recordAccess(pulling.db, replica.id, access.digest);
  return null;
}

async function haltFor(
  pulling: Pulling,
  replica: StoredReplica,
  request: SyncPullRequest,
  cursor: SyncCursor,
): Promise<SyncPullReply | null> {
  const holdable = holdableAreas(pulling.actor, pulling.at);
  const fresh = holdsNothing(request, cursor, holdable);
  return (await haltOf(pulling, replica)) ?? (await accessHalt(pulling, replica, fresh));
}

async function changeStep(pulling: Pulling, plan: PullPlan, cursor: SyncCursor): Promise<Step> {
  const filter = {
    held: plan.kept,
    readable: holdableAreas(pulling.actor, pulling.at),
    readableTables,
  };
  const read = await readChanges(pulling.db, cursor, filter);
  const found = await reread({ ...pulling, areas: plan.kept }, read.changes);
  return { ...found, cursor: { ...read.position, boot: null }, more: read.full };
}

async function stepOf(pulling: Pulling, plan: PullPlan, cursor: SyncCursor): Promise<Step> {
  if (plan.boot === null) return changeStep(pulling, plan, cursor);
  const booted = await bootStep(pulling, plan.boot);
  return {
    upserts: booted.upserts,
    deletes: [],
    cursor: { tx: cursor.tx, seq: cursor.seq, boot: booted.boot },
    more: true,
  };
}

function replyOf(replica: StoredReplica, plan: PullPlan, step: Step, at: Date): SyncPullReply {
  const upserts: Upserts = step.upserts;
  return syncPullReplySchema.parse({
    status: 'ok',
    cursor: encodeSyncCursor(step.cursor),
    areas: plan.areas,
    purge: plan.purge,
    upserts: syncRowsSchema.parse(Object.fromEntries(upserts)),
    deletes: step.deletes,
    more: step.more,
    syncedAt: at.toISOString(),
    maxOfflineDays: replica.maxOfflineDays,
    cacheDays: CACHE_DAYS,
  });
}

async function ownReplica(pulling: Pulling, replicaId: string): Promise<StoredReplica | null> {
  const { db, actor, at } = pulling;
  const replica = await replicaById(db, actor, replicaId, at);
  return replica !== null && replica.personId === actor.personId ? replica : null;
}

export async function pull(pulling: Pulling, request: SyncPullRequest): Promise<PullResult> {
  const cursor = decodeSyncCursor(request.cursor);
  if (cursor === null) return { ok: false, reason: 'malformed_command' };
  const replica = await ownReplica(pulling, request.replicaId);
  if (replica === null) return { ok: false, reason: 'not_permitted' };
  const halt = await haltFor(pulling, replica, request, cursor);
  if (halt !== null) return { ok: true, reply: halt };
  const target = await heldAreasOf(pulling.db, pulling.actor, pulling.at);
  const plan = planPull(pulling.actor, { held: request.held, cursor }, target, pulling.at);
  const step = await stepOf(pulling, plan, cursor);
  await markPulled(pulling.db, replica.id, { areas: plan.areas, at: pulling.at });
  return { ok: true, reply: replyOf(replica, plan, step, pulling.at) };
}
