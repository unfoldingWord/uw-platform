import { and, asc, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import {
  jdAreaSchema,
  meetingLinkStateSchema,
  recordingStateSchema,
  taskOriginSchema,
  taskStatusSchema,
  type ListMeetingsInput,
  type MeetingRecord,
  type MeetingSummary,
  type RecordingState,
  type TaskOrigin,
  type TaskStatus,
  type TranscriptLine,
} from '@uw/contracts';
import { readableAreas } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import {
  calendarEvents,
  meetingLinkSuggestions,
  meetingRecordings,
  meetings,
  pageLinks,
  pages,
  taskOrigins,
  tasks,
} from '@uw/db/schema';
import { readPage } from '../../pages/store.ts';
import { attendeesOf } from '../calendar/events.ts';
import { MEETING_ENTITY_REL } from './joins.ts';
import { meetingByPage, type MeetingRow } from './store.ts';

type MeetingTask = {
  readonly taskId: string;
  readonly status: TaskStatus;
  readonly origin: TaskOrigin | null;
  readonly line: number | null;
};

const DECISIONS = /^##\s+Decisions\s*$/i;
const HEADING = /^##\s/;
const LINE = /^\*\*(.+?)\*\* \[(\d{2}:\d{2}:\d{2})\] (.*)$/;
const RECORDING_ORDER: readonly RecordingState[] = [
  'stored',
  'copying',
  'pending',
  'failed',
  'too_large',
  'not_wired',
];

function areaFilter(actor: Principal, at: Date, wanted: string | null): SQL | null {
  const readable = readableAreas(actor, at);
  if (wanted !== null) {
    const allowed = readable.kind === 'all' || readable.areas.some((area) => area === wanted);
    return allowed ? eq(meetings.jdArea, wanted) : sql`false`;
  }
  if (readable.kind === 'all') return null;
  return readable.areas.length === 0 ? sql`false` : inArray(meetings.jdArea, [...readable.areas]);
}

async function entitiesOf(db: Executor, pageIds: readonly string[]) {
  if (pageIds.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ from: pageLinks.fromPage, to: pageLinks.toPage })
    .from(pageLinks)
    .where(and(eq(pageLinks.rel, MEETING_ENTITY_REL), inArray(pageLinks.fromPage, [...pageIds])));
  return new Map(rows.flatMap((row) => (row.to === null ? [] : [[row.from, row.to] as const])));
}

async function transcriptsOf(db: Executor, pageIds: readonly string[]) {
  if (pageIds.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ id: pages.id, parent: pages.parentId })
    .from(pages)
    .where(and(eq(pages.type, 'transcript'), inArray(pages.parentId, [...pageIds])))
    .orderBy(asc(pages.createdAt));
  return new Map(
    rows.flatMap((row) => (row.parent === null ? [] : [[row.parent, row.id] as const])),
  );
}

async function recordingStatesOf(db: Executor, pageIds: readonly string[]) {
  const states = new Map<string, RecordingState>();
  if (pageIds.length === 0) return states;
  const rows = await db
    .select({ page: meetingRecordings.meetingPageId, state: meetingRecordings.state })
    .from(meetingRecordings)
    .where(inArray(meetingRecordings.meetingPageId, [...pageIds]));
  for (const row of rows) {
    const state = recordingStateSchema.parse(row.state);
    const held = row.page === null ? undefined : states.get(row.page);
    const better =
      held === undefined || RECORDING_ORDER.indexOf(state) < RECORDING_ORDER.indexOf(held);
    if (row.page !== null && better) states.set(row.page, state);
  }
  return states;
}

export async function listMeetings(
  db: Executor,
  actor: Principal,
  input: ListMeetingsInput,
  at: Date,
): Promise<MeetingSummary[]> {
  const entityFilter =
    input.entityPageId === null
      ? undefined
      : inArray(
          meetings.pageId,
          db
            .select({ id: pageLinks.fromPage })
            .from(pageLinks)
            .where(
              and(eq(pageLinks.rel, MEETING_ENTITY_REL), eq(pageLinks.toPage, input.entityPageId)),
            ),
        );
  const rows = await db
    .select({ meeting: meetings, title: pages.title })
    .from(meetings)
    .innerJoin(pages, eq(pages.id, meetings.pageId))
    .where(
      and(
        areaFilter(actor, at, input.jdArea) ?? undefined,
        gte(meetings.startsAt, new Date(input.from)),
        lte(meetings.startsAt, new Date(input.to)),
        sql`${pages.status} <> 'retired'`,
        entityFilter,
      ),
    )
    .orderBy(desc(meetings.startsAt))
    .limit(input.limit);
  const ids = rows.map((row) => row.meeting.pageId);
  const [entities, transcripts, recordings] = await Promise.all([
    entitiesOf(db, ids),
    transcriptsOf(db, ids),
    recordingStatesOf(db, ids),
  ]);
  return rows.map(({ meeting, title }) => ({
    pageId: meeting.pageId,
    title,
    startsAt: meeting.startsAt.toISOString(),
    endsAt: meeting.endsAt.toISOString(),
    jdArea: jdAreaSchema.parse(meeting.jdArea),
    entityPageId: entities.get(meeting.pageId) ?? null,
    recordingState: recordings.get(meeting.pageId) ?? null,
    transcriptPageId: transcripts.get(meeting.pageId) ?? null,
  }));
}

