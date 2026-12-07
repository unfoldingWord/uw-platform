import type { GoogleCalendarEvent } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import type { CalendarApi, CalendarEventDraft } from '../calendar/client.ts';
import { sourceById, upsertEvent, type CalendarSource } from '../calendar/events.ts';
import { meetingEventIdOf, mirroredEventOf } from './joins.ts';
import { setCalendarCreate, setCalendarFacts, type MeetingRow } from './store.ts';

export type CreateDeps = {
  readonly db: Database;
  readonly calendar: CalendarApi | null;
  readonly appOrigin: string | null;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly traceId: string;
};

export type MeetingCreateAsk = {
  readonly requestDigest: string;
  readonly calendarSourceId: string | null;
  readonly attendees: readonly string[];
};

export type CalendarStep = {
  readonly meeting: MeetingRow;
  readonly source: CalendarSource;
  readonly title: string;
  readonly attendees: readonly string[];
};

export async function persistedSource(
  deps: CreateDeps,
  meeting: MeetingRow,
  ask: MeetingCreateAsk | null,
): Promise<CalendarSource | null> {
  if (ask === null || ask.calendarSourceId === null) return null;
  const source = await sourceById(deps.db, ask.calendarSourceId);
  const usable =
    source !== null && source.jdArea === meeting.jdArea && source.pausedReason === null;
  return usable ? source : null;
}

function draftOf(deps: CreateDeps, step: CalendarStep): CalendarEventDraft {
  const pageId = step.meeting.pageId;
  const origin = deps.appOrigin;
  return {
    summary: step.title,
    description: origin === null ? null : `${origin.replace(/\/+$/, '')}/pages/${pageId}`,
    startsAt: step.meeting.startsAt,
    endsAt: step.meeting.endsAt,
    timeZone: step.meeting.timeZone ?? 'UTC',
    attendees: step.attendees,
    eventId: meetingEventIdOf(pageId),
    meetingPageId: pageId,
  };
}

async function insertedOrFound(
  calendar: CalendarApi,
  calendarId: string,
  draft: CalendarEventDraft & { readonly eventId: string },
): Promise<GoogleCalendarEvent | null> {
  const inserted = await calendar.insert(calendarId, draft);
  if (inserted.ok) return inserted.value;
  const found = await calendar.event(calendarId, draft.eventId);
  return found.ok ? found.value : null;
}

export async function createCalendarEvent(
  deps: CreateDeps,
  step: CalendarStep,
): Promise<MeetingRow['calendarCreate']> {
  const pageId = step.meeting.pageId;
  if (deps.calendar === null) return setCalendarCreate(deps.db, pageId, 'not_wired');
  const draft = { ...draftOf(deps, step), eventId: meetingEventIdOf(pageId) };
  const event = await insertedOrFound(deps.calendar, step.source.googleCalendarId, draft);
  const mirrored = event === null ? null : mirroredEventOf(event, deps.appOrigin);
  if (mirrored === null) return setCalendarCreate(deps.db, pageId, 'failed');
  await deps.db.transaction(async (tx) => {
    const row = await upsertEvent(
      tx,
      { id: deps.newId(), sourceId: step.source.id, at: deps.now() },
      mirrored,
    );
    await setCalendarFacts(tx, pageId, { ...mirrored, calendarEventRowId: row.id });
    await setCalendarCreate(tx, pageId, 'created');
  });
  return 'created';
}
