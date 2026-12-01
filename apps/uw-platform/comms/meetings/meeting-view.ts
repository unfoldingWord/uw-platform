import {
  calendarCreateSchema,
  calendarSyncOutcomeSchema,
  entityJoinSchema,
  recordingFileKindSchema,
  recordingStateSchema,
  type CalendarCreate,
  type CalendarSyncOutcome,
  type EntityJoin,
  type MeetingRecord,
  type RecordingFileKind,
  type RecordingState,
} from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { attendeesOf, eventRow, sourceById } from '../calendar/events.ts';
import { meetingRecord } from './reads.ts';
import { recordingsOfMeeting } from './recordings.ts';
import { meetingByPage, type MeetingRow } from './store.ts';

type CalendarProvenance = {
  readonly sourceId: string;
  readonly sourceLabel: string;
  readonly syncedAt: string;
  readonly lastSyncOutcome: CalendarSyncOutcome;
  readonly pausedReason: string | null;
  readonly htmlLink: string | null;
};

type RecordingShown = {
  readonly id: string;
  readonly kind: RecordingFileKind;
  readonly state: RecordingState;
  readonly bytes: number | null;
  readonly storedAt: string | null;
  readonly failureReason: string | null;
};

export type MeetingView = {
  readonly record: MeetingRecord;
  readonly entityJoin: EntityJoin;
  readonly calendarCreate: CalendarCreate;
  readonly calendar: CalendarProvenance | null;
  readonly zoomMeetingId: string | null;
  readonly recordings: readonly RecordingShown[];
  readonly guestEmails: readonly string[];
};

async function provenanceOf(db: Executor, meeting: MeetingRow): Promise<CalendarProvenance | null> {
  if (meeting.calendarEventRowId === null) return null;
  const event = await eventRow(db, meeting.calendarEventRowId);
  const source = event === null ? null : await sourceById(db, event.sourceId);
  if (event === null || source === null) return null;
  return {
    sourceId: source.id,
    sourceLabel: source.label,
    syncedAt: event.syncedAt.toISOString(),
    lastSyncOutcome: calendarSyncOutcomeSchema.parse(source.lastSyncOutcome),
    pausedReason: source.pausedReason,
    htmlLink: event.htmlLink,
  };
}

async function recordingsShown(db: Executor, pageId: string): Promise<RecordingShown[]> {
  const rows = await recordingsOfMeeting(db, pageId);
  return rows.map((row) => ({
    id: row.id,
    kind: recordingFileKindSchema.parse(row.fileKind),
    state: recordingStateSchema.parse(row.state),
    bytes: row.bytes,
    storedAt: row.storedAt?.toISOString() ?? null,
    failureReason: row.failureReason,
  }));
}

async function guestsOf(db: Executor, meeting: MeetingRow): Promise<string[]> {
  if (meeting.calendarEventRowId === null) return [];
  const rows = await attendeesOf(db, [meeting.calendarEventRowId]);
  return rows.flatMap((row) => (row.personId === null ? [row.email] : []));
}

export async function meetingView(
  db: Executor,
  actor: Principal,
  pageId: string,
  at: Date,
): Promise<MeetingView | null> {
  const record = await meetingRecord(db, actor, pageId, at);
  const meeting = record === null ? null : await meetingByPage(db, pageId);
  if (record === null || meeting === null) return null;
  return {
    record,
    entityJoin: entityJoinSchema.parse(meeting.entityJoin),
    calendarCreate: calendarCreateSchema.parse(meeting.calendarCreate),
    calendar: await provenanceOf(db, meeting),
    zoomMeetingId: meeting.zoomMeetingId,
    recordings: await recordingsShown(db, pageId),
    guestEmails: await guestsOf(db, meeting),
  };
}
