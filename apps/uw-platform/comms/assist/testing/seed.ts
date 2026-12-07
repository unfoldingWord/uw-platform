import { randomUUID } from 'node:crypto';
import type { Executor } from '@uw/db/client';
import { calendarEventAttendees, calendarEvents, meetings } from '@uw/db/schema';

const STARTS = new Date('2026-11-20T15:00:00.000Z');
const ENDS = new Date('2026-11-20T16:00:00.000Z');

export type SeedAttendee = { readonly email: string; readonly personId: string };

export async function seedCalendarEvent(
  db: Executor,
  sourceId: string,
  attendees: readonly SeedAttendee[],
): Promise<string> {
  const id = randomUUID();
  await db.insert(calendarEvents).values({
    id,
    sourceId,
    eventId: `evt-${id.slice(0, 8)}`,
    status: 'confirmed',
    summary: 'Ruth translation sync: budget and checks',
    startsAt: STARTS,
    endsAt: ENDS,
    syncedAt: STARTS,
  });
  for (const person of attendees) {
    await db
      .insert(calendarEventAttendees)
      .values({ eventRowId: id, ...person, response: 'accepted' });
  }
  return id;
}

export type SeedMeetingRow = {
  readonly pageId: string;
  readonly jdArea: string;
  readonly organizerPersonId: string;
  readonly createdBy: string;
  readonly calendarEventRowId: string;
};

export async function seedMeetingRow(db: Executor, row: SeedMeetingRow): Promise<void> {
  await db.insert(meetings).values({
    ...row,
    startsAt: STARTS,
    endsAt: ENDS,
    createdAt: new Date('2026-11-19T15:00:00.000Z'),
  });
}
