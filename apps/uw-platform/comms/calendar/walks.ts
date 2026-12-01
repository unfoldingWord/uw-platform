import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { CalendarSyncOutcome } from '@uw/contracts';
import type { Database, Executor } from '@uw/db/client';
import { calendarSources } from '@uw/db/schema';
import type { CalendarSource } from './events.ts';
import { reconcileFullScan } from './withdraw.ts';

const LEASE_MS = 15 * 60 * 1000;

export type WalkClaim = { readonly sourceId: string; readonly claim: string };

function leaseUntil(at: Date): Date {
  return new Date(at.getTime() + LEASE_MS);
}

function held(claim: WalkClaim) {
  return and(eq(calendarSources.id, claim.sourceId), eq(calendarSources.walkClaim, claim.claim));
}

export async function claimWalk(
  db: Executor,
  claim: WalkClaim,
  at: Date,
): Promise<CalendarSource | null> {
  const [row] = await db
    .update(calendarSources)
    .set({
      walkClaim: claim.claim,
      walkClaimedUntil: leaseUntil(at),
      walkedAt: at,
      walkGeneration: sql`coalesce(${calendarSources.walkGeneration}, ${calendarSources.dirtyGeneration})`,
    })
    .where(
      and(
        eq(calendarSources.id, claim.sourceId),
        isNull(calendarSources.pausedReason),
        or(isNull(calendarSources.walkClaim), lt(calendarSources.walkClaimedUntil, at)),
      ),
    )
    .returning();
  return row ?? null;
}

async function startFullScan(
  db: Executor,
  claim: WalkClaim,
  at: Date,
  onlyIfIdle: boolean,
): Promise<CalendarSource | null> {
  const [row] = await db
    .update(calendarSources)
    .set({
      syncToken: null,
      pageToken: null,
      fullScanStartedAt: at,
      walkGeneration: sql`coalesce(${calendarSources.walkGeneration}, ${calendarSources.dirtyGeneration})`,
      walkClaimedUntil: leaseUntil(at),
    })
    .where(and(held(claim), onlyIfIdle ? isNull(calendarSources.fullScanStartedAt) : undefined))
    .returning();
  return row ?? null;
}

export function beginFullScan(db: Executor, claim: WalkClaim, at: Date) {
  return startFullScan(db, claim, at, true);
}

export async function restartFullScan(
  db: Executor,
  claim: WalkClaim,
  at: Date,
): Promise<CalendarSource | null> {
  const row = await startFullScan(db, claim, at, false);
  if (row === null) return null;
  await db
    .update(calendarSources)
    .set({ lastSyncOutcome: 'token_expired', lastSyncedAt: at })
    .where(held(claim));
  return row;
}

export async function advanceCursor(
  db: Executor,
  claim: WalkClaim,
  pageToken: string,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(calendarSources)
    .set({ pageToken, walkClaimedUntil: leaseUntil(at) })
    .where(held(claim))
    .returning({ id: calendarSources.id });
  return rows.length > 0;
}

export type WalkEnd = {
  readonly syncToken: string | undefined;
  readonly entityPageId: string | null;
  readonly at: Date;
};

export async function finishWalk(db: Database, claim: WalkClaim, end: WalkEnd): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(calendarSources).where(held(claim)).for('update');
    if (row === undefined) return false;
    if (row.fullScanStartedAt !== null) {
      const scan = { sourceId: row.id, entityPageId: end.entityPageId, at: end.at };
      await reconcileFullScan(tx, scan, row.fullScanStartedAt);
    }
    await tx
      .update(calendarSources)
      .set({
        ...(end.syncToken === undefined ? {} : { syncToken: end.syncToken }),
        pageToken: null,
        fullScanStartedAt: null,
        walkGeneration: null,
        dirtySince: sql`CASE WHEN ${calendarSources.dirtyGeneration} = ${calendarSources.walkGeneration} THEN NULL ELSE ${calendarSources.dirtySince} END`,
        walkClaim: null,
        walkClaimedUntil: null,
        lastSyncOutcome: 'ok',
        lastSyncedAt: end.at,
      })
      .where(held(claim));
    return true;
  });
}

export async function releaseWalk(
  db: Executor,
  claim: WalkClaim,
  outcome: CalendarSyncOutcome | null,
  at: Date,
): Promise<void> {
  await db
    .update(calendarSources)
    .set({
      walkClaim: null,
      walkClaimedUntil: null,
      ...(outcome === null ? {} : { lastSyncOutcome: outcome, lastSyncedAt: at }),
    })
    .where(held(claim));
}
