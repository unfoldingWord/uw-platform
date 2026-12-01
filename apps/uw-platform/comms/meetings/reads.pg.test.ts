import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent, Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { meetings, pages } from '@uw/db/schema';
import { eq } from 'drizzle-orm';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import { personWith } from '../../testing/collections.ts';
import { sourceById } from '../calendar/events.ts';
import { syncSource } from '../calendar/sync.ts';
import { memoryRecordings } from '../recordings/store.ts';
import { memoryCalendar } from '../testing/memory-calendar.ts';
import { memoryZoom } from '../testing/memory-zoom.ts';
import { zoomWorld } from '../testing/zoom-contract.ts';
import { runMeetingArtifacts, type ArtifactsStep } from './artifacts.ts';
import { meetingView } from './meeting-view.ts';
import { listMeetings, meetingRecord, transcriptLines } from './reads.ts';
import {
  AREA,
  NOW,
  ORIGIN,
  emailOf,
  idOf,
  joinDeps,
  rigOf,
  seedEntity,
  seedSource,
} from '../../testing/meetings-rig.ts';

const CALENDAR = 'team@group.calendar.google.com';
const direct: ArtifactsStep = async (_name, work) => JSON.parse(JSON.stringify(await work()));
const window = { from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z', limit: 50 };

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

async function seeded(db: Database) {
  const rig = await rigOf(db);
  const program = await seedEntity(db, 'program', 'Ruth translation');
  const event: GoogleCalendarEvent = {
    id: 'evt-a',
    status: 'confirmed',
    summary: 'Translation sync',
    description: `Agenda ${ORIGIN}/pages/${program}`,
    location: 'https://zoom.us/j/81234567890',
    start: { dateTime: '2026-11-20T15:00:00Z' },
    end: { dateTime: '2026-11-20T16:00:00Z' },
    attendees: [{ email: emailOf(rig.ana) }, { email: 'guest@example.org' }],
  };
  const calendar = memoryCalendar({
    pageSize: 5,
    calendars: [{ calendarId: CALENDAR, events: [event] }],
  }).calendar;
  const sourceId = await seedSource(db, { watcher: rig.ana, calendarId: CALENDAR });
  await syncSource(
    { ...joinDeps(db), calendar, appOrigin: ORIGIN },
    must(await sourceById(db, sourceId)),
    5,
  );
  const artifacts = {
    ...joinDeps(db),
    zoom: memoryZoom(zoomWorld).zoom,
    store: memoryRecordings(),
    announce: null,
  };
  await runMeetingArtifacts(
    artifacts,
    { zoomMeetingUuid: must(zoomWorld.meetings[0]).uuid, meetingPageId: null },
    direct,
  );
  const meeting = must((await db.select().from(meetings))[0]);
  await db
    .update(pages)
    .set({ bodyMd: 'Agenda\n\n## Decisions\n\n- Ship Ruth 1\n\n## Notes\n\nnone' })
    .where(eq(pages.id, meeting.pageId));
  return { rig, program, meeting };
}

async function stranger(db: Database): Promise<Principal> {
  return personWith(db, 'olu', [{ role: 'editor', area: '20-29' }]);
}

async function provesRecord(db: Database): Promise<void> {
  const { rig, program, meeting } = await seeded(db);
  const record = must(await meetingRecord(db, rig.vic, meeting.pageId, NOW));
  expect(record).toMatchObject({
    pageId: meeting.pageId,
    title: 'Translation sync',
    jdArea: AREA,
    attendees: [{ personId: idOf(rig.ana) }, { external: true }],
    entityPageId: program,
    calendarSummary: 'Translation sync',
    recording: { state: 'stored' },
    decisions: ['Ship Ruth 1'],
    tasks: [],
    links: [],
  });
  expect(record.transcriptPageId).not.toBeNull();
  expect(await meetingRecord(db, await stranger(db), meeting.pageId, NOW)).toBeNull();
  const view = must(await meetingView(db, rig.vic, meeting.pageId, NOW));
  expect([view.entityJoin, view.calendar?.sourceLabel, view.guestEmails]).toEqual([
    'agenda_link',
    'Team calendar',
    ['guest@example.org'],
  ]);
  expect(view.recordings.map((row) => [row.kind, row.state])).toEqual([
    ['audio', 'stored'],
    ['video', 'stored'],
  ]);
}

async function provesListAndLines(db: Database): Promise<void> {
  const { rig, program, meeting } = await seeded(db);
  const listed = await listMeetings(
    db,
    rig.vic,
    { ...window, jdArea: null, entityPageId: program },
    NOW,
  );
  expect(listed.map((row) => [row.pageId, row.recordingState, row.entityPageId])).toEqual([
    [meeting.pageId, 'stored', program],
  ]);
  const other = await listMeetings(
    db,
    rig.vic,
    { ...window, jdArea: null, entityPageId: meeting.pageId },
    NOW,
  );
  expect(other).toEqual([]);
  expect(
    await listMeetings(
      db,
      await stranger(db),
      { ...window, jdArea: AREA, entityPageId: null },
      NOW,
    ),
  ).toEqual([]);
  const lines = must(
    await transcriptLines(
      db,
      rig.vic,
      { pageId: must(listed[0]?.transcriptPageId), fromLine: 0, limit: 10 },
      NOW,
    ),
  );
  expect(lines).toEqual({
    lines: [{ n: 1, speaker: 'Ana Lima', at: '00:00:01', text: 'Welcome, everyone.' }],
    total: 1,
  });
}

describe.skipIf(!testServer)('#254 meeting reads', () => {
  it('CM-18 the meeting record gathers agenda decisions, calendar facts, attendees, recording, transcript and entity', () =>
    withAppDatabase(provesRecord));
  it('lists meetings in readable areas by entity, and reads transcript lines by number', () =>
    withAppDatabase(provesListAndLines));
});
