import {
  SYNC_PROTOCOL,
  decodeSyncCursor,
  encodeSyncCursor,
  syncPullReplySchema,
  syncRowsSchema,
  type ErrorReason,
  type JdArea,
  type SyncBoot,
  type SyncCursor,
  type SyncPullReply,
  type SyncPullRequest,
  type SyncTable,
} from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { accessCheck, holdsNothing, recordAccess } from './access.ts';
import { holdableAreas, mayHoldArea } from './areas.ts';
import { bootStep, rowsOf, type Upserts } from './boot.ts';
import { initialCursor, readChanges } from './changes.ts';
import {
  auditServes,
  expireHolds,
  liveHolds,
  revokeHoldsOf,
  type LiveHold,
  type Served,
} from './holds.ts';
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

type Holding = Pulling & {
  readonly holds: ReadonlySet<JdArea>;
  readonly held: readonly LiveHold[];
};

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
  return { status: 'resync', protocol: SYNC_PROTOCOL, cursor: await freshCursor(pulling.db) };
}

async function sealed(pulling: Pulling, replicaId: string): Promise<void> {
  const { db, actor, at } = pulling;
  await sealReplica(db, replicaId, at);
  await expireHolds(db, { actor: actor.identity, at }, replicaId);
  await revokeHoldsOf(db, replicaId, { by: actor.identity, at });
}

async function haltOf(pulling: Pulling, replica: StoredReplica): Promise<SyncPullReply | null> {
  const { at } = pulling;
  if (replica.revokedAt !== null) return { status: 'revoked', protocol: SYNC_PROTOCOL };
  if (replica.sealedAt !== null) return { status: 'sealed', protocol: SYNC_PROTOCOL };
  const idle = daysSince(replica, at);
  if (idle > replica.maxOfflineDays) {
    await sealed(pulling, replica.id);
    return { status: 'sealed', protocol: SYNC_PROTOCOL };
  }
  if (idle <= CHANGE_LOG_DAYS) return null;
  return resyncOf(pulling, replica);
}

async function accessHalt(
  pulling: Holding,
  replica: StoredReplica,
  fresh: boolean,
): Promise<SyncPullReply | null> {
  const { db, actor, at, holds } = pulling;
  const access = await accessCheck(db, replica.id, actor, at, holds);
  if (access.stored === access.digest) return null;
  if (!fresh) return resyncOf(pulling, replica);
  await recordAccess(pulling.db, replica.id, access.digest);
  return null;
}

async function haltFor(
  pulling: Holding,
  replica: StoredReplica,
  request: SyncPullRequest,
  cursor: SyncCursor,
): Promise<SyncPullReply | null> {
  const holdable = holdableAreas(pulling.actor, pulling.at, pulling.holds);
  const fresh = holdsNothing(request, cursor, holdable);
  return (await haltOf(pulling, replica)) ?? (await accessHalt(pulling, replica, fresh));
}

async function changeStep(pulling: Holding, plan: PullPlan, cursor: SyncCursor): Promise<Step> {
  const filter = {
    held: plan.kept,
    readable: holdableAreas(pulling.actor, pulling.at, pulling.holds),
    readableTables,
  };
  const read = await readChanges(pulling.db, cursor, filter);
  const found = await reread({ ...pulling, areas: plan.kept }, read.changes);
  return { ...found, cursor: { ...read.position, boot: null }, more: read.full };
}

async function stepOf(pulling: Holding, plan: PullPlan, cursor: SyncCursor): Promise<Step> {
  if (plan.boot === null) return changeStep(pulling, plan, cursor);
  const booted = await bootStep(pulling, plan.boot);
  return {
    upserts: booted.upserts,
    deletes: [],
    cursor: { tx: cursor.tx, seq: cursor.seq, boot: booted.boot },
    more: true,
  };
}

function offlineDays(replica: StoredReplica, holds: readonly LiveHold[], at: Date): number {
  const left = holds.map((hold) =>
    Math.max(1, Math.floor((hold.until.getTime() - at.getTime()) / DAY_MS)),
  );
  return Math.min(replica.maxOfflineDays, ...left);
}

function replyOf(
  replica: StoredReplica,
  plan: PullPlan,
  step: Step,
  pulling: Holding,
): SyncPullReply {
  return syncPullReplySchema.parse({
    status: 'ok',
    protocol: SYNC_PROTOCOL,
    cursor: encodeSyncCursor(step.cursor),
    areas: plan.areas,
    purge: plan.purge,
    upserts: syncRowsSchema.parse(rowsOf(step.upserts)),
    deletes: step.deletes,
    more: step.more,
    syncedAt: pulling.at.toISOString(),
    maxOfflineDays: offlineDays(replica, pulling.held, pulling.at),
    cacheDays: CACHE_DAYS,
    holds: pulling.held.map((hold) => ({ area: hold.area, until: hold.until.toISOString() })),
  });
}

async function ownReplica(pulling: Pulling, replicaId: string): Promise<StoredReplica | null> {
  const { db, actor, at } = pulling;
  const replica = await replicaById(db, actor, replicaId, at);
  return replica !== null && replica.personId === actor.personId ? replica : null;
}

async function holdingOf(pulling: Pulling, replica: StoredReplica): Promise<Holding> {
  const live = await liveHolds(pulling.db, replica, pulling.at);
  const areas = new Set<JdArea>(live.map((hold) => hold.area));
  const held = live.filter((hold) => mayHoldArea(pulling.actor, hold.area, pulling.at, areas));
  return { ...pulling, holds: new Set(held.map((hold) => hold.area)), held };
}

function servedOf(upserts: Upserts, holds: ReadonlySet<JdArea>): Served[] {
  const counts = new Map<JdArea, number>();
  for (const rows of upserts.values()) {
    for (const { area } of rows) {
      if (holds.has(area)) counts.set(area, (counts.get(area) ?? 0) + 1);
    }
  }
  return [...counts].map(([area, rows]) => ({ area, rows }));
}

async function targetOf(pulling: Holding): Promise<JdArea[]> {
  const browsed = await heldAreasOf(pulling.db, pulling.actor, pulling.at);
  return [...new Set([...browsed, ...pulling.holds])].sort();
}

export async function pull(pulling: Pulling, request: SyncPullRequest): Promise<PullResult> {
  const cursor = decodeSyncCursor(request.cursor);
  if (cursor === null) return { ok: false, reason: 'malformed_command' };
  const replica = await ownReplica(pulling, request.replicaId);
  if (replica === null) return { ok: false, reason: 'not_permitted' };
  const holding = await holdingOf(pulling, replica);
  const halt = await haltFor(holding, replica, request, cursor);
  if (halt !== null) return { ok: true, reply: halt };
  const { db, actor, at } = holding;
  const plan = planPull(
    actor,
    { held: request.held, cursor },
    await targetOf(holding),
    at,
    holding.holds,
  );
  const step = await stepOf(holding, plan, cursor);
  await markPulled(db, replica.id, { areas: plan.areas, at });
  const served = servedOf(step.upserts, holding.holds);
  await auditServes(db, { actor: actor.identity, at, holds: holding.held }, served);
  return { ok: true, reply: replyOf(replica, plan, step, holding) };
}