function decisionsIn(bodyMd: string): string[] {
  const lines = bodyMd.split('\n');
  const start = lines.findIndex((line) => DECISIONS.test(line));
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => HEADING.test(line));
  return (end === -1 ? rest : rest.slice(0, end))
    .map((line) => line.replace(/^\s*[-*]\s+/, '').trim())
    .filter((line) => line !== '');
}

async function attendeesShown(db: Executor, meeting: MeetingRow) {
  if (meeting.calendarEventRowId === null) return [];
  const rows = await attendeesOf(db, [meeting.calendarEventRowId]);
  return rows.map((row) =>
    row.personId === null ? { external: true as const } : { personId: row.personId },
  );
}

async function tasksOf(db: Executor, pageId: string): Promise<MeetingTask[]> {
  const rows = await db
    .select({
      id: tasks.id,
      status: tasks.status,
      origin: taskOrigins.origin,
      line: taskOrigins.lineNo,
    })
    .from(tasks)
    .leftJoin(taskOrigins, eq(taskOrigins.taskId, tasks.id))
    .where(or(eq(tasks.pageId, pageId), eq(taskOrigins.meetingPageId, pageId)))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));
  return rows.map((row) => ({
    taskId: row.id,
    status: taskStatusSchema.parse(row.status),
    origin: row.origin === null ? null : taskOriginSchema.parse(row.origin),
    line: row.line,
  }));
}

async function linksOf(
  db: Executor,
  actor: Principal,
  pageId: string,
  at: Date,
): Promise<MeetingRecord['links']> {
  const rows = await db
    .select()
    .from(meetingLinkSuggestions)
    .where(eq(meetingLinkSuggestions.meetingPageId, pageId))
    .orderBy(asc(meetingLinkSuggestions.id));
  const shown: MeetingRecord['links'][number][] = [];
  for (const row of rows) {
    if ((await readPage(db, actor, row.entityPageId, at)) === null) continue;
    shown.push({
      entityPageId: row.entityPageId,
      state: meetingLinkStateSchema.parse(row.state),
      why: row.why,
    });
  }
  return shown;
}

async function calendarSummaryOf(db: Executor, meeting: MeetingRow): Promise<string | null> {
  if (meeting.calendarEventRowId === null) return null;
  const [row] = await db
    .select({ summary: calendarEvents.summary })
    .from(calendarEvents)
    .where(eq(calendarEvents.id, meeting.calendarEventRowId));
  return row === undefined || row.summary === '' ? null : row.summary;
}

async function readableEntity(db: Executor, actor: Principal, pageId: string, at: Date) {
  const entity = (await entitiesOf(db, [pageId])).get(pageId) ?? null;
  return entity === null || (await readPage(db, actor, entity, at)) === null ? null : entity;
}

export async function meetingRecord(
  db: Executor,
  actor: Principal,
  pageId: string,
  at: Date,
): Promise<MeetingRecord | null> {
  const page = await readPage(db, actor, pageId, at);
  const meeting = page?.type === 'meeting' ? await meetingByPage(db, pageId) : null;
  if (page === null || meeting === null) return null;
  const recording = (await recordingStatesOf(db, [pageId])).get(pageId) ?? null;
  return {
    pageId,
    title: page.title,
    jdArea: page.jdArea,
    startsAt: meeting.startsAt.toISOString(),
    endsAt: meeting.endsAt.toISOString(),
    timeZone: meeting.timeZone,
    organizerPersonId: meeting.organizerPersonId,
    attendees: await attendeesShown(db, meeting),
    entityPageId: await readableEntity(db, actor, pageId, at),
    calendarSummary: await calendarSummaryOf(db, meeting),
    recording: recording === null ? null : { state: recording },
    transcriptPageId: (await transcriptsOf(db, [pageId])).get(pageId) ?? null,
    decisions: decisionsIn(page.bodyMd),
    tasks: await tasksOf(db, pageId),
    links: await linksOf(db, actor, pageId, at),
  };
}

export type TranscriptLines = { readonly lines: TranscriptLine[]; readonly total: number };

function transcriptLinesOf(bodyMd: string): TranscriptLine[] {
  return bodyMd.split('\n').flatMap((text, index) => {
    const match = LINE.exec(text);
    if (match === null) return [];
    return [{ n: index + 1, speaker: match[1] ?? '', at: match[2] ?? '', text: match[3] ?? '' }];
  });
}

export async function transcriptLines(
  db: Executor,
  actor: Principal,
  query: { readonly pageId: string; readonly fromLine: number; readonly limit: number },
  at: Date,
): Promise<TranscriptLines | null> {
  const page = await readPage(db, actor, query.pageId, at);
  if (page?.type !== 'transcript') return null;
  const lines = transcriptLinesOf(page.bodyMd);
  const shown = lines.filter((line) => line.n > query.fromLine).slice(0, query.limit);
  return { lines: shown, total: lines.length };
}
