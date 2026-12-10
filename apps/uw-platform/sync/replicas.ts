import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  jdAreaSchema,
  replicaPlatformSchema,
  type JdArea,
  type ReplicaPlatform,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { people, replicas } from '@uw/db/schema';

export type StoredReplica = {
  readonly id: string;
  readonly personId: string;
  readonly platform: ReplicaPlatform;
  readonly label: string;
  readonly areas: readonly JdArea[];
  readonly maxOfflineDays: number;
  readonly createdAt: Date;
  readonly lastPulledAt: Date | null;
  readonly sealedAt: Date | null;
  readonly revokedAt: Date | null;
};

type ReplicaRow = typeof replicas.$inferSelect;

function stored(row: ReplicaRow): StoredReplica {
  return {
    id: row.id,
    personId: row.personId,
    platform: replicaPlatformSchema.parse(row.platform),
    label: row.label,
    areas: row.areas.map((area) => jdAreaSchema.parse(area)),
    maxOfflineDays: row.maxOfflineDays,
    createdAt: row.createdAt,
    lastPulledAt: row.lastPulledAt,
    sealedAt: row.sealedAt,
    revokedAt: row.revokedAt,
  };
}

function mayRead(actor: Principal, row: ReplicaRow, at: Date): boolean {
  return can(
    actor,
    'read',
    { kind: 'row', table: 'replicas', area: null, ownerId: row.personId },
    at,
  );
}

export async function insertReplica(
  db: Executor,
  personId: string,
  replica: { readonly platform: ReplicaPlatform; readonly label: string },
  at: Date,
): Promise<StoredReplica> {
  const [row] = await db
    .insert(replicas)
    .values({ personId, platform: replica.platform, label: replica.label.trim(), createdAt: at })
    .returning();
  if (row === undefined) throw new Error('an inserted replica returns its row');
  return stored(row);
}

export async function personNameOf(db: Executor, personId: string): Promise<string | null> {
  const [row] = await db
    .select({ name: people.displayName })
    .from(people)
    .where(eq(people.id, personId));
  return row?.name ?? null;
}

export async function revokedSince(
  db: Executor,
  personId: string,
  since: Date | null,
): Promise<boolean> {
  const revoked = since === null ? isNotNull(replicas.revokedAt) : gte(replicas.revokedAt, since);
  const [row] = await db
    .select({ id: replicas.id })
    .from(replicas)
    .where(and(eq(replicas.personId, personId), revoked))
    .limit(1);
  return row !== undefined;
}

export async function replicaById(
  db: Executor,
  actor: Principal,
  replicaId: string,
  at: Date,
): Promise<StoredReplica | null> {
  const [row] = await db.select().from(replicas).where(eq(replicas.id, replicaId));
  return row !== undefined && mayRead(actor, row, at) ? stored(row) : null;
}

export async function replicasOf(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<StoredReplica[]> {
  if (actor.personId === null) return [];
  const rows = await db
    .select()
    .from(replicas)
    .where(eq(replicas.personId, actor.personId))
    .orderBy(desc(replicas.createdAt), replicas.id);
  return rows.filter((row) => mayRead(actor, row, at)).map(stored);
}

export async function markPulled(
  db: Executor,
  replicaId: string,
  pulled: { readonly areas: readonly JdArea[]; readonly at: Date },
): Promise<void> {
  await db
    .update(replicas)
    .set({ areas: [...pulled.areas], lastPulledAt: pulled.at })
    .where(eq(replicas.id, replicaId));
}

export async function sealReplica(db: Executor, replicaId: string, at: Date): Promise<void> {
  await db
    .update(replicas)
    .set({ sealedAt: at })
    .where(and(eq(replicas.id, replicaId), isNull(replicas.sealedAt)));
}

export async function revokeReplica(
  db: Executor,
  replicaId: string,
  revoked: { readonly by: string; readonly at: Date },
): Promise<void> {
  await db
    .update(replicas)
    .set({ revokedAt: revoked.at, revokedBy: revoked.by })
    .where(and(eq(replicas.id, replicaId), isNull(replicas.revokedAt)));
}

function idleBefore(before: Date) {
  return sql`coalesce(${replicas.lastPulledAt}, ${replicas.createdAt}) < ${before.toISOString()}::timestamptz`;
}

export async function idleReplicaIds(db: Executor, before: Date): Promise<string[]> {
  const rows = await db.select({ id: replicas.id }).from(replicas).where(idleBefore(before));
  return rows.map((row) => row.id);
}

export async function pruneReplicas(
  db: Executor,
  before: Date,
  ids: readonly string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  const gone = await db
    .delete(replicas)
    .where(and(idleBefore(before), inArray(replicas.id, [...ids])))
    .returning({ id: replicas.id });
  return gone.length;
}
