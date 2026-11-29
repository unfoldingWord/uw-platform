import { and, asc, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import {
  calendarSyncOutcomeSchema,
  recordingStateSchema,
  type CalendarSyncOutcome,
  type RecordingState,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { calendarSources, meetingRecordings, pages } from '@uw/db/schema';

const RECORDING_LIMIT = 50;
const DAY_MS = 86_400_000;

export type WatchedCalendar = {
  readonly sourceId: string;
  readonly googleCalendarId: string;
  readonly label: string;
  readonly jdArea: string;
  readonly entityPageId: string | null;
  readonly entityTitle: string | null;
  readonly watchedBy: string;
  readonly pushed: boolean;
  readonly lastSyncedAt: Date | null;
  readonly lastSyncOutcome: CalendarSyncOutcome;
  readonly paused: boolean;
  readonly admin: boolean;
};

export type CalendarTotals = {
  readonly watched: number;
  readonly failing: number;
  readonly stale: number;
  readonly paused: number;
};

export type UnmatchedRecording = {
  readonly recordingId: string;
  readonly fileKind: string;
  readonly state: RecordingState;
  readonly hostEmail: string | null;
  readonly recordedFrom: Date;
  readonly recordedTo: Date;
};

async function sourceRows(db: Executor) {
  return db
    .select({ source: calendarSources, entityTitle: pages.title })
    .from(calendarSources)
    .leftJoin(pages, eq(pages.id, calendarSources.entityPageId))
    .orderBy(asc(calendarSources.jdArea), asc(calendarSources.label));
}

export async function watchedCalendars(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<WatchedCalendar[]> {
  const rows = await sourceRows(db);
  return rows
    .filter(({ source }) => can(actor, 'read', { kind: 'area', area: source.jdArea }, at))
    .map(({ source, entityTitle }) => ({
      sourceId: source.id,
      googleCalendarId: source.googleCalendarId,
      label: source.label,
      jdArea: source.jdArea,
      entityPageId: source.entityPageId,
      entityTitle,
      watchedBy: source.watchedBy,
      pushed: source.watchChannelId !== null,
      lastSyncedAt: source.lastSyncedAt,
      lastSyncOutcome: calendarSyncOutcomeSchema.parse(source.lastSyncOutcome),
      paused: source.pausedReason !== null,
      admin: can(actor, 'admin', { kind: 'area', area: source.jdArea }, at),
    }));
}

export async function calendarTotals(db: Executor, at: Date): Promise<CalendarTotals> {
  const rows = await db
    .select({
      lastSyncedAt: calendarSources.lastSyncedAt,
      outcome: calendarSources.lastSyncOutcome,
      pausedReason: calendarSources.pausedReason,
    })
    .from(calendarSources);
  const since = at.getTime() - DAY_MS;
  return {
    watched: rows.length,
    failing: rows.filter((row) => row.outcome !== 'ok').length,
    stale: rows.filter((row) => row.lastSyncedAt === null || row.lastSyncedAt.getTime() < since)
      .length,
    paused: rows.filter((row) => row.pausedReason !== null).length,
  };
}

function hostedBy(actor: Principal, at: Date): SQL | undefined | null {
  if (actor.kind !== 'person') return null;
  if (can(actor, 'admin', { kind: 'org' }, at)) return undefined;
  if (actor.email === null) return null;
  return sql`lower(${meetingRecordings.hostEmail}) = ${actor.email.toLowerCase()}`;
}

export async function unmatchedRecordings(
  db: Executor,
  actor: Principal,
  at: Date,
): Promise<UnmatchedRecording[]> {
  const host = hostedBy(actor, at);
  if (host === null) return [];
  const rows = await db
    .select({
      recordingId: meetingRecordings.id,
      fileKind: meetingRecordings.fileKind,
      state: meetingRecordings.state,
      hostEmail: meetingRecordings.hostEmail,
      recordedFrom: meetingRecordings.recordedFrom,
      recordedTo: meetingRecordings.recordedTo,
    })
    .from(meetingRecordings)
    .where(and(isNull(meetingRecordings.meetingPageId), host))
    .orderBy(desc(meetingRecordings.recordedFrom))
    .limit(RECORDING_LIMIT);
  return rows.map((row) => ({ ...row, state: recordingStateSchema.parse(row.state) }));
}
