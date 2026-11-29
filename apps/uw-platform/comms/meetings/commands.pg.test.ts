import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { calendarEvents, meetingRecordings, meetings, pageLinks, pages } from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import type { CalendarApi } from '../calendar/client.ts';
import { sourceById } from '../calendar/events.ts';
import { syncSource } from '../calendar/sync.ts';
import { memoryCalendar } from '../testing/memory-calendar.ts';
import { meetingCommands, type MeetingCommandDeps, type MeetingCommandName } from './commands.ts';
import {
  AREA,
  ORIGIN,
  emailOf,
  idOf,
  joinDeps,
  rigOf,
  seedEntity,
  seedSource,
} from '../../testing/meetings-rig.ts';
import type { Principal } from '@uw/contracts';

const CALENDAR = 'team@group.calendar.google.com';

type Started = { readonly zoomMeetingUuid: string; readonly meetingPageId: string | null };

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

function depsOf(db: Database, calendar: CalendarApi | null, started: Started[] = []) {
  const deps: MeetingCommandDeps = {
    ...joinDeps(db),
    calendar,
    appOrigin: ORIGIN,
    watchToken: null,
    pushAddress: null,
    artifacts: {
      create: async (options) => {
        started.push(options.params);
      },
    },
  };
  return deps;
}

async function run(
  deps: MeetingCommandDeps,
  actor: Principal,
  name: MeetingCommandName,
  fields: Record<string, unknown>,
) {
  const command = must(meetingCommands.get(name));
  return command(deps, actor, { command: name, requestId: randomUUID(), ...fields });
}

function meetingFields(pageId: string, calendarSourceId: string | null, attendee: string) {
  return {
    pageId,
    jdArea: AREA,
    title: 'Review of Ruth',
    slug: `meeting-2026-12-01-review-${pageId.slice(0, 4)}`,
    entityPageId: null,
    startsAt: '2026-12-01T14:00:00.000Z',
    endsAt: '2026-12-01T15:00:00.000Z',
    timeZone: 'America/New_York',
    attendeePersonIds: [attendee],
    guestEmails: ['Guest@Example.org'],
    calendarSourceId,
  };
}

async function meetingRow(db: Database, pageId: string) {
  return must((await db.select().from(meetings).where(eq(meetings.pageId, pageId)))[0]);
}

async function provesCalendarCreateAndWins(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = memoryCalendar({
    pageSize: 5,
    calendars: [{ calendarId: CALENDAR, events: [] }],
  });
  const sourceId = await seedSource(db, { watcher: rig.ada, calendarId: CALENDAR });
  const pageId = randomUUID();
  const deps = depsOf(db, subject.calendar);
  const refused = await run(
    deps,
    rig.vic,
    'create_meeting',
    meetingFields(pageId, sourceId, idOf(rig.ben)),
  );
  expect(refused).toEqual({ ok: false, reason: 'not_permitted' });
  const made = await run(
    deps,
    rig.ana,
    'create_meeting',
    meetingFields(pageId, sourceId, idOf(rig.ben)),
  );
  expect(made).toEqual({ ok: true, id: pageId, detail: 'created' });
  const meeting = await meetingRow(db, pageId);
  expect([meeting.calendarCreate, meeting.organizerPersonId]).toEqual(['created', idOf(rig.ana)]);
  const event = must((await db.select().from(calendarEvents))[0]);
  expect([meeting.calendarEventRowId, event.platformPageIds]).toEqual([event.id, [pageId]]);
  const moved: GoogleCalendarEvent = {
    id: event.eventId,
    status: 'confirmed',
    summary: 'Review of Ruth',
    start: { dateTime: '2026-12-01T16:00:00Z', timeZone: 'America/New_York' },
    end: { dateTime: '2026-12-01T17:30:00Z' },
  };
  const later = memoryCalendar({
    pageSize: 5,
    calendars: [{ calendarId: CALENDAR, events: [moved] }],
  });
  const source = must(await sourceById(db, sourceId));
  await syncSource({ ...joinDeps(db), calendar: later.calendar, appOrigin: ORIGIN }, source, 5);
  const after = await meetingRow(db, pageId);
  expect([after.startsAt, after.endsAt]).toEqual([
    new Date('2026-12-01T16:00:00.000Z'),
    new Date('2026-12-01T17:30:00.000Z'),
  ]);
  expect(await db.select().from(meetings)).toHaveLength(1);
}

