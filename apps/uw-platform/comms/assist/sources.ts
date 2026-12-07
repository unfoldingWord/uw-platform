import { and, asc, eq, ne } from 'drizzle-orm';
import type { TranscriptLine } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Database, Executor } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { readPage } from '../../pages/store.ts';
import { personNames } from '../../people/directory.ts';
import type { NamedPerson } from '../../people/name-resolution.ts';
import { attendeesOf, eventRow } from '../calendar/events.ts';
import { meetingByPage, meetingEntity, type MeetingRow } from '../meetings/store.ts';
import { transcriptLines } from './replies.ts';

export type AssistMeeting = {
  readonly pageId: string;
  readonly jdArea: string;
  readonly title: string;
  readonly entityPageId: string | null;
};

type AssistTranscript = {
  readonly pageId: string;
  readonly lines: readonly TranscriptLine[];
};

export type AssistSources = {
  readonly meeting: AssistMeeting;
  readonly transcript: AssistTranscript | null;
  readonly calendarSummary: string | null;
  readonly attendees: readonly NamedPerson[];
};

const TRANSCRIPT = 'transcript';

export async function transcriptPageOf(
  db: Executor,
  meetingPageId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(
        eq(pages.parentId, meetingPageId),
        eq(pages.type, TRANSCRIPT),
        ne(pages.status, 'retired'),
      ),
    )
    .orderBy(asc(pages.createdAt), asc(pages.id))
    .limit(1);
  return row?.id ?? null;
}

async function transcriptOf(
  db: Database,
  actor: Principal,
  meetingPageId: string,
  at: Date,
): Promise<AssistTranscript | null> {
  const pageId = await transcriptPageOf(db, meetingPageId);
  const page = pageId === null ? null : await readPage(db, actor, pageId, at);
  if (page === null) return null;
  return { pageId: page.id, lines: transcriptLines(page.bodyMd) };
}

async function meetingAttendees(db: Executor, meeting: MeetingRow): Promise<NamedPerson[]> {
  const rows =
    meeting.calendarEventRowId === null ? [] : await attendeesOf(db, [meeting.calendarEventRowId]);
  const ids = rows.flatMap((row) => (row.personId === null ? [] : [row.personId]));
  if (meeting.organizerPersonId !== null) ids.push(meeting.organizerPersonId);
  const names = await personNames(db, ids);
  return [...names.values()]
    .filter((person) => person.status === 'active')
    .map((person) => ({ id: person.personId, name: person.displayName }));
}

async function summaryOf(db: Executor, meeting: MeetingRow): Promise<string | null> {
  if (meeting.calendarEventRowId === null) return null;
  const event = await eventRow(db, meeting.calendarEventRowId);
  const summary = event?.summary.trim() ?? '';
  return summary === '' ? null : summary;
}

export async function assistSources(
  db: Database,
  actor: Principal,
  meetingPageId: string,
  at: Date,
): Promise<AssistSources | null> {
  const page = await readPage(db, actor, meetingPageId, at);
  const meeting = page === null ? null : await meetingByPage(db, meetingPageId);
  if (page === null || meeting === null) return null;
  const entityPageId = await db.transaction((tx) => meetingEntity(tx, meetingPageId));
  return {
    meeting: { pageId: page.id, jdArea: page.jdArea, title: page.title, entityPageId },
    transcript: await transcriptOf(db, actor, meetingPageId, at),
    calendarSummary: await summaryOf(db, meeting),
    attendees: await meetingAttendees(db, meeting),
  };
}
