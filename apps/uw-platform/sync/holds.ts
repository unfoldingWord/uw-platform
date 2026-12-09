import { and, eq, gt, inArray, lte } from 'drizzle-orm';
import { holdAreaSchema, type HoldArea, type JdArea } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { replicaHoldAudit, replicaHolds } from '@uw/db/schema';
import type { StoredReplica } from './replicas.ts';

export type HoldRow = typeof replicaHolds.$inferSelect;

export type LiveHold = { readonly id: string; readonly area: HoldArea; readonly until: Date };

type HoldAction = 'request' | 'grant' | 'decline' | 'revoke' | 'expire' | 'serve';

export type HoldAudit = {
  readonly actor: string;
  readonly at: Date;
  readonly action: HoldAction;
  readonly hold: HoldRow;
  readonly rows?: number;
};

const OPEN_STATUSES = ['requested', 'granted'];

function detailOf(hold: HoldRow) {
  return {
    status: hold.status,
    reason: hold.reason,
    decidedBy: hold.decidedBy,
    expiresAt: hold.expiresAt?.toISOString() ?? null,
  };
}

export async function auditHold(db: Executor, entry: HoldAudit): Promise<void> {
  await db.insert(replicaHoldAudit).values({
    actor: entry.actor,
    at: entry.at,
    action: entry.action,
    holdId: entry.hold.id,
    replicaId: entry.hold.replicaId,
    personId: entry.hold.personId,
    jdArea: entry.hold.jdArea,
    rows: entry.rows ?? null,
    detail: detailOf(entry.hold),
  });
}

export async function liveHolds(
  db: Executor,
  replica: StoredReplica,
  at: Date,
): Promise<LiveHold[]> {
  if (replica.platform !== 'desktop') return [];
  const rows = await db
    .select()
    .from(replicaHolds)
    .where(
      and(
        eq(replicaHolds.replicaId, replica.id),
        eq(replicaHolds.status, 'granted'),
        gt(replicaHolds.expiresAt, at),
      ),
    );
  return rows.flatMap((row) =>
    row.expiresAt === null
      ? []
      : [{ id: row.id, area: holdAreaSchema.parse(row.jdArea), until: row.expiresAt }],
  );
}

export async function lockHold(db: Executor, holdId: string): Promise<HoldRow | null> {
  const [row] = await db
    .select()
    .from(replicaHolds)
    .where(eq(replicaHolds.id, holdId))
    .for('update');
  return row ?? null;
}

export async function insertHold(
  db: Executor,
  hold: Pick<HoldRow, 'id' | 'replicaId' | 'personId' | 'jdArea' | 'reason' | 'requestedAt'>,
): Promise<HoldRow> {
  const [row] = await db
    .insert(replicaHolds)
    .values({ ...hold, status: 'requested' })
    .returning();
  if (row === undefined) throw new Error('an inserted hold returns its row');
  return row;
}

export async function updateHold(
  db: Executor,
  holdId: string,
  change: Partial<
    Pick<HoldRow, 'status' | 'decidedBy' | 'decidedAt' | 'expiresAt' | 'revokedAt' | 'revokedBy'>
  >,
): Promise<HoldRow> {
  const [row] = await db
    .update(replicaHolds)
    .set(change)
    .where(eq(replicaHolds.id, holdId))
    .returning();
  if (row === undefined) throw new Error('a locked hold updates');
  return row;
}

export async function openHoldsOf(db: Executor, replicaId: string): Promise<HoldRow[]> {
  return db
    .select()
    .from(replicaHolds)
    .where(and(eq(replicaHolds.replicaId, replicaId), inArray(replicaHolds.status, OPEN_STATUSES)))
    .for('update');
}

export async function revokeHoldsOf(
  db: Executor,
  replicaId: string,
  revoked: { readonly by: string; readonly at: Date },
): Promise<number> {
  const open = await openHoldsOf(db, replicaId);
  for (const hold of open) {
    const after = await updateHold(db, hold.id, {
      status: 'revoked',
      revokedAt: revoked.at,
      revokedBy: revoked.by,
    });
    await auditHold(db, { actor: revoked.by, at: revoked.at, action: 'revoke', hold: after });
  }
  return open.length;
}

export async function expireHolds(
  db: Executor,
  expired: { readonly actor: string; readonly at: Date },
  replicaId: string | null = null,
): Promise<number> {
  const { actor, at } = expired;
  const gone = await db
    .update(replicaHolds)
    .set({ status: 'expired' })
    .where(
      and(
        eq(replicaHolds.status, 'granted'),
        lte(replicaHolds.expiresAt, at),
        replicaId === null ? undefined : eq(replicaHolds.replicaId, replicaId),
      ),
    )
    .returning();
  for (const hold of gone) await auditHold(db, { actor, at, action: 'expire', hold });
  return gone.length;
}

export type Served = { readonly area: JdArea; readonly rows: number };

export async function auditServes(
  db: Executor,
  pulled: { readonly actor: string; readonly at: Date; readonly holds: readonly LiveHold[] },
  served: readonly Served[],
): Promise<void> {
  const byArea = new Map(served.map((entry) => [entry.area, entry.rows]));
  for (const hold of pulled.holds) {
    const rows = byArea.get(hold.area) ?? 0;
    if (rows === 0) continue;
    const [row] = await db.select().from(replicaHolds).where(eq(replicaHolds.id, hold.id));
    if (row === undefined) continue;
    await auditHold(db, { actor: pulled.actor, at: pulled.at, action: 'serve', hold: row, rows });
  }
}