async function provesCalendarFailures(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const subject = memoryCalendar({
    pageSize: 5,
    calendars: [{ calendarId: CALENDAR, events: [] }],
  });
  const sourceId = await seedSource(db, { watcher: rig.ada, calendarId: CALENDAR });
  const elsewhere = randomUUID();
  const unwatched = await run(
    depsOf(db, null),
    rig.ana,
    'create_meeting',
    meetingFields(randomUUID(), elsewhere, idOf(rig.ben)),
  );
  expect(unwatched).toEqual({ ok: false, reason: 'calendar_not_watched' });
  const pageId = randomUUID();
  const noGoogle = await run(
    depsOf(db, null),
    rig.ana,
    'create_meeting',
    meetingFields(pageId, sourceId, idOf(rig.ben)),
  );
  expect(noGoogle).toEqual({ ok: true, id: pageId, detail: 'not_wired' });
  subject.failNext('unreachable');
  const retried = await run(depsOf(db, subject.calendar), rig.ana, 'retry_calendar_event', {
    meetingPageId: pageId,
  });
  expect(retried).toEqual({ ok: true, id: pageId, detail: 'failed' });
  const again = await run(depsOf(db, subject.calendar), rig.ana, 'retry_calendar_event', {
    meetingPageId: pageId,
  });
  expect(again).toEqual({ ok: true, id: pageId, detail: 'created' });
  expect((await meetingRow(db, pageId)).calendarCreate).toBe('created');
}

async function provesEntityBySeries(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const project = await seedEntity(db, 'project', 'Checking');
  const subject = memoryCalendar({
    pageSize: 5,
    calendars: [
      {
        calendarId: CALENDAR,
        events: [
          {
            id: 'w1',
            status: 'confirmed',
            recurringEventId: 'weekly',
            start: { dateTime: '2026-11-20T15:00:00Z' },
            end: { dateTime: '2026-11-20T16:00:00Z' },
          },
        ],
      },
    ],
  });
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  await syncSource(
    { ...joinDeps(db), calendar: subject.calendar, appOrigin: ORIGIN },
    must(await sourceById(db, sourceId)),
    5,
  );
  const meeting = must((await db.select().from(meetings))[0]);
  const fields = { meetingPageId: meeting.pageId, entityPageId: project, applyToSeries: true };
  expect(await run(depsOf(db, null), rig.vic, 'set_meeting_entity', fields)).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect((await run(depsOf(db, null), rig.ben, 'set_meeting_entity', fields)).ok).toBe(true);
  const links = await db.select().from(pageLinks).where(eq(pageLinks.fromPage, meeting.pageId));
  expect(links.map((link) => [link.rel, link.toPage])).toEqual([['meeting.entity', project]]);
  expect((await meetingRow(db, meeting.pageId)).entityJoin).toBe('person');
}

async function seedTranscript(db: Database, meetingPageId: string): Promise<string> {
  const id = randomUUID();
  await db.insert(pages).values({
    id,
    type: 'transcript',
    jdArea: AREA,
    slug: `transcript-${id.slice(0, 8)}`,
    title: 'Transcript',
    parentId: meetingPageId,
    frontmatter: {
      meeting: meetingPageId,
      source: 'zoom',
      sourceId: 'zoom-uuid',
      recordedAt: '2026-11-20T15:00:00.000Z',
      durationSeconds: 60,
      language: null,
      speakers: [{ label: 'Ana', personId: null }],
    },
    bodyMd: '**Ana** [00:00:01] Hello',
    version: 1,
    status: 'active',
  });
  return id;
}

