import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { CalendarSyncOutcome } from '@uw/contracts';
import type { Executor, Transaction } from '@uw/db/client';
import { calendarEventAttendees, calendarEvents, calendarSources } from '@uw/db/schema';
import { personByEmail } from '../../people/directory.ts';
import type { MirroredEvent } from '../meetings/joins.ts';

export type CalendarSource = typeof calendarSources.$inferSelect;
export type CalendarEventRow = typeof calendarEvents.$inferSelect;
type AttendeeRow = typeof calendarEventAttendees.$inferSelect;

export async function sourceById(db: Executor, id: string): Promise<CalendarSource | null> {
  const [row] = await db.select().from(calendarSources).where(eq(calendarSources.id, id));
  return row ?? null;
}

export async function sourceByChannel(
  db: Executor,
  channelId: string,
): Promise<CalendarSource | null> {
  const [row] = await db
    .select()
    .from(calendarSources)
    .where(eq(calendarSources.watchChannelId, channelId));
  return row ?? null;
}

export async function sourcesInArea(db: Executor, area: string): Promise<CalendarSource[]> {
  return db
    .select()
    .from(calendarSources)
    .where(eq(calendarSources.jdArea, area))
    .orderBy(asc(calendarSources.label));
}

export async function dirtySources(db: Executor, limit: number): Promise<CalendarSource[]> {
  return db
    .select()
    .from(calendarSources)
    .where(and(isNotNull(calendarSources.dirtySince), isNull(calendarSources.pausedReason)))
    .orderBy(asc(calendarSources.dirtySince))
    .limit(limit);
}

export async function activeSources(db: Executor): Promise<CalendarSource[]> {
  return db
    .select()
    .from(calendarSources)
    .where(isNull(calendarSources.pausedReason))
    .orderBy(asc(calendarSources.id));
}

export async function watchesExpiringBy(db: Executor, by: Date): Promise<CalendarSource[]> {
  return db
    .select()
    .from(calendarSources)
    .where(
      and(
        isNull(calendarSources.pausedReason),
        sql`(${calendarSources.watchExpiresAt} IS NULL OR ${calendarSources.watchExpiresAt} <= ${by.toISOString()}::timestamptz)`,
      ),
    )
    .orderBy(asc(calendarSources.id));
}

export async function markDirty(db: Executor, sourceId: string, at: Date): Promise<void> {
  await db
    .update(calendarSources)
    .set({
      dirtySince: sql`coalesce(${calendarSources.dirtySince}, ${at.toISOString()}::timestamptz)`,
    })
    .where(eq(calendarSources.id, sourceId));
}

export async function pauseSource(db: Executor, sourceId: string): Promise<void> {
  await db
    .update(calendarSources)
    .set({ pausedReason: 'watch_paused' })
    .where(eq(calendarSources.id, sourceId));
}

export type SyncRecord = {
  readonly outcome: CalendarSyncOutcome;
  readonly syncToken: string | null | undefined;
  readonly clean: boolean;
  readonly at: Date;
};

export async function recordSync(
  db: Executor,
  sourceId: string,
  record: SyncRecord,
): Promise<void> {
  await db
    .update(calendarSources)
    .set({
      lastSyncOutcome: record.outcome,
      lastSyncedAt: record.at,
      ...(record.syncToken === undefined ? {} : { syncToken: record.syncToken }),
      ...(record.clean ? { dirtySince: null } : {}),
    })
    .where(eq(calendarSources.id, sourceId));
}

async function attendeeRows(eventRowId: string, event: MirroredEvent, db: Executor) {
  const rows: AttendeeRow[] = [];
  for (const attendee of event.attendees) {
    const person = await personByEmail(db, attendee.email);
    rows.push({ eventRowId, ...attendee, personId: person?.personId ?? null });
  }
  return rows;
}

export async function upsertEvent(
  tx: Transaction,
  row: { readonly id: string; readonly sourceId: string; readonly at: Date },
  event: MirroredEvent,
): Promise<CalendarEventRow> {
  const values = {
    icalUid: event.icalUid,
    recurringEventId: event.recurringEventId,
    status: event.status,
    summary: event.summary,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    allDay: event.allDay,
    timeZone: event.timeZone,
    organizerEmail: event.organizerEmail,
    zoomMeetingId: event.zoomMeetingId,
    platformPageIds: [...event.platformPageIds],
    htmlLink: event.htmlLink,
    etag: event.etag,
    sourceUpdatedAt: event.sourceUpdatedAt,
    syncedAt: row.at,
  };
  const [stored] = await tx
    .insert(calendarEvents)
    .values({ id: row.id, sourceId: row.sourceId, eventId: event.eventId, ...values })
    .onConflictDoUpdate({ target: [calendarEvents.sourceId, calendarEvents.eventId], set: values })
    .returning();
  if (stored === undefined) throw new Error('an upserted calendar event returns its row');
  await tx.delete(calendarEventAttendees).where(eq(calendarEventAttendees.eventRowId, stored.id));
  const attendees = await attendeeRows(stored.id, event, tx);
  if (attendees.length > 0) await tx.insert(calendarEventAttendees).values(attendees);
  return stored;
}

export async function eventRow(db: Executor, id: string): Promise<CalendarEventRow | null> {
  const [row] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id));
  return row ?? null;
}

export async function eventsWithZoomId(
  db: Executor,
  zoomMeetingId: string,
  around: { readonly from: Date; readonly to: Date },
): Promise<CalendarEventRow[]> {
  return db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.zoomMeetingId, zoomMeetingId),
        gte(calendarEvents.startsAt, around.from),
        lte(calendarEvents.startsAt, around.to),
        sql`${calendarEvents.status} <> 'cancelled'`,
      ),
    );
}

export async function attendeesOf(db: Executor, eventRowIds: readonly string[]) {
  if (eventRowIds.length === 0) return [];
  return db
    .select()
    .from(calendarEventAttendees)
    .where(inArray(calendarEventAttendees.eventRowId, [...eventRowIds]))
    .orderBy(asc(calendarEventAttendees.email));
}

export async function settleUnmirrored(
  db: Executor,
  sourceId: string,
  event: { readonly id: string; readonly status: string },
): Promise<void> {
  const where = and(eq(calendarEvents.sourceId, sourceId), eq(calendarEvents.eventId, event.id));
  const [row] = await db.select({ id: calendarEvents.id }).from(calendarEvents).where(where);
  if (row === undefined) return;
  await db.delete(calendarEventAttendees).where(eq(calendarEventAttendees.eventRowId, row.id));
  await db
    .update(calendarEvents)
    .set({
      summary: '',
      platformPageIds: [],
      htmlLink: null,
      organizerEmail: null,
      ...(event.status === 'cancelled' ? { status: 'cancelled' } : {}),
    })
    .where(eq(calendarEvents.id, row.id));
}
