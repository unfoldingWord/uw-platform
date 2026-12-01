import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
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
  resourceId: string,
): Promise<CalendarSource | null> {
  const [row] = await db
    .select()
    .from(calendarSources)
    .where(
      or(
        and(
          eq(calendarSources.watchChannelId, channelId),
          eq(calendarSources.watchResourceId, resourceId),
        ),
        and(
          eq(calendarSources.previousWatchChannelId, channelId),
          eq(calendarSources.previousWatchResourceId, resourceId),
        ),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function dirtySources(db: Executor, limit: number): Promise<CalendarSource[]> {
  return db
    .select()
    .from(calendarSources)
    .where(
      and(
        isNull(calendarSources.pausedReason),
        or(isNotNull(calendarSources.dirtySince), isNotNull(calendarSources.walkGeneration)),
      ),
    )
    .orderBy(sql`${calendarSources.walkedAt} ASC NULLS FIRST`, asc(calendarSources.dirtySince))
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
      dirtyGeneration: sql`${calendarSources.dirtyGeneration} + 1`,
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

export async function recordUnwired(
  db: Executor,
  source: Pick<CalendarSource, 'id' | 'dirtyGeneration'>,
  at: Date,
): Promise<void> {
  await db
    .update(calendarSources)
    .set({
      lastSyncOutcome: 'not_wired',
      lastSyncedAt: at,
      dirtySince: sql`CASE WHEN ${calendarSources.dirtyGeneration} = ${source.dirtyGeneration} THEN NULL ELSE ${calendarSources.dirtySince} END`,
    })
    .where(eq(calendarSources.id, source.id));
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
    withheld: false,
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
        eq(calendarEvents.withheld, false),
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
