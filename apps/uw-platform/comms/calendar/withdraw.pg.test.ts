import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { GoogleCalendarEvent } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import {
  calendarEventAttendees,
  calendarEvents,
  meetings,
  pages,
  pageVersions,
} from '@uw/db/schema';
import { testServer, withAppDatabase } from '../../testing/postgres.ts';
import {
  NOW,
  ORIGIN,
  emailOf,
  joinDeps,
  rigOf,
  seedEntity,
  seedSource,
  type Rig,
} from '../../testing/meetings-rig.ts';
import { meetingRecord } from '../meetings/reads.ts';
import { meetingByZoom } from '../meetings/store.ts';
import { memoryCalendar, type MemoryCalendar } from '../testing/memory-calendar.ts';
import { eventsWithZoomId, sourceById } from './events.ts';
import { syncSource } from './sync.ts';

const CALENDAR = 'team@group.calendar.google.com';
const ZOOM = '81234567890';
const STARTS = new Date('2026-11-20T15:00:00Z');
const around = {
  from: new Date('2026-11-20T13:00:00Z'),
  to: new Date('2026-11-20T17:00:00Z'),
};

function zoomEvent(rig: Rig, program: string, fields: Partial<GoogleCalendarEvent> = {}) {
  return {
    id: 'evt-a',
    status: 'confirmed',
    summary: 'Meeting evt-a',
    description: `Agenda: ${ORIGIN}/pages/${program}`,
    location: `https://us02web.zoom.us/j/${ZOOM}`,
    htmlLink: 'https://calendar.google.com/event?eid=a',
    organizer: { email: emailOf(rig.ben) },
    attendees: [{ email: emailOf(rig.ana) }, { email: 'guest@example.org' }],
    start: { dateTime: STARTS.toISOString() },
    end: { dateTime: '2026-11-20T16:00:00Z' },
    ...fields,
  } satisfies GoogleCalendarEvent;
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the row exists');
  return value;
}

type World = {
  readonly rig: Rig;
  readonly subject: MemoryCalendar;
  readonly sourceId: string;
  readonly program: string;
};

async function synced(db: Database, world: World): Promise<string> {
  const source = must(await sourceById(db, world.sourceId));
  const deps = { ...joinDeps(db), calendar: world.subject.calendar, appOrigin: ORIGIN };
  return syncSource(deps, source, 5);
}

async function worldOf(db: Database): Promise<World> {
  const rig = await rigOf(db);
  const program = await seedEntity(db, 'program', 'Ruth translation');
  const fallback = await seedEntity(db, 'project', 'Default project');
  const subject = memoryCalendar({
    pageSize: 5,
    calendars: [{ calendarId: CALENDAR, events: [zoomEvent(rig, program)] }],
  });
  const sourceId = await seedSource(db, {
    watcher: rig.ana,
    calendarId: CALENDAR,
    entityPageId: fallback,
  });
  const world = { rig, subject, sourceId, program };
  expect(await synced(db, world)).toBe('ok');
  return world;
}

async function eventOf(db: Database, sourceId: string) {
  const [row] = await db.select().from(calendarEvents).where(eq(calendarEvents.sourceId, sourceId));
  return must(row);
}

async function meetingOf(db: Database, eventRowId: string) {
  const [row] = await db.select().from(meetings).where(eq(meetings.calendarEventRowId, eventRowId));
  return must(row);
}

async function pageOf(db: Database, pageId: string) {
  const [page] = await db.select().from(pages).where(eq(pages.id, pageId));
  const versions = await db
    .select()
    .from(pageVersions)
    .where(eq(pageVersions.pageId, pageId))
    .orderBy(asc(pageVersions.version));
  return { page: must(page), versions };
}

async function turnPrivate(db: Database, world: World): Promise<void> {
  const event = zoomEvent(world.rig, world.program, { visibility: 'private' });
  world.subject.update(CALENDAR, event);
  expect(await synced(db, world)).toBe('ok');
}

async function provesPrivateWithdraws(db: Database): Promise<void> {
  const world = await worldOf(db);
  const before = await eventOf(db, world.sourceId);
  const meeting = await meetingOf(db, before.id);
  expect([meeting.zoomMeetingId, meeting.entityJoin]).toEqual([ZOOM, 'agenda_link']);
  expect((await pageOf(db, meeting.pageId)).page.title).toBe('Meeting evt-a');
  await turnPrivate(db, world);
  const after = await eventOf(db, world.sourceId);
  expect([after.withheld, after.summary, after.zoomMeetingId, after.htmlLink]).toEqual([
    true,
    '',
    null,
    null,
  ]);
  expect([after.organizerEmail, after.platformPageIds]).toEqual([null, []]);
  const attendees = await db
    .select()
    .from(calendarEventAttendees)
    .where(eq(calendarEventAttendees.eventRowId, after.id));
  expect(attendees).toEqual([]);
  const withdrawn = await meetingOf(db, after.id);
  expect([withdrawn.zoomMeetingId, withdrawn.entityJoin]).toEqual([null, 'calendar_source']);
  const { page, versions } = await pageOf(db, meeting.pageId);
  expect(page.title).toBe('Meeting');
  expect(page.slug).toBe(`meeting-2026-11-20-${meeting.pageId.slice(0, 8)}`);
  expect(versions.map((version) => [version.title, version.slug])).toEqual(
    versions.map(() => ['Meeting', page.slug]),
  );
  expect(await eventsWithZoomId(db, ZOOM, around)).toEqual([]);
  const keys = { uuid: 'zoom-uuid-1', meetingId: ZOOM, startedAt: STARTS };
  expect(await meetingByZoom(db, keys)).toBeNull();
  const record = must(await meetingRecord(db, world.rig.ana, meeting.pageId, NOW));
  expect([record.calendarSummary, record.attendees, record.title]).toEqual([null, [], 'Meeting']);
}

async function provesPersonTitleKept(db: Database): Promise<void> {
  const world = await worldOf(db);
  const meeting = await meetingOf(db, (await eventOf(db, world.sourceId)).id);
  await db.update(pages).set({ title: 'Budget review' }).where(eq(pages.id, meeting.pageId));
  await turnPrivate(db, world);
  const { page, versions } = await pageOf(db, meeting.pageId);
  expect(page.title).toBe('Budget review');
  expect(page.slug).toBe(`meeting-2026-11-20-${meeting.pageId.slice(0, 8)}`);
  expect(versions.map((version) => version.title)).toEqual(['Meeting']);
}

async function provesPublicAgain(db: Database): Promise<void> {
  const world = await worldOf(db);
  await turnPrivate(db, world);
  world.subject.update(CALENDAR, zoomEvent(world.rig, world.program));
  expect(await synced(db, world)).toBe('ok');
  const event = await eventOf(db, world.sourceId);
  expect([event.withheld, event.zoomMeetingId, event.summary]).toEqual([
    false,
    ZOOM,
    'Meeting evt-a',
  ]);
  expect((await meetingOf(db, event.id)).zoomMeetingId).toBe(ZOOM);
  expect((await eventsWithZoomId(db, ZOOM, around)).map((row) => row.id)).toEqual([event.id]);
}

describe.skipIf(!testServer)('F1 an event that turns private', () => {
  it('an event that turns private withdraws its join keys, attendees and derived title', () =>
    withAppDatabase(provesPrivateWithdraws));
  it('a page title a person changed is kept, while the derived slug is withdrawn', () =>
    withAppDatabase(provesPersonTitleKept));
  it('an event made public again restores its zoom id and its meeting zoom id', () =>
    withAppDatabase(provesPublicAgain));
});
