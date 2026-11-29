import { and, eq, lt, ne } from 'drizzle-orm';
import type { Transaction } from '@uw/db/client';
import { calendarEventAttendees, calendarEvents } from '@uw/db/schema';
import { withdrawDerivedTitle } from '../../pages/meeting-pages.ts';
import type { UnmirroredReason } from '../meetings/joins.ts';
import { clearPendingZoomJoin } from '../meetings/store.ts';

type WithdrawReason = UnmirroredReason | 'missing';

export type Withdrawal = {
  readonly sourceId: string;
  readonly entityPageId: string | null;
  readonly at: Date;
};

export type WithdrawnEvent = {
  readonly eventId: string;
  readonly reason: WithdrawReason;
  readonly cancelled: boolean;
};

const SYNCED_MEETING = 'not_asked';

async function heldRow(tx: Transaction, sourceId: string, eventId: string) {
  const [row] = await tx
    .select({
      id: calendarEvents.id,
      summary: calendarEvents.summary,
      startsAt: calendarEvents.startsAt,
    })
    .from(calendarEvents)
    .where(and(eq(calendarEvents.sourceId, sourceId), eq(calendarEvents.eventId, eventId)))
    .for('update');
  return row ?? null;
}

export async function withdrawEvent(
  tx: Transaction,
  withdrawal: Withdrawal,
  event: WithdrawnEvent,
): Promise<void> {
  const row = await heldRow(tx, withdrawal.sourceId, event.eventId);
  if (row === null) return;
  await tx.delete(calendarEventAttendees).where(eq(calendarEventAttendees.eventRowId, row.id));
  await tx
    .update(calendarEvents)
    .set({
      summary: '',
      platformPageIds: [],
      htmlLink: null,
      organizerEmail: null,
      zoomMeetingId: null,
      withheld: true,
      syncedAt: withdrawal.at,
      ...(event.cancelled || event.reason === 'missing' ? { status: 'cancelled' } : {}),
    })
    .where(eq(calendarEvents.id, row.id));
  const meeting = await clearPendingZoomJoin(tx, row.id, withdrawal.entityPageId);
  const derived = meeting !== null && meeting.calendarCreate === SYNCED_MEETING;
  if (event.reason === 'private' && row.summary !== '' && derived) {
    await withdrawDerivedTitle(tx, meeting.pageId, { startsAt: row.startsAt });
  }
}

export async function reconcileFullScan(
  tx: Transaction,
  withdrawal: Withdrawal,
  startedAt: Date,
): Promise<number> {
  const stale = await tx
    .select({ eventId: calendarEvents.eventId })
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.sourceId, withdrawal.sourceId),
        lt(calendarEvents.syncedAt, startedAt),
        ne(calendarEvents.status, 'cancelled'),
      ),
    );
  for (const row of stale) {
    await withdrawEvent(tx, withdrawal, {
      eventId: row.eventId,
      reason: 'missing',
      cancelled: true,
    });
  }
  return stale.length;
}
