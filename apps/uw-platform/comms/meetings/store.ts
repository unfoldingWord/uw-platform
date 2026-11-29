import { and, asc, eq, gte, isNull, lte, ne, sql } from 'drizzle-orm';
import type { EntityJoin } from '@uw/contracts';
import type { Executor, Transaction } from '@uw/db/client';
import { meetingCreates, meetings, meetingSeries } from '@uw/db/schema';
import { relationTargets, setRelationLinks } from '../../pages/collection-pages.ts';
import { MEETING_ENTITY_REL, ZOOM_JOIN_WINDOW_MS, soleMatch } from './joins.ts';

export type MeetingRow = typeof meetings.$inferSelect;
export type NewMeeting = typeof meetings.$inferInsert;
export type SeriesRow = typeof meetingSeries.$inferSelect;
export type MeetingCreateRow = typeof meetingCreates.$inferSelect;

export async function meetingByPage(db: Executor, pageId: string): Promise<MeetingRow | null> {
  const [row] = await db.select().from(meetings).where(eq(meetings.pageId, pageId));
  return row ?? null;
}

export async function lockedMeeting(tx: Transaction, pageId: string): Promise<MeetingRow | null> {
  const [row] = await tx.select().from(meetings).where(eq(meetings.pageId, pageId)).for('update');
  return row ?? null;
}

export async function meetingByEvent(db: Executor, eventRowId: string): Promise<MeetingRow | null> {
  const [row] = await db.select().from(meetings).where(eq(meetings.calendarEventRowId, eventRowId));
  return row ?? null;
}

type ZoomKeys = {
  readonly uuid: string;
  readonly meetingId: string | null;
  readonly startedAt: Date | null;
};

export async function meetingByZoom(db: Executor, keys: ZoomKeys): Promise<MeetingRow | null> {
  const [byUuid] = await db.select().from(meetings).where(eq(meetings.zoomMeetingUuid, keys.uuid));
  if (byUuid !== undefined) return byUuid;
  if (keys.meetingId === null || keys.startedAt === null) return null;
  const from = new Date(keys.startedAt.getTime() - ZOOM_JOIN_WINDOW_MS);
  const to = new Date(keys.startedAt.getTime() + ZOOM_JOIN_WINDOW_MS);
  const candidates = await db
    .select()
    .from(meetings)
    .where(
      and(
        eq(meetings.zoomMeetingId, keys.meetingId),
        isNull(meetings.zoomMeetingUuid),
        gte(meetings.startsAt, from),
        lte(meetings.startsAt, to),
      ),
    );
  return soleMatch(candidates, keys.startedAt);
}

export async function insertMeeting(tx: Executor, values: NewMeeting): Promise<MeetingRow | null> {
  const [row] = await tx.insert(meetings).values(values).onConflictDoNothing().returning();
  return row ?? null;
}