async function provesMapSpeaker(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const pageId = randomUUID();
  await run(
    depsOf(db, null),
    rig.ana,
    'create_meeting',
    meetingFields(pageId, null, idOf(rig.ben)),
  );
  const transcriptId = await seedTranscript(db, pageId);
  const unknown = { transcriptPageId: transcriptId, label: 'Nobody', personId: idOf(rig.ana) };
  expect(await run(depsOf(db, null), rig.ana, 'map_speaker', unknown)).toEqual({
    ok: false,
    reason: 'invalid_value',
  });
  const fields = { transcriptPageId: transcriptId, label: 'Ana', personId: idOf(rig.ana) };
  expect(await run(depsOf(db, null), rig.vic, 'map_speaker', fields)).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect((await run(depsOf(db, null), rig.ana, 'map_speaker', fields)).ok).toBe(true);
  const [page] = await db.select().from(pages).where(eq(pages.id, transcriptId));
  expect(page?.frontmatter).toMatchObject({
    speakers: [{ label: 'Ana', personId: idOf(rig.ana) }],
  });
  expect(page?.bodyMd).toBe('**Ana** [00:00:01] Hello');
}

async function seedRecording(db: Database, state: string, hostEmail: string): Promise<string> {
  const id = randomUUID();
  await db.insert(meetingRecordings).values({
    id,
    zoomMeetingUuid: 'zoom-uuid==',
    zoomFileId: `file-${id}`,
    fileKind: 'audio',
    contentType: 'audio/mp4',
    bytes: 10,
    state,
    hostEmail,
    recordedFrom: new Date('2026-11-20T15:00:00.000Z'),
    recordedTo: new Date('2026-11-20T16:00:00.000Z'),
  });
  return id;
}

async function provesAttachAndRetry(db: Database): Promise<void> {
  const rig = await rigOf(db);
  const pageId = randomUUID();
  await run(
    depsOf(db, null),
    rig.ana,
    'create_meeting',
    meetingFields(pageId, null, idOf(rig.ben)),
  );
  const recordingId = await seedRecording(db, 'pending', emailOf(rig.ben));
  const started: Started[] = [];
  const fields = { recordingId, meetingPageId: pageId };
  expect(await run(depsOf(db, null), rig.vic, 'attach_recording', fields)).toEqual({
    ok: false,
    reason: 'not_permitted',
  });
  expect(await run(depsOf(db, null, started), rig.ben, 'attach_recording', fields)).toEqual({
    ok: true,
    id: recordingId,
    detail: 'started',
  });
  expect(started).toEqual([
    { zoomMeetingUuid: 'zoom-uuid==', meetingPageId: pageId, traceId: expect.any(String) },
  ]);
  await db
    .update(meetingRecordings)
    .set({ state: 'failed', failureReason: 'unreachable' })
    .where(eq(meetingRecordings.id, recordingId));
  expect(
    (await run(depsOf(db, null, started), rig.ben, 'retry_recording_copy', { recordingId })).ok,
  ).toBe(true);
  const [row] = await db
    .select()
    .from(meetingRecordings)
    .where(eq(meetingRecordings.id, recordingId));
  expect([row?.state, row?.failureReason, started.length]).toEqual(['pending', null, 2]);
  const tooBig = await seedRecording(db, 'too_large', emailOf(rig.ben));
  await run(depsOf(db, null), rig.ben, 'attach_recording', {
    recordingId: tooBig,
    meetingPageId: pageId,
  });
  expect(
    await run(depsOf(db, null), rig.ben, 'retry_recording_copy', { recordingId: tooBig }),
  ).toEqual({ ok: false, reason: 'recording_too_large' });
  expect(emailOf(rig.ana)).toContain('@');
}

describe.skipIf(!testServer)('#254 meeting commands', () => {
  it('CM-12 create_meeting creates the calendar event and calendar times win', () =>
    withAppDatabase(provesCalendarCreateAndWins));
  it('create_meeting refuses an unwatched calendar, records not_wired, and retry_calendar_event recovers', () =>
    withAppDatabase(provesCalendarFailures));
  it('set_meeting_entity needs write and its person join outranks unattended joins', () =>
    withAppDatabase(provesEntityBySeries));
  it('map_speaker maps a known label in frontmatter only', () => withAppDatabase(provesMapSpeaker));
  it('attach_recording and retry_recording_copy need write and start the artifacts run', () =>
    withAppDatabase(provesAttachAndRetry));
});
