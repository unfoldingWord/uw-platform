import { and, asc, eq, gt, or } from 'drizzle-orm';
import { holdAreaSchema, type HoldArea } from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { people, replicaHolds, replicas } from '@uw/db/schema';

export type HoldLine = {
  readonly holdId: string;
  readonly area: HoldArea;
  readonly status: 'requested' | 'granted';
  readonly reason: string;
  readonly personId: string;
  readonly email: string;
  readonly device: string;
  readonly requestedAt: Date;
  readonly expiresAt: Date | null;
  readonly decidedBy: string | null;
  readonly manageable: boolean;
  readonly own: boolean;
};

export type HoldReview = {
  readonly requested: readonly HoldLine[];
  readonly live: readonly HoldLine[];
};

function readable(actor: Principal, area: string, personId: string, at: Date): boolean {
  const row = { kind: 'row', table: 'replica_holds', area, ownerId: personId } as const;
  return can(actor, 'read', row, at);
}

export async function holdsForReview(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<HoldReview> {
  const rows = await db
    .select({ hold: replicaHolds, email: people.email, device: replicas.label })
    .from(replicaHolds)
    .innerJoin(people, eq(people.id, replicaHolds.personId))
    .innerJoin(replicas, eq(replicas.id, replicaHolds.replicaId))
    .where(
      or(
        eq(replicaHolds.status, 'requested'),
        and(eq(replicaHolds.status, 'granted'), gt(replicaHolds.expiresAt, at)),
      ),
    )
    .orderBy(asc(replicaHolds.requestedAt), asc(replicaHolds.id));
  const lines = rows
    .filter((row) => readable(actor, row.hold.jdArea, row.hold.personId, at))
    .map(({ hold, email, device }): HoldLine => ({
      holdId: hold.id,
      area: holdAreaSchema.parse(hold.jdArea),
      status: hold.status === 'granted' ? 'granted' : 'requested',
      reason: hold.reason,
      personId: hold.personId,
      email,
      device,
      requestedAt: hold.requestedAt,
      expiresAt: hold.expiresAt,
      decidedBy: hold.decidedBy,
      manageable: can(actor, 'admin', { kind: 'area', area: hold.jdArea }, at),
      own: hold.personId === actor.personId,
    }));
  return {
    requested: lines.filter((line) => line.status === 'requested'),
    live: lines.filter((line) => line.status === 'granted'),
  };
}