export async function insertMeetingCreate(
  tx: Executor,
  values: Omit<MeetingCreateRow, 'attendees'> & { readonly attendees: readonly string[] },
): Promise<MeetingCreateRow | null> {
  const [row] = await tx
    .insert(meetingCreates)
    .values({ ...values, attendees: [...values.attendees] })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function meetingCreateOf(
  db: Executor,
  pageId: string,
): Promise<MeetingCreateRow | null> {
  const [row] = await db.select().from(meetingCreates).where(eq(meetingCreates.pageId, pageId));
  return row ?? null;
}

type Times = { readonly startsAt: Date; readonly endsAt: Date; readonly timeZone: string | null };

export async function setCalendarFacts(
  tx: Executor,
  pageId: string,
  facts: Times & { readonly calendarEventRowId: string; readonly zoomMeetingId?: string | null },
): Promise<void> {
  await tx
    .update(meetings)
    .set({
      startsAt: facts.startsAt,
      endsAt: facts.endsAt,
      timeZone: sql`coalesce(${facts.timeZone}::text, ${meetings.timeZone})`,
      calendarEventRowId: sql`coalesce(${meetings.calendarEventRowId}, ${facts.calendarEventRowId}::uuid)`,
      zoomMeetingId: sql`coalesce(${meetings.zoomMeetingId}, ${facts.zoomMeetingId ?? null}::text)`,
    })
    .where(eq(meetings.pageId, pageId));
}

export async function setZoomKeys(tx: Executor, pageId: string, keys: ZoomKeys): Promise<void> {
  await tx
    .update(meetings)
    .set({
      zoomMeetingUuid: sql`coalesce(${meetings.zoomMeetingUuid}, ${keys.uuid}::text)`,
      zoomMeetingId: sql`coalesce(${meetings.zoomMeetingId}, ${keys.meetingId}::text)`,
    })
    .where(eq(meetings.pageId, pageId));
}

export async function setCalendarCreate(
  tx: Executor,
  pageId: string,
  outcome: MeetingRow['calendarCreate'],
): Promise<MeetingRow['calendarCreate']> {
  if (outcome === 'created') {
    await tx.update(meetings).set({ calendarCreate: outcome }).where(eq(meetings.pageId, pageId));
    return outcome;
  }
  const changed = await tx
    .update(meetings)
    .set({ calendarCreate: outcome })
    .where(
      and(
        eq(meetings.pageId, pageId),
        isNull(meetings.calendarEventRowId),
        ne(meetings.calendarCreate, 'created'),
      ),
    )
    .returning({ pageId: meetings.pageId });
  return changed.length === 0 ? 'created' : outcome;
}

export async function meetingEntity(tx: Transaction, pageId: string): Promise<string | null> {
  const [first] = await relationTargets(tx, pageId, MEETING_ENTITY_REL);
  return first ?? null;
}

export async function writeEntity(
  tx: Transaction,
  pageId: string,
  entity: {
    readonly entityPageId: string | null;
    readonly join: EntityJoin;
    readonly suggestionId?: string | null;
  },
): Promise<void> {
  await lockedMeeting(tx, pageId);
  const targets = entity.entityPageId === null ? [] : [entity.entityPageId];
  await setRelationLinks(tx, pageId, MEETING_ENTITY_REL, targets);
  await tx
    .update(meetings)
    .set({ entityJoin: entity.join, entitySuggestionId: entity.suggestionId ?? null })
    .where(eq(meetings.pageId, pageId));
}

export async function clearPendingZoomJoin(
  tx: Transaction,
  eventRowId: string,
  fallbackEntityPageId: string | null,
): Promise<MeetingRow | null> {
  const [row] = await tx
    .select()
    .from(meetings)
    .where(eq(meetings.calendarEventRowId, eventRowId))
    .for('update');
  if (row === undefined) return null;
  await tx
    .update(meetings)
    .set({ zoomMeetingId: null })
    .where(and(eq(meetings.pageId, row.pageId), isNull(meetings.zoomMeetingUuid)));
  if (row.entityJoin === 'agenda_link') {
    const join = fallbackEntityPageId === null ? 'none' : 'calendar_source';
    await writeEntity(tx, row.pageId, { entityPageId: fallbackEntityPageId, join });
  }
  return row;
}

export type SeriesKey = {
  readonly jdArea: string;
  readonly sourceId: string | null;
  readonly recurringEventId: string | null;
  readonly zoomMeetingId: string | null;
};

async function findSeries(tx: Executor, key: SeriesKey): Promise<SeriesRow | null> {
  const where =
    key.recurringEventId !== null && key.sourceId !== null
      ? and(
          eq(meetingSeries.sourceId, key.sourceId),
          eq(meetingSeries.recurringEventId, key.recurringEventId),
        )
      : and(
          isNull(meetingSeries.recurringEventId),
          eq(meetingSeries.zoomMeetingId, key.zoomMeetingId ?? ''),
          eq(meetingSeries.jdArea, key.jdArea),
        );
  const [row] = await tx.select().from(meetingSeries).where(where).orderBy(asc(meetingSeries.id));
  return row ?? null;
}

export async function ensureSeries(
  tx: Executor,
  key: SeriesKey,
  made: { readonly id: string; readonly by: string; readonly at: Date },
): Promise<SeriesRow | null> {
  if (key.recurringEventId === null && key.zoomMeetingId === null) return null;
  const found = await findSeries(tx, key);
  if (found !== null) return found;
  await tx
    .insert(meetingSeries)
    .values({ id: made.id, ...key, setBy: made.by, setAt: made.at })
    .onConflictDoNothing();
  return findSeries(tx, key);
}

export async function setSeriesOf(tx: Executor, pageId: string, seriesId: string): Promise<void> {
  await tx.update(meetings).set({ seriesId }).where(eq(meetings.pageId, pageId));
}

export async function setSeriesEntity(
  tx: Executor,
  seriesId: string,
  entity: { readonly entityPageId: string | null; readonly by: string; readonly at: Date },
): Promise<void> {
  await tx
    .update(meetingSeries)
    .set({ entityPageId: entity.entityPageId, setBy: entity.by, setAt: entity.at })
    .where(eq(meetingSeries.id, seriesId));
}
